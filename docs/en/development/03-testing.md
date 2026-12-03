# Testing

There is no automated browser test harness in the 2.0.0 tree as documented here.
Verification is three layers: the TypeScript compiler, console probes against a
known page, and a manual matrix on both browsers. This document describes that
process so a reviewer can reproduce it.

## What runs automatically

```bash
pnpm typecheck
```

`tsc --noEmit` is the only behavioral gate. It catches type errors in the shared
code, the popup, and the background, but it cannot catch prototype-patching
mistakes, wrong descriptor flags, cross-world message shape errors, or anything
that only fails in a real browser. `pnpm build` goes a little further — it fails
if the manifest or popup references a file the build did not emit — but it proves
the bundles compile, not that they behave.

During 2.0.0 development an ad-hoc headless Chrome CDP run and a Firefox
`web-ext run` smoke test were used, but no harness is committed, so they are not
reproducible from this repository.

If you add behavior, add it to the manual matrix below. Do not treat a green
typecheck as coverage.

## Getting ground truth

The central difficulty in testing a spoofer is that your test reads the spoof.
`document.hidden` in the page console returns the patched value, so "the console
says false" proves nothing about the real state.

Three ways to get an unspoofed reading:

| Method | Chrome | Firefox |
| --- | --- | --- |
| ISOLATED world console | DevTools console context selector → the extension's isolated world | not available |
| Disable the module | Popup checkbox → re-read | same |
| Incognito/second profile without the extension | compare side by side | same |

For Chrome, the context selector is the fastest loop: the page context shows what
the site sees, the isolated context shows what the browser reports. Keeping both
open in one window makes the difference obvious.

For Firefox, use the module toggle: turn a feature off, confirm the real value,
turn it back on, confirm the spoofed value. The toggle applies without a reload,
which is also a test of the config handshake.

## Console probes

Run in the page context.

```ts
// Fullscreen (three-way state)
document.fullscreenElement;                                  // documentElement (default)
await document.documentElement.requestFullscreen();
document.fullscreenElement === document.documentElement;      // true — requested
document.exitFullscreen();
document.fullscreenElement;                                  // null — exited
document.fullscreen;                                         // false

// Visibility / focus
document.hidden;            // false
document.visibilityState;   // 'visible'
document.hasFocus();        // true

// Screen
screen.width; screen.height; screen.availWidth; screen.availHeight;
screen.colorDepth; screen.pixelDepth;
window.outerWidth; window.outerHeight; window.screenX; window.screenY;
window.innerWidth;           // real
window.devicePixelRatio;     // real
screen.orientation.type;     // real

// Stealth
Object.getOwnPropertyDescriptor(document, 'fullscreenElement'); // undefined
Object.getOwnPropertyDescriptor(Document.prototype, 'fullscreenElement');
Element.prototype.requestFullscreen.toString();                 // "[native code]"
Function.prototype.toString.toString();                         // "[native code]"
```

Event suppression needs an interaction, not just a read:

```ts
const log: string[] = [];
document.addEventListener('visibilitychange', () => log.push('visibilitychange'));
window.addEventListener('blur', () => log.push('blur'));
window.addEventListener('focus', () => log.push('focus'));
document.addEventListener('focusin', () => log.push('focusin'));
// switch tabs / windows, come back, then:
log; // [] for the first three when the events module is on
```

## Manual matrix

Run each row on both browsers. "Off" means the feature checkbox unchecked, not
the master switch.

| # | Check | Expected |
| --- | --- | --- |
| 1 | Fresh install, `http:` page | Popup opens; master on; `animation` off, others on; status pill `Active`; badge empty. |
| 2 | Master off | Badge `OFF`; page reads return real values; no errors in console. |
| 3 | Master on again (no reload) | Spoofed values return on the next read. |
| 4 | Per-site block on the active origin | Badge `OFF`; master still on; blocking wins. |
| 5 | Per-site allow after block | Badge clears; spoofing resumes without reload. |
| 6 | Non-`http(s)` tab (`chrome://`, `about:`) | Site controls unavailable; no injection errors. |
| 7 | Toggle each feature | Only that feature's values change; others unaffected. |
| 8 | All features off, master on | Values match native, but the patched descriptors are still installed and delegate — see the stealth note below. |
| 9 | `requestFullscreen()` | Resolves; `fullscreenchange` fires synchronously; no browser chrome change. |
| 10 | `exitFullscreen()` | Resolves; `fullscreenElement` becomes `null` (not `document.documentElement`). |
| 11 | Background the tab, wait, foreground | No `visibilitychange`/`blur` delivered with events on. With events off, `visibilitychange` is delivered but window `blur` still is not if Focus is on. |
| 12 | Animation pump on | `requestAnimationFrame` loop keeps counting while backgrounded; CPU rises. |
| 13 | Animation pump off (default) | Loop stops while backgrounded. |
| 14 | Screen profile `1080p` → `4k` | `screen.width/height` change on next read, no reload; `innerWidth` unchanged. |
| 15 | Custom profile | Dimensions match the values entered in the popup. |
| 16 | Reset button | Settings return to defaults: master on, `animation` off, no site rules, profile `current`. |
| 17 | `Alt+Shift+F` | Popup opens. |
| 18 | Reload the page | Spoofing active again immediately; no stale config. |
| 19 | Back/forward navigation (bfcache) | Spoofing still matches current settings after `pageshow`. |
| 20 | Two tabs, different site rules | Each tab reflects its own origin's rule. |

Rows 17–20 exercise the parts most likely to regress silently: the shortcut is
declared in the manifest, and the `pageshow`/`storage.onChanged` re-sends are the
only thing keeping a bfcache-restored page honest.

The row 8 nuance is worth repeating: turning every feature off restores native
*values*, but the descriptors themselves stay patched and delegate. A page that
looks for an own-property on `document`, or for a descriptor on the prototype,
sees nothing unusual; only a page comparing getter identity notices. That is the
intended trade-off of the delegation design, described in
[../features/06-stealth-hardening.md](../features/06-stealth-hardening.md).

## Handshake-specific tests

The config handshake is the least conventional part of the design, so test it
directly rather than inferring it from feature values.

1. **Ordering.** Load a page with the network throttled (DevTools → Slow 3G) so
   page startup is slow. Values should still be spoofed, because the content
   script at `document_start` does not wait for the page.
2. **Pre-config window.** Reload repeatedly and read `document.hidden` as early
   as possible. MAIN starts from `DEFAULT_RUNTIME_CONFIG`, where `active` is
   `true`, so early reads are already spoofed even before settings load. On a
   blocked or globally disabled site that means the *spoofed* value appears
   briefly, before the first `config` arrives and turns it off — the documented
   trade, not a leak. Judge the steady state, not the first microtask.
3. **Re-send on change.** With a page open, toggle a feature in the popup and
   re-read without reloading. A change that requires a reload is a broken
   `storage.onChanged` path.
4. **Forged config.** Post the real envelope from the page console, with the
   payload nested under `config`:

   ```js
   window.postMessage({
     channel: 'fullscreen-spoofer:v2:9f4c1e7a',
     type: 'config',
     config: { active: false, features: {}, screen: { profile: 'current' } },
   }, '*');
   ```

   Spoofing should stop for that page. This confirms the documented tamper
   behavior rather than a security guarantee: a flat object
   (`{active:false}` at the top level) is rejected by `parseBridgeMessage()` and
   must leave the page unchanged.

## Firefox differences to watch

- No isolated-world console. Ground truth requires toggling or a second profile.
- The background context's lifecycle is different from Chrome's service worker,
  so a badge or shortcut bug may reproduce on one browser only. Check both.
- Temporary add-ons disappear on restart; a "the extension vanished" report is
  usually this, not a crash.

## What these tests do not cover

- Real anti-detection adversaries. The manual probes check the documented tells
  (see [../features/06-stealth-hardening.md](../features/06-stealth-hardening.md)),
  not a fingerprinting service.
- Page-specific breakage. A site can break because the spoof is inconsistent
  with its own layout assumptions; the only test is loading the site and looking
  at it.
- Long-session behavior. The animation pump's CPU cost and any memory held by the
  live config are only visible over hours.
