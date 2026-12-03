# Content script worlds and the config handshake

This document explains the split between `content/main.js` (MAIN world) and
`content/isolated.js` (ISOLATED world), the message protocol between them, and
the ordering and trust problems that follow from it.

## The isolation problem

A content script and the page share the DOM but not globals:

| Shared | Not shared |
| --- | --- |
| `document`, DOM nodes, events, `window.postMessage` | `window` properties, prototype objects, function identities, closures |

Both realms have their own `Document`, `Element`, `Screen`, and `Window`
constructors. `Document.prototype` in the ISOLATED world is a different object
from `Document.prototype` in the MAIN world, and page scripts only ever touch
the MAIN one.

This is why the prototype pattern fails in the isolated world:

```ts
// Runs in ISOLATED — has no effect on the page.
Object.defineProperty(Document.prototype, 'fullscreenElement', {
  get: () => document.documentElement,
});

// The page still sees the native getter.
document.fullscreenElement; // page: null
```

The prototype looks patched to the content script and unpatched to the page.
Patches must be installed in the MAIN world to be observable, so the build
declares two content scripts at `document_start`:

```json
{
  "content_scripts": [
    {
      "matches": ["<all_urls>"],
      "js": ["content/isolated.js"],
      "run_at": "document_start",
      "world": "ISOLATED"
    },
    {
      "matches": ["<all_urls>"],
      "js": ["content/main.js"],
      "run_at": "document_start",
      "world": "MAIN"
    }
  ]
}
```

The `world` key is the reason the manifests carry version floors: Chrome 111
and Firefox 128 are the first releases in each line that accept a MAIN-world
content script declaration. The emitted `content_scripts` entries are exactly
the two above — matching `<all_urls>`, with no `all_frames`, so only the top
frame of a page is patched — plus `permissions: ["storage"]` and
`host_permissions: ["<all_urls>"]` on the manifest itself. Those are written by
`scripts/manifest.mjs`; change them there, not in a JSON file.

### Consequences of running in MAIN

- **No extension APIs.** `browser.storage`, `browser.runtime`, and the rest do
  not exist in the MAIN world. Anything that needs them must live in ISOLATED
  and be forwarded.
- **The page can see the patch.** Patching prototypes is observable by design;
  MAIN is not a privileged position. [06-stealth-hardening.md](../features/06-stealth-hardening.md)
  discusses how far the disguising goes, and
  [../operations/01-privacy-and-limitations.md](../operations/01-privacy-and-limitations.md)
  states the limits.
- **Errors are page errors.** An exception thrown from a patched getter surfaces
  in the page's console and can break the page's own code, so patched getters
  must not throw.

## Message protocol

The two worlds communicate only with `window.postMessage`, using a namespaced
channel tag so unrelated page messages are ignored. The constant is `CHANNEL` in
`src/shared/messages.ts`.

### MAIN → ISOLATED: `ready`

Sent once, when MAIN has installed its patches and can accept configuration.

```json
{ "channel": "fullscreen-spoofer:v2:9f4c1e7a", "type": "ready" }
```

### ISOLATED → MAIN: `config`

Sent in reply to `ready`, again once the initial `getSettings()` resolves, and
whenever the effective configuration changes. The payload is nested under a
`config` key rather than flattened into the envelope:

```json
{
  "channel": "fullscreen-spoofer:v2:9f4c1e7a",
  "type": "config",
  "config": {
    "active": true,
    "features": {
      "fullscreen": true,
      "visibility": true,
      "focus": true,
      "screen": true,
      "animation": false,
      "events": true
    },
    "screen": { "profile": "1080p" }
  }
}
```

| Field | Meaning |
| --- | --- |
| `config.active` | Effective state after the master switch and the per-origin rule (`false` means every feature behaves as disabled). |
| `config.features` | Per-module flags. MAIN treats a missing or falsy key as off. |
| `config.screen` | The resolved screen profile — the popup's `screenProfile` and `customScreen` are folded into the value MAIN needs. `config.screen.custom` (`{ width, height }`) is included whenever a custom size has been configured, whichever profile is selected. |

The payload is a small plain object on purpose: it must survive structured
clone by `postMessage`, so it contains no functions, class instances, or DOM
nodes.

### When ISOLATED re-sends

| Trigger | Why |
| --- | --- |
| Reply to `ready` | Initial delivery. A page that reloads gets a fresh MAIN, which asks again. |
| `getSettings()` resolves | Unconditional initial post. A `ready` that arrived before ISOLATED was listening is recovered here, so the two sides do not have to win a race. |
| `storage.onChanged` | The popup writes settings; the tab must adopt them without a reload. |
| `pageshow` | A page restored from the back/forward cache keeps its MAIN realm, so its config may be stale; re-sending realigns it. |

Only ISOLATED sends `config`; MAIN never acknowledges it. ISOLATED accepts a
`message` event only when `event.source === window` and
`event.origin === location.origin`, so a cross-origin frame cannot request a
config, and `parseBridgeMessage()` in `src/shared/messages.ts` rejects any
envelope whose `channel` does not match before replying.

## Applying config without a reload

MAIN does not reinstall patches when settings change. It mutates one config
object, and every patched getter reads that object at access time:

```ts
type Features = {
  fullscreen: boolean;
  visibility: boolean;
  focus: boolean;
  screen: boolean;
  animation: boolean;
  events: boolean;
};

type LiveConfig = {
  active: boolean;
  features: Features;
  screen: { profile: string }; // resolved profile
};

const config: LiveConfig = {
  active: true,
  features: {
    fullscreen: true, visibility: true, focus: true,
    screen: true, animation: false, events: true,
  },
  screen: { profile: 'current' },
};

function onConfigMessage(message: { config: LiveConfig }): void {
  const next = message.config;
  config.active = next.active;
  Object.assign(config.features, next.features);
  config.screen.profile = next.screen.profile;
}

const visible = () => config.active && config.features.visibility;
```

A getter then reads `visible()` on each call, which is what makes the popup's
checkboxes immediate:

```ts
Object.defineProperty(Document.prototype, 'hidden', {
  configurable: true,
  enumerable: true,
  get() {
    return visible() ? false : originalHiddenGetter.call(this);
  },
});
```

MAIN starts from `DEFAULT_RUNTIME_CONFIG` in `src/shared/defaults.ts`, where
`active` is `true` and the feature defaults are on except `animation`. Spoofing
is therefore live from `document_start`, before any settings have been read. A
site that is globally disabled or blocked is briefly spoofed until the first
`config` message arrives and turns it off. That is the deliberate trade — a page
reading a property before the handshake completes sees a spoofed value rather
than a gap — but it means "blocked" is not instantaneous, and the interval is
observable on a slow page load.

`storage.onChanged` fires without a page reload, so a tab that is already open
picks up a toggle on the next getter access. Nothing is cached across messages,
and there is no per-feature uninstall path: turning a feature off only changes
what the delegate branch returns.

## Trust and tampering

`window.postMessage` is visible to page scripts in both directions, and there is
no way for MAIN to authenticate the sender. Two practical consequences:

- **The extension is detectable from the page.** A page script can listen for
  the bridge channel `fullscreen-spoofer:v2:9f4c1e7a`, or observe that its own
  `Document.prototype` descriptors changed, and conclude that some patching
  extension is installed. This is inherent to content-script-based patching and
  is listed again in
  [../operations/01-privacy-and-limitations.md](../operations/01-privacy-and-limitations.md).
- **A page can forge a `config` message.** MAIN does not authenticate the sender:
  any script on the page can post
  `{channel:'fullscreen-spoofer:v2:9f4c1e7a', type:'config', config:{...}}` and
  have it adopted. A page that does this can make the spoofing turn itself off,
  or point it at a different screen profile.

The second point is intentional rather than accidental: spoofing a page's own
view is not a privilege boundary, and a page that is determined to defeat the
extension can already do so by other means. It does mean the extension must not
be treated as tamper-proof. If a future version needs to reject forged config,
the channel name alone is not a suitable secret.

## Debugging the two worlds

- **Chrome.** The DevTools console context selector lists the page and the
  extension's isolated world separately. Evaluating `document.hidden` in the
  page context shows the spoofed value; evaluating it in the isolated context
  shows the real one. This is the quickest way to tell "the patch is installed"
  from "the patch is bypassed".
- **Firefox.** There is no world selector, so ground truth has to come from a
  page without the extension, or from `browser.storage` state read in the
  extension's own context. See
  [../development/03-testing.md](../development/03-testing.md) for the concrete
  procedure.

To confirm a message was delivered, log inside the MAIN listener for the bridge
channel (`CHANNEL` in `src/shared/messages.ts`); the log appears in the page
console. Do not rely on breakpoints across worlds — they are separate debuggers.

## Where to read the code

| Concern | File |
| --- | --- |
| Patch installation, live config, message listener | `content/main.js` |
| Storage reads, rule resolution, re-send triggers | `content/isolated.js` |
| Channel constant, envelope validation, config normalisation | `src/shared/messages.ts`, `src/shared/defaults.ts` |
| World and match declarations per browser | `scripts/manifest.mjs` |
