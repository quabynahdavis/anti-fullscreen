# Build and release

## Pipeline

`scripts/build.mjs` is the entry point. `pnpm build` runs it for both targets; the
two single-browser scripts restrict it to one.

| Stage | Tool | Output |
| --- | --- | --- |
| Content scripts | esbuild, IIFE format | `content/isolated.js`, `content/main.js` |
| Background | esbuild, IIFE format | The background bundle referenced by the manifest |
| Popup | Vite | The popup HTML and its assets, including hashed filenames |
| Icons | Copy step | The icon files the manifest references |
| Manifest | `scripts/manifest.mjs` | `manifest.json` per target |

Two details matter for anyone changing the build:

- **IIFE for content scripts and background.** Content scripts are not modules;
  an IIFE bundle avoids `import` statements the browser cannot execute in that
  context. Every shared helper must therefore be bundled into each content
  script rather than imported at runtime.
- **Vite only for the popup.** The popup is a normal extension page, so it can
  use the bundler's HTML pipeline. Keeping the two toolchains separate is why
  the cross-world code cannot accidentally be shared the way page code would be.

`dist/` is generated. Never edit files there and expect the change to survive; a
rebuild overwrites the directory.

## Output layout

Each target directory is a complete, loadable extension:

- `manifest.json` — generated, never hand-edited.
- `content/isolated.js` and `content/main.js` — the two content scripts, declared
  at `document_start`.
- The popup page and its Vite-emitted assets.
- The background bundle.
- Icons.

Exact filenames beyond the content scripts are whatever the build emits (Vite
hashes popup assets), so read `dist/<browser>/manifest.json` when you need a
concrete path.

## Per-browser manifest

`scripts/manifest.mjs` writes one manifest per target. The differences that are
documented here:

| Field | Chrome | Firefox |
| --- | --- | --- |
| `manifest_version` | 3 | 3 |
| Minimum version | `minimum_chrome_version: 111` | `strict_min_version: 128.0` |
| Extension identity | browser-assigned / store-assigned | `browser_specific_settings.gecko.id: fullscreen-spoofer@local` |
| Background declaration | `background.service_worker: "background.js"` | `background.scripts: ["background.js"]` |
| Content script worlds | `world: "ISOLATED"` / `"MAIN"` | same key, supported from 128 |

The version floors are not arbitrary. Both numbers are the first release in each
browser line that accepts a MAIN-world content script declaration; without it the
extension would install and then do nothing useful, so the floor is enforced at
install time instead.

`scripts/manifest.mjs` is the authority for everything else the manifest
contains — match patterns, `all_frames`, permissions, action/shortcut bindings,
and the background key. This document deliberately does not restate those,
because a stale restatement is worse than a pointer.

Adding a permission means editing that script, not a JSON file. A permission that
is missing there will be absent from both manifests.

## Versioning

Versions are aligned across three places:

1. `package.json` — the project version.
2. The generated `manifest.json` in each target — what browsers read.
3. [../CHANGELOG.md](../CHANGELOG.md) — what changed.

Bump all three together. A manifest version that runs ahead of the changelog
makes store review and support harder; a changelog that runs ahead of the
manifest means the release notes describe something users do not have yet.

Semantic versioning is used with the usual reading:

- **Major** — a change that alters what the extension claims to do (the MV2 → MV3
  rewrite is why 1.0.0 → 2.0.0).
- **Minor** — a new feature module, profile, or setting.
- **Patch** — a fix that changes behavior without adding surface.

## Packaging

```bash
pnpm typecheck
pnpm build
pnpm zip
```

`pnpm zip` writes
`release/fullscreen-spoofer-chrome-<version>.zip` and
`release/fullscreen-spoofer-firefox-<version>.zip`, each archived from the
contents of the corresponding `dist/<browser>` directory. It fails if
`dist/<browser>/manifest.json` is missing, which is why `pnpm build` comes
first. The archive is what you would upload to a store, so build it from a clean
tree: verify it contains `manifest.json` at its root rather than a wrapping
directory. That wrapping-directory mistake is the most common packaging failure,
because store loaders reject it and the error message rarely says so plainly.

## Release checklist

- [ ] `pnpm typecheck` passes.
- [ ] `pnpm build` completes for both targets; no warnings introduced.
- [ ] Chrome: load `dist/chrome` unpacked, check the popup, the badge, and the
      `Alt+Shift+F` shortcut.
- [ ] Firefox: load `dist/firefox/manifest.json` as a temporary add-on, repeat
      the same checks.
- [ ] Spot-check the demo page with each feature toggled, on both browsers.
- [ ] Confirm `dist/<browser>/manifest.json` shows the intended version and the
      correct minimum version / gecko id.
- [ ] Update `package.json` and
      [../CHANGELOG.md](../CHANGELOG.md); move `Unreleased` entries into the new
      version section with a date.
- [ ] `pnpm zip` and inspect the archive root.
- [ ] For Firefox distribution beyond temporary loading, sign the build through
      the normal add-on signing flow; an unsigned build cannot be installed
      permanently.

The manual checks are not decoration: as of 2.0.0 there is no automated browser
test harness (see [03-testing.md](03-testing.md)), so the only verification a
release gets is this list.

## Things that will break a build

| Change | Failure mode |
| --- | --- |
| Importing a shared helper normally into a content script | esbuild inlines it only if it is bundled; a runtime `import` in an IIFE context fails at load. |
| Adding an asset the popup references by absolute path | Vite rewrites/hashes assets it knows about; a hand-written path may 404 in the packaged extension. |
| Editing `dist/` directly | Overwritten on the next build; the fix must be in source. |
| Adding a permission only to a hand-edited manifest | Both manifests are generated; the change is lost. |
| Bumping the manifest version only | `package.json`, manifests, and changelog drift apart. |
