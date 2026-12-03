# Development setup

## Prerequisites

| Requirement | Why |
| --- | --- |
| Node.js (current LTS) | Runs Vite and esbuild. |
| pnpm | The package manager used by the repo; `pnpm-lock.yaml` is committed. |
| Chrome ≥ 111 and/or Firefox ≥ 128 | The manifest floors; older browsers refuse to install the extension. |
| Python 3 (optional) | Serves `demo/index.html` over HTTP for manual checks. |

The scripts covered by this documentation set are `dev`, `build`,
`build:chrome`, `build:firefox`, `typecheck`, and `zip`.

## Install and build

```bash
cd /home/davisville/Desktop/fullscreen
pnpm install
pnpm build          # writes dist/chrome and dist/firefox
```

A single-browser build is faster while iterating:

```bash
pnpm build:chrome
pnpm build:firefox
pnpm dev            # Chrome build in watch mode
```

`pnpm dev` rebuilds `dist/chrome` on change; it does not reload the extension or
the tab, so the manual reload steps below still apply.

Static checking is separate from the build:

```bash
pnpm typecheck      # tsc --noEmit
```

`pnpm build` does not fail on type errors in the way `tsc` would; run both before
committing. The pipeline itself is described in
[02-build-and-release.md](02-build-and-release.md).

## Load the extension in Chrome

1. Open `chrome://extensions`.
2. Enable **Developer mode**.
3. Choose **Load unpacked** and select `dist/chrome`.
4. Open the popup from the toolbar, or press `Alt+Shift+F`.

Reloading after a rebuild: click the reload icon on the extension card. Changes
to the background context require that reload; content-script changes require
reloading the target tab as well, because the old content script stays installed
in the page until it navigates.

To debug the background context, use the **service worker** link on the
extension card. To see the isolated world in a page, use the DevTools console
context selector (see [03-testing.md](03-testing.md)).

## Load the extension in Firefox

1. Open `about:debugging#/runtime/this-firefox`.
2. Choose **Load Temporary Add-on…**.
3. Select `dist/firefox/manifest.json`.

A temporary add-on is removed when Firefox restarts, which is normal for
unsigned development builds. The manifest declares the gecko id
`fullscreen-spoofer@local`; keep it stable so storage and permissions survive
reloads of the same temporary add-on.

**Important:** select the manifest file, not the folder — Firefox's picker
expects the manifest, unlike Chrome's folder-based loader.

## Serve the demo page

Content scripts do not run on `file://` URLs by default, so opening
`demo/index.html` directly from disk will show an unspoofed page and look like a
failure.

```bash
cd /home/davisville/Desktop/fullscreen
python3 -m http.server
# then open http://localhost:8000/demo/index.html
```

`localhost` is treated as a `http:` origin, so the extension's site rule applies
and the demo can be blocked and unblocked like any other site.

The demo reports the values the page observes, which makes it useful for
spotting gross breakage and useless for proving the absence of spoofing: it is
reading the same patched getters everything else reads. The ground-truth
procedure is in [03-testing.md](03-testing.md).

## Repository layout

Only the paths this documentation depends on are listed; `src/` holds the
TypeScript sources they are built from.

| Path | Contents |
| --- | --- |
| `content/main.js` | MAIN-world content script entry (built output). |
| `content/isolated.js` | ISOLATED-world content script entry (built output). |
| `scripts/build.mjs` | Build orchestrator: esbuild, Vite, icon copy, manifest emission. |
| `scripts/manifest.mjs` | Per-browser manifest generation. |
| `demo/index.html` | Page that reports observed values. |
| `legacy/manifest.json`, `legacy/spoof.js` | The 1.0.0 MV2 prototype, unmodified. |
| `dist/chrome`, `dist/firefox` | Build output; never edit by hand. |
| `docs/` | This documentation set. |

`legacy/` is reference material. It is not copied into either build, and it does
not share code with the current implementation — see the 1.0.0 section of
[../CHANGELOG.md](../CHANGELOG.md) for what it did and why it was replaced.

## First run checklist

After a clean build and load:

1. The popup opens from the toolbar icon and from `Alt+Shift+F`.
2. The master toggle is on, and all feature checkboxes except `animation` are
   checked.
3. The status pill shows **Active** on an `http:` page and the badge is empty.
4. In the page console, `document.hidden` is `false` and
   `document.fullscreenElement` is an element.
5. Turning off the master switch sets the badge to `OFF` and makes the same
   console reads return real values.

If step 4 fails, check the tab was loaded after the extension was installed —
content scripts are not retroactively injected. If step 5 fails, the config
handshake is the first suspect
([../architecture/02-content-script-worlds.md](../architecture/02-content-script-worlds.md)).

## Troubleshooting

| Symptom | Likely cause |
| --- | --- |
| No patch in the page, no errors | The tab predates the install/reload; reload it. |
| Patch works in some tabs only | Non-`http(s)` page, or a `file://` URL. |
| `browser is not defined` in the console | You are evaluating in the MAIN world; extension APIs exist only in ISOLATED. |
| Popup shows no site controls | The active tab is not `http:`/`https:`, so the origin is not configurable. |
| Badge stays `OFF` on a site you allowed | A `block` rule for that origin wins over the global switch. |
| Firefox refuses the add-on | You selected the folder; select `dist/firefox/manifest.json`, and check the version floor. |
| Chrome refuses to install | Chrome older than 111, or the folder selected was `dist`, not `dist/chrome`. |
