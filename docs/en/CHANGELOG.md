# Changelog

All notable changes to Fullscreen Spoofer are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

`1.0.0` was the Manifest V2 prototype. `2.0.0` is the cross-browser Manifest V3
rewrite. Compare links between tags are not published yet, so versions are
listed without link references. The `1.0.0` prototype did not record a release
date; it is preserved unchanged in `legacy/`.

## [Unreleased]

No unreleased changes are recorded yet. Add entries here while `2.0.0` is being
finalized, and move them into the `2.0.0` section at release.

## [2.0.0] - 2026-12-03

Cross-browser Manifest V3 rewrite. Replaces the single-file MV2 prototype with
a TypeScript source tree that builds into `dist/chrome` and `dist/firefox`.

### Added

- Manifest V3 build targets for Chrome and Firefox, generated per browser by
  `scripts/manifest.mjs`. Chrome sets `minimum_chrome_version: 111`; Firefox
  sets `strict_min_version: 128.0` and the gecko id `fullscreen-spoofer@local`.
- Two content scripts injected at `document_start`: `content/isolated.js` in the
  ISOLATED world and `content/main.js` in the MAIN world, so page-visible APIs
  can be patched in the realm the page actually reads.
- Config handshake between the two worlds: MAIN posts a `ready` message, the
  ISOLATED script replies with the current `config`, and re-sends it on
  `storage.onChanged` and `pageshow`. MAIN reads a live config object, so
  toggling a feature applies without reloading the tab.
- Settings stored in `browser.storage.local` via `webextension-polyfill`:
  `enabled`, `features` (fullscreen, visibility, focus, screen, animation,
  events), per-origin `sites` rules, `screenProfile`, and optional
  `customScreen`.
- Popup with a master toggle, per-site allow/block with a status pill, feature
  checkboxes, a screen-profile select with custom dimensions, and a reset
  button.
- Background worker that keeps an `OFF` badge while the extension is globally
  disabled or blocked on the active origin. The popup shortcut, `Alt+Shift+F`, is
  the manifest's `_execute_action` command, which the browser handles directly.
- Fullscreen spoofing across `document.fullscreenElement` / `fullscreenEnabled`,
  the webkit/moz/ms variants, the legacy `document.fullscreen` flag,
  `requestFullscreen` (plus vendor variants) and `exitFullscreen`.
- Visibility and focus hardening: `hidden`, `visibilityState`, vendor variants,
  `hasFocus`, and suppression of window `blur` / `focus`.
- Screen-metrics spoofing for `Screen.prototype` size/`avail*`/depth fields and
  the `window`/`Window.prototype` outer metrics (outer size and position), driven
  by the selected profile.
- Optional `requestAnimationFrame` pump driven by `MessageChannel` (disabled by
  default).
- Event filtering for `visibilitychange` (plus vendor variants) and
  window-targeted `blur` / `focus` listeners.
- Stealth hardening: prototype-level patches, preserved descriptor flags,
  delegation to the original implementation when a feature is off, and a
  `Function.prototype.toString` wrapper that reports patched functions as
  native.
- Build pipeline: `scripts/build.mjs` drives esbuild for content scripts and the
  background (IIFE), Vite for the popup, icon copying, and manifest emission.
- Scripts: `pnpm build` (both browsers), `pnpm build:chrome`,
  `pnpm build:firefox`, `pnpm typecheck` (`tsc --noEmit`), and `pnpm zip`.
- `demo/index.html`, a local page that reports the values the page observes, for
  manual verification.

### Changed

- Settings moved from prototype globals into `browser.storage.local` with
  defaults: enabled, all features on except `animation`, allow unless an origin
  is blocked.
- Spoofing moved from `document` own-properties to shared prototypes with
  descriptor-preserving redefinitions.
- Packaging moved from a hand-written `manifest.json` at the repository root to
  a generated per-browser manifest.

### Removed

- The root-level MV2 `manifest.json` and `spoof.js` are no longer part of the
  shipped extension. The prototype now lives in `legacy/` for reference.

### Limitations at this version

- `:fullscreen` CSS state, real background-tab throttling, page CSP, and browser
  policy are outside the extension's control. See
  [operations/01-privacy-and-limitations.md](operations/01-privacy-and-limitations.md).

## [1.0.0] — prototype

Manifest V2 prototype: one `manifest.json` and one `spoof.js` content script at
`document_start` on `<all_urls>`.

### Added

- `document.fullscreenElement` reported as `document.documentElement` and
  `document.fullscreenEnabled` as `true`.
- `document.hidden` reported as `false` and `document.visibilityState` as
  `"visible"`.
- A capture-phase `visibilitychange` listener that stopped immediate
  propagation.

### Known weaknesses (fixed in 2.0.0)

- Properties were redefined as own-properties on the `document` instance, which
  is detectable and does not match how browsers expose them.
- No vendor-prefixed properties, no `requestFullscreen` behavior, no settings,
  no per-site control, and no UI.
- Listeners registered before the content script ran were unaffected.
