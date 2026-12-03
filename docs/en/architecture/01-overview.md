# Architecture overview

## Shape of the project

One TypeScript source tree produces two Manifest V3 extensions:

```
                       one source tree
                              │
                 scripts/build.mjs  ─────────────┐
                    │            │               │
            esbuild (IIFE)      Vite          scripts/manifest.mjs
                    │            │               │
        content + background   popup UI     per-browser manifest
                    └────────────┴───────────────┘
                              │
                  ┌───────────┴───────────┐
             dist/chrome             dist/firefox
```

`dist/chrome` and `dist/firefox` are complete, loadable extension directories.
There is no runtime branching on browser identity in the shipped code that this
documentation relies on; the differences that matter are in the manifest, which
`scripts/manifest.mjs` writes per target. See
[../development/02-build-and-release.md](../development/02-build-and-release.md)
for the pipeline itself.

## Runtime components

```text
┌──────────────────────────── page (per tab) ────────────────────────────┐
│                                                                        │
│  MAIN world — content/main.js                                          │
│    • installs patches on Document / Element / Screen / Window          │
│    • owns the live config object that getters read                     │
│    • dispatches synthetic fullscreenchange, filters events             │
│                        ▲                    │                          │
│        postMessage     │                    │  window.postMessage      │
│      {type:'config'}   │                    │  {type:'ready'}          │
│                        │                    ▼                          │
│  ISOLATED world — content/isolated.js                                  │
│    • reads browser.storage.local                                       │
│    • resolves global enable + per-origin rule                          │
│    • re-sends config on storage.onChanged and pageshow                 │
│                                                                        │
└────────────────────────────────────────────────────────────────────────┘
              ▲                                   ▲
              │ storage.local (settings)          │ tabs / action APIs
┌─────────────┴─────────────┐         ┌───────────┴──────────────┐
│ popup                     │         │ background               │
│  toggle, site rule,       │         │  maintains the OFF badge │
│  features, screen profile │         │  (per tab)               │
└───────────────────────────┘         └──────────────────────────┘
```

| Component | Responsibility | Entry point |
| --- | --- | --- |
| MAIN content script | Patch page-visible APIs, apply features, emit synthetic events. | `content/main.js` |
| ISOLATED content script | Read settings, resolve the site rule, deliver and refresh config. | `content/isolated.js` |
| Popup | Edit settings: master toggle, site rule, feature flags, screen profile, reset. | popup sources compiled by Vite |
| Background | Keep the `OFF` badge accurate for the active tab (global switch and per-origin rule). | background sources bundled by esbuild |
| Build scripts | Emit content scripts, background, popup, icons, and manifests. | `scripts/build.mjs`, `scripts/manifest.mjs` |

The `Alt+Shift+F` shortcut is not handled by the background script. It is the
manifest's `_execute_action` command (`commands` in `scripts/manifest.mjs`), so
the browser opens the popup directly; the background only reacts to tab and
storage changes when updating the badge.

Both content scripts are declared at `document_start`, which is deliberate: the
patches must exist before page scripts capture references to the native
functions. The world separation and its consequences are covered in
[02-content-script-worlds.md](02-content-script-worlds.md).

## Why two worlds

Content scripts run in an **ISOLATED world**: they share the DOM but not the
JavaScript globals of the page. Redefining `document.fullscreenElement` there
would be invisible to the page, because the page reads its own `Document`
prototype. Patching `Document.prototype` only affects the page when the patch
runs in the **MAIN world** — the realm the page's own scripts use.

The consequence is that MAIN cannot call `browser.storage` directly. Settings
therefore travel from ISOLATED to MAIN over `window.postMessage`, and MAIN keeps
its own copy in a mutable object that its getters close over. That is the only
reason the two scripts exist as a pair.

## Settings

Settings live in `browser.storage.local`, accessed through
`webextension-polyfill` so the same code works on both browsers. The documented
shape:

```json
{
  "enabled": true,
  "features": {
    "fullscreen": true,
    "visibility": true,
    "focus": true,
    "screen": true,
    "animation": false,
    "events": true
  },
  "sites": {
    "https://example.com": "block",
    "https://app.example.org": "allow"
  },
  "screenProfile": "current",
  "customScreen": { "width": 1600, "height": 900 }
}
```

| Key | Type | Meaning |
| --- | --- | --- |
| `enabled` | boolean | Master switch. When false, MAIN runs with every feature off. |
| `features` | object of booleans | Per-module switches, one key per feature module. |
| `sites` | object | Origin → `"allow"` or `"block"`. |
| `screenProfile` | string | `current`, `1080p`, `1440p`, `4k`, or `custom`. |
| `customScreen` | object, optional | Dimensions used when `screenProfile` is `custom`. |

`customScreen` is `{ "width": number, "height": number }`, present once a custom
size has been saved in the popup. The settings layer clamps each edge to
320–16384 and drops the object if either value is not a finite number in range.

### Defaults and precedence

| Rule | Default | Notes |
| --- | --- | --- |
| Master switch | on | `enabled: true` |
| `fullscreen`, `visibility`, `focus`, `screen`, `events` | on | |
| `animation` | **off** | Opt-in; see [../features/04-animation-pump.md](../features/04-animation-pump.md). |
| Site policy | allow | A site is active unless it has a `block` rule. |
| Conflict | — | A per-site `block` wins over the global default; there is no "force on" rule. |
| Non-http(s) origins | not configurable | `file:`, `about:`, `chrome:`, and extension pages cannot be given a site rule in the popup. They may not receive content scripts at all. |

Effective state for a page is therefore:

```text
active = enabled AND siteRule(origin) != "block"
```

The scheme is not part of that computation (`isActiveFor()` in
`src/shared/defaults.ts` looks only at the master switch and the origin's rule).
Non-`http(s)` pages are excluded in practice because the content scripts match
`<all_urls>` but browsers do not inject into most privileged schemes, and the
popup refuses to write a rule for them.

The popup only lets you edit a rule for the active tab's origin, and only when
that origin is `http:` or `https:`. On other origins the site section is
unavailable rather than silently writing a meaningless rule.

## Config flow, end to end

1. At `document_start`, MAIN installs its patches and posts
   `{channel:'fullscreen-spoofer:v2:9f4c1e7a', type:'ready'}`.
2. ISOLATED reads `storage.local`, resolves `active` for `location.origin`, and
   replies with
   `{channel:'fullscreen-spoofer:v2:9f4c1e7a', type:'config', config:{active, features, screen}}`.
   It also posts that message unconditionally when the initial `getSettings()`
   resolves, so a missed `ready` heals itself.
3. MAIN copies `message.config` into its live config object. Getters read that
   object on every access, so the next read reflects the new values.
4. When settings change, `storage.onChanged` fires in ISOLATED, which re-sends
   the config message. `pageshow` triggers the same re-send so a page restored
   from the back/forward cache does not keep stale state.

MAIN begins from `DEFAULT_RUNTIME_CONFIG`, whose `active` is `true`. Patching is
therefore live before any settings are read, and the first `config` message is
what turns spoofing *off* for a blocked or globally disabled site — briefly, but
not instantly. See
[02-content-script-worlds.md](02-content-script-worlds.md#applying-config-without-a-reload).

The message shape and the ordering caveats are specified in
[02-content-script-worlds.md](02-content-script-worlds.md).

## Layering inside MAIN

Each feature is a module with the same contract: given the config, either
install its patches or arrange for the patched definitions to delegate to the
originals. Two rules follow from that:

- **Getters are the source of truth for "is it on".** Because the config object
  is mutable and shared by all patched getters, flipping a feature does not
  require reinstalling anything; the next property read observes the change.
- **Off means pass-through.** With a feature disabled, a patched getter or
  method must return exactly what the browser would have returned. This keeps
  disabled behavior indistinguishable from an uninstalled extension for that
  feature.

[../features/06-stealth-hardening.md](../features/06-stealth-hardening.md)
describes how the patched definitions are made to look native.

## Browser-specific differences that affect behavior

| Topic | Chrome | Firefox |
| --- | --- | --- |
| Manifest floor | `minimum_chrome_version: 111` | `strict_min_version: 128.0` |
| Extension id | assigned by the browser / store | fixed gecko id `fullscreen-spoofer@local` |
| Background declaration | `background.service_worker: "background.js"` | `background.scripts: ["background.js"]` |
| Shortcut | `commands._execute_action` with `Alt+Shift+F`, handled by the browser | same manifest command |
| Permissions | `storage`, host access to `<all_urls>` | same, plus `data_collection_permissions.required: ["none"]` |
| DevTools world switching | console context selector can show the ISOLATED world | no world selector; see [../development/03-testing.md](../development/03-testing.md) |
| MV2 prototype | not loadable in current Chrome | may still load where MV2 is accepted |

The version floors exist because the MAIN-world content script declaration is a
recent manifest feature: Chrome 111 and Firefox 128 are the first releases in
each line that accept it. On older versions the extension will refuse to
install rather than silently run only half the spoofing.

## What is deliberately out of scope

- Restoring rendering or compositing for a throttled tab; the extension changes
  what the page *reads*, not what the browser *does*.
- CSS `:fullscreen` styling and real fullscreen layout. The page's stylesheet
  state is controlled by the browser.
- Bypassing page CSP, enterprise policy, or extension allow-lists. If the
  browser refuses to inject, nothing here can override that.
- Any server-side or network component. There is none.
