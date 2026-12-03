# Fullscreen Spoofer — English documentation

This directory is the English documentation set for **Fullscreen Spoofer**, a
Manifest V3 browser extension for Chrome and Firefox.

## What the extension does

Fullscreen Spoofer makes a page believe that it is in fullscreen and visible,
and hardens several adjacent signals (screen metrics, focus, animation timing,
and the events that would reveal a change). One TypeScript source tree is built
into two extension packages, `dist/chrome` and `dist/firefox`.

It is a user-side convenience and obfuscation tool. It is **not** a security
boundary, and it does not make a page functionally fullscreen: the browser
window, its chrome, and CSS `:fullscreen` layout are unchanged. Read
[operations/01-privacy-and-limitations.md](operations/01-privacy-and-limitations.md)
before relying on any behavior described here.

## Documentation status

These documents describe the **2.0.0 cross-browser MV3 rewrite**. The 2.0.0
source tree is being landed in parallel with this documentation set, so:

- Behavior is described from the implementation specification and the module
  responsibilities it assigns. Where a document and the source disagree, the
  source wins — each document names the file that decides the detail.
- Commands, paths, and settings keys listed here are the ones the build and
  settings layer are specified to expose. If a command is missing, check
  `package.json` rather than assuming the doc is newer.

The pre-rewrite Manifest V2 prototype (v1.0.0) is kept in `legacy/` for
reference only and is not part of either build.

## File index

| Document | Covers |
| --- | --- |
| [OVERVIEW.md](OVERVIEW.md) | This file: scope, status, index, conventions, glossary. |
| [CHANGELOG.md](CHANGELOG.md) | Version history in Keep a Changelog / SemVer form. |
| [architecture/01-overview.md](architecture/01-overview.md) | Components, build targets, settings schema, config flow, defaults. |
| [architecture/02-content-script-worlds.md](architecture/02-content-script-worlds.md) | Why page APIs are patched in the MAIN world, and the ISOLATED↔MAIN handshake protocol. |
| [features/01-fullscreen.md](features/01-fullscreen.md) | Fullscreen API spoof: which prototypes and properties, request/exit behavior. |
| [features/02-visibility-and-focus.md](features/02-visibility-and-focus.md) | `hidden` / `visibilityState`, `hasFocus`, blur/focus suppression. |
| [features/03-screen-metrics.md](features/03-screen-metrics.md) | Screen and window outer metrics, profiles, and the values left real. |
| [features/04-animation-pump.md](features/04-animation-pump.md) | Optional MessageChannel-driven `requestAnimationFrame` pump (default off). |
| [features/05-event-suppression.md](features/05-event-suppression.md) | Which events are filtered, and which are deliberately not. |
| [features/06-stealth-hardening.md](features/06-stealth-hardening.md) | Prototype-level patching, descriptor fidelity, native `toString`, delegation. |
| [development/01-setup.md](development/01-setup.md) | Toolchain, install, build, load unpacked in Chrome and Firefox, demo page. |
| [development/02-build-and-release.md](development/02-build-and-release.md) | Build pipeline internals, per-browser manifests, packaging, release checklist. |
| [development/03-testing.md](development/03-testing.md) | Static checks plus the manual verification matrix and console probes. |
| [operations/01-privacy-and-limitations.md](operations/01-privacy-and-limitations.md) | Data handling, threat model, hard limits, responsible use. |

## Suggested reading paths

- **Auditing the code** — [architecture/01-overview.md](architecture/01-overview.md),
  then [architecture/02-content-script-worlds.md](architecture/02-content-script-worlds.md),
  then [features/06-stealth-hardening.md](features/06-stealth-hardening.md).
- **Running it locally** — [development/01-setup.md](development/01-setup.md),
  then [development/03-testing.md](development/03-testing.md).
- **Shipping a build** — [development/02-build-and-release.md](development/02-build-and-release.md),
  then [operations/01-privacy-and-limitations.md](operations/01-privacy-and-limitations.md).
- **Deciding whether to install it** — [operations/01-privacy-and-limitations.md](operations/01-privacy-and-limitations.md)
  is the short version; the feature documents explain exactly what is and is
  not changed.

## Conventions used in these documents

- Links are relative and stay inside `docs/en/`.
- Code blocks are tagged `ts`, `json`, `bash`, or `text`.
- "**Patched**" means a property or method is redefined by the extension and no
  longer returns the browser's own value. "**Real**" means the extension leaves
  the browser's value untouched.
- "**MAIN world**" is the JavaScript realm that page scripts run in. "**ISOLATED
  world**" is the content-script realm that page scripts cannot see.
- Claims about exact values, field shapes, or ordering point to the file that
  decides them (`content/main.js`, `content/isolated.js`, the popup, the
  background, or `scripts/manifest.mjs`). Those four are the authority.

## Glossary

| Term | Meaning here |
| --- | --- |
| MV3 | Manifest V3, the extension platform both targets use. |
| World | An isolated JavaScript realm inside a page (see above). |
| Config handshake | The `postMessage` exchange that carries settings from ISOLATED to MAIN. |
| Profile | A named screen-metrics preset (`current`, `1080p`, `1440p`, `4k`, `custom`). |
| Site rule | A per-origin `allow` / `block` override, where `block` wins. |
