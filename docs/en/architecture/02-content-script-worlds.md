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
content script declaration. The exact emitted blocks — including match
patterns, `all_frames`, and whether either script is declared differently per
browser — are written by `scripts/manifest.mjs`; read that file rather than
assuming the snippet above is byte-identical.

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

The two worlds communicate only with `window.postMessage`, using a fixed
channel tag so unrelated page messages are ignored.

### MAIN → ISOLATED: `ready`

Sent once, when MAIN has installed its patches and can accept configuration.

```json
{ "channel": "fs-spoofer", "type": "ready" }
```

### ISOLATED → MAIN: `config`

Sent in reply to `ready`, and again whenever the effective configuration
changes.

```json
{
  "channel": "fs-spoofer",
  "type": "config",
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
```

| Field | Meaning |
| --- | --- |
| `active` | Effective state after the master switch and the per-origin rule (`false` means every feature behaves as disabled). |
| `features` | Per-module flags. MAIN treats a missing or falsy key as off. |
| `screen` | The resolved screen profile — the popup's `screenProfile` and `customScreen` are folded into the value MAIN needs. |

The payload is a small plain object on purpose: it must survive structured
clone by `postMessage`, so it contains no functions, class instances, or DOM
nodes.

### When ISOLATED re-sends

| Trigger | Why |
| --- | --- |
| Reply to `ready` | Initial delivery. A page that reloads gets a fresh MAIN, which asks again. |
| `storage.onChanged` | The popup writes settings; the tab must adopt them without a reload. |
| `pageshow` | A page restored from the back/forward cache keeps its MAIN realm, so its config may be stale; re-sending realigns it. |

Only ISOLATED sends `config`; MAIN never acknowledges it. If MAIN's `ready`
arrives before ISOLATED has registered its listener, the message is dropped, so
the ISOLATED side must be listening before MAIN posts, or tolerate a later
`ready`. Which of those the implementation relies on is visible in the two
entry files — verify there before changing the order.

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
  active: false,
  features: {
    fullscreen: false, visibility: false, focus: false,
    screen: false, animation: false, events: false,
  },
  screen: { profile: 'current' },
};

function onConfigMessage(next: LiveConfig): void {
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

Until the first `config` message is applied, `active` is false, so every getter
delegates to the browser. This is the honest starting state — the extension
cannot know the settings before it has read storage — and it means a page that
reads a property in the first milliseconds after `document_start` may see the
real value. The window is short but not zero, and it is a real observability
gap, not just a theoretical one.

`storage.onChanged` fires without a page reload, so a tab that is already open
picks up a toggle on the next getter access. Nothing is cached across messages,
and there is no per-feature uninstall path: turning a feature off only changes
what the delegate branch returns.

## Trust and tampering

`window.postMessage` is visible to page scripts in both directions, and there is
no way for MAIN to authenticate the sender. Two practical consequences:

- **The extension is detectable from the page.** A page script can listen for
  the `fs-spoofer` channel, or observe that its own `Document.prototype`
  descriptors changed, and conclude that some patching extension is installed.
  This is inherent to content-script-based patching and is listed again in
  [../operations/01-privacy-and-limitations.md](../operations/01-privacy-and-limitations.md).
- **A page can forge a `config` message.** MAIN will accept a matching
  `{channel, type:'config'}` object from any script on the page and adopt it. A
  page that does this can make the spoofing turn itself off, or point it at a
  different screen profile.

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

To confirm a message was delivered, log inside the MAIN listener for the
`fs-spoofer` channel; the log appears in the page console. Do not rely on
breakpoints across worlds — they are separate debuggers.

## Where to read the code

| Concern | File |
| --- | --- |
| Patch installation, live config, message listener | `content/main.js` |
| Storage reads, rule resolution, re-send triggers | `content/isolated.js` |
| World and match declarations per browser | `scripts/manifest.mjs` |
