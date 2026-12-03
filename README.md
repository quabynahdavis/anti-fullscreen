# Fullscreen Spoofer

A cross-browser Manifest V3 extension that makes a page believe it is
fullscreen, focused and visible — even when the tab is in the background.

Built from one TypeScript source into separate Chrome and Firefox bundles:

- `dist/chrome` — Manifest V3, service worker, `minimum_chrome_version: 111`
- `dist/firefox` — Manifest V3 event page, `strict_min_version: 128.0`

The spoofing happens in the page's **MAIN world**, so scripts running on the
page see the patched APIs. A small **ISOLATED world** content script reads
extension storage and hands the configuration to MAIN over
`window.postMessage`. Both worlds run at `document_start`.

## Features

| Feature | Default | What it does |
| --- | --- | --- |
| Global master switch | on | Turns every patch on or off. |
| Per-site rule | allowed | Block spoofing for a single origin. |
| Fullscreen | on | `fullscreenElement`, `fullscreenEnabled`, `requestFullscreen`, `exitFullscreen` and vendor aliases. |
| Visibility | on | `hidden = false`, `visibilityState = "visible"` and vendor aliases. |
| Focus | on | `hasFocus() = true`, suppressed window blur/focus events and handler attributes. |
| Screen metrics | on | `screen.*`, `outerWidth/Height`, `screenX/Y`, `screenLeft/Top`, with four profiles plus a custom size. |
| Animation pump | **off** | Best-effort replacement for `requestAnimationFrame` when the tab is hidden. |
| Event suppression | on | Drops `visibilitychange`, `webkitvisibilitychange`, `mozvisibilitychange`, and window `blur`/`focus` listeners. |

The popup has a 340 px layout, light/dark themes from `prefers-color-scheme`,
keyboard focus states, labels and live status text. Settings are stored in
`browser.storage.local` and applied to open tabs without a reload.

## Quick start

### Chrome

```bash
pnpm install
pnpm build:chrome
```

1. Open `chrome://extensions`.
2. Enable **Developer mode**.
3. Choose **Load unpacked** and select `dist/chrome`.
4. Open a normal `http(s)` page. The toolbar badge is empty when spoofing is
   active and shows a red **OFF** when it is globally disabled or blocked on
   the current origin.
5. Press `Alt+Shift+F` (or click the toolbar icon) to open the popup.

### Firefox

```bash
pnpm install
pnpm build:firefox
```

1. Open `about:debugging#/runtime/this-firefox`.
2. Choose **Load Temporary Add-on…**.
3. Select `dist/firefox/manifest.json`.
4. Firefox treats the extension as temporary until it is signed.

> Firefox 128 or newer is required for `content_scripts[].world: "MAIN"` in a
> manifest-declared content script. The manifest also declares
> `data_collection_permissions.required: ["none"]`; Firefox 140+ shows it in
> the add-on consent UI, while 128–139 ignore the unknown field.

## Development

```bash
pnpm install
pnpm typecheck          # tsc --noEmit
pnpm build              # dist/chrome and dist/firefox
pnpm build:chrome
pnpm build:firefox
pnpm dev                # watch build for Chrome (esbuild + Vite watch)
pnpm zip                # release/*.zip (requires the zip CLI)
```

`pnpm dev` watches the three esbuild bundles and the popup, but the manifest
and icons are copied once. Reload the extension in `chrome://extensions` after
editing `scripts/manifest.mjs` or the icons. A watch build for Firefox is not
provided as a separate script; use `node scripts/build.mjs --browser firefox --watch`.

Requirements: Node.js 20.19+ (or 22.12+) and pnpm 10+.

### Build pipeline

`scripts/build.mjs`:

1. cleans `dist/<browser>`;
2. bundles `src/content/isolated.ts`, `src/content/main.ts` and
   `src/background/index.ts` with esbuild as IIFEs (content scripts cannot be
   ES modules);
3. builds `src/popup/index.html` with Vite, using relative asset paths;
4. copies PNG icons and writes the browser-specific manifest;
5. verifies every file referenced by the manifest (and by the popup HTML)
   exists, and fails the build if one does not.

`scripts/manifest.mjs` exports `createManifest(browser, pkg)`. Chrome gets a
`background.service_worker`; Firefox gets `background.scripts` plus a Gecko ID.
`scripts/zip.mjs` packages both `dist` folders into `release/`.

## Project layout

```text
.
├── demo/index.html              # standalone probe page (no build step)
├── legacy/                      # original MV2 prototype, kept for reference
├── public/icons/                # SVG source + generated PNGs
├── scripts/
│   ├── build.mjs
│   ├── manifest.mjs
│   └── zip.mjs
├── src/
│   ├── background/index.ts      # defaults, per-tab badge, tab listeners
│   ├── content/
│   │   ├── isolated.ts          # storage -> MAIN config bridge
│   │   ├── main.ts              # installs the spoof modules
│   │   ├── context.ts           # live config + captured original descriptors
│   │   └── spoof/
│   │       ├── stealth.ts       # native-looking functions/getters
│   │       ├── fullscreen.ts
│   │       ├── visibility.ts
│   │       ├── focus.ts
│   │       ├── screen.ts
│   │       ├── animation.ts
│   │       ├── attributes.ts    # event-handler IDL attributes
│   │       └── events.ts
│   ├── popup/                   # index.html, main.ts, style.css
│   └── shared/                  # types, defaults, storage, messages, origin
├── vite.config.ts
└── dist/{chrome,firefox}/...
```

## How the two worlds cooperate

```text
ISOLATED world (browser.storage access)
  storage.local ──► runtime config ──► window.postMessage({ type: "config" })
                                              ▲
                                              │ { type: "ready" }
MAIN world (page-visible APIs)                │
  installs spoofers immediately ──────────────┘
  every getter reads the live config object
```

1. MAIN installs all spoofers at `document_start` with a live config that
   defaults to **active**, so very early page scripts already see spoofed
   values.
2. MAIN posts a `ready` message.
3. ISOLATED computes `isActiveFor(settings, location.origin)` and posts the
   config. It reposts on `storage.onChanged` and `pageshow`.
4. Every getter reads the live config on each access, so toggles in the popup
   take effect without a reload.
5. When a feature is off — or the origin is blocked, or the master switch is
   off — the getter calls the descriptor's original getter. Toggling really
   restores native behavior; it does not freeze a fake value.

### Trust boundary

The channel string is namespaced (`fullscreen-spoofer:v2:…`) but it is still
visible to the page. A page can read these messages and can forge a `config`
message. The worst it can achieve is turning spoofing on or off **for itself**;
it cannot read storage, reach another origin, or call extension APIs. This is a
deliberate, documented trade-off required to patch page-visible prototypes.

### Anti-detection details

- Patches live on prototypes (`Document.prototype`, `Screen.prototype`,
  `Window.prototype`, `Element.prototype`, `EventTarget.prototype`), never as
  new own properties on `document`. `Object.getOwnPropertyDescriptor(document,
  "fullscreenElement")` stays `undefined`.
- Chromium exposes `outerWidth`, `screenX`, `onblur`, `requestAnimationFrame`
  and friends as **own accessors on `window`**, not on `Window.prototype`.
  Those existing descriptors are replaced in place (same `configurable` /
  `enumerable` shape) so the patch actually works. No new own property is
  created.
- `Function.prototype.toString` is patched to return native source strings for
  every function/getter the extension installs; the patched `toString` is
  itself marked. `fn.name` and `fn.length` are aligned with native values where
  practical.
- Original `configurable`, `enumerable` and setter descriptors are preserved.
- Vendor-prefixed aliases (`webkit*`, `moz*`, `ms*`) are patched only where the
  current engine already defines them. Adding a `moz*` property inside Chrome
  would itself be a fingerprint.
- `screen.orientation` is intentionally left alone to avoid cross-realm /
  `instanceof` mismatches.

## Screen profiles

| Profile | Reported size |
| --- | --- |
| Current screen | real `screen.width × screen.height` |
| 1080p | 1920 × 1080 |
| 1440p | 2560 × 1440 |
| 4k | 3840 × 2160 |
| Custom | any width/height from 320 to 16384 px |

`innerWidth`, `innerHeight` and `devicePixelRatio` are intentionally **not**
patched: changing them breaks layout and is a much louder signal. Custom sizes
are stored with the rest of the settings and validated on every read.

## Demo

```bash
python3 -m http.server 8000
```

Then open <http://localhost:8000/demo/>. The page reports the fullscreen,
visibility, focus and screen values the browser exposes, plus an rAF counter
and request/exit buttons. Serve it over HTTP: extensions do not inject content
scripts into `file://` pages by default.

## Limitations

- **`:fullscreen` CSS cannot be spoofed.** A page's own `:fullscreen` selector
  is evaluated by the engine against real fullscreen state. JavaScript APIs are
  spoofed; CSS pseudo-class state is not.
- **Background throttling is real.** Browsers throttle timers, `MessageChannel`
  tasks and rendering in hidden tabs, and may freeze a tab after several
  minutes. The animation pump is explicitly best-effort: it uses a
  `MessageChannel` loop with a `setTimeout` fallback, but it cannot guarantee
  60 fps in a hidden tab.
- **A determined fingerprinting service can still detect the extension.** The
  goal is to remove cheap tells, not to win an adversarial native-API arms
  race. `Function.prototype.toString` itself is a detectable monkey-patch.
- **Top frame only.** The manifest does not use `all_frames`, so cross-origin
  (and same-origin) iframes keep their real values. Adding `all_frames` is
  possible but multiplies the injected surface.
- **Listeners registered before the patch are not retroactively dropped.** In
  practice MAIN runs at `document_start` before page scripts, so page listeners
  are intercepted. Event-handler IDL attributes are resynced when a feature is
  toggled, and listeners for a feature that is off are passed to the browser
  normally.
- **Non-HTTP pages are out of scope.** `chrome://`, `about:`, `file://` and
  extension pages have no usable origin rule; the popup disables the site
  control and shows a note.
- **Site rules are per-origin** (`https://example.com`), not per-path.
- **Popup and pages still obey CSP for extension pages.** The built popup has
  no inline scripts and loads only local assets. Page CSP does not prevent
  content scripts from running, but it can block remote resources the page
  itself tries to load.
- Screen metrics change reported values only; the real window layout, viewport
  and pixels remain unchanged.

## Legacy prototype

The original Manifest V2 prototype (`manifest.json`, `spoof.js`,
`package.json`) is preserved in [`legacy/`](legacy/). It is not built and is
kept only for reference. It defined own properties on `document`, which is
easy to detect; v2 replaces it entirely.

## Privacy

No network requests, analytics, remote code, or telemetry. Settings live only
in `browser.storage.local`. The extension asks for `<all_urls>` host access
because content scripts must run on the pages being spoofed, and `storage` for
the settings.

## License

MIT.
