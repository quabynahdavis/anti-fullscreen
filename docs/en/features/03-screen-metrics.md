# Screen metrics

The screen module replaces the size and position numbers a page reads from
`screen` and from the window's outer geometry. It is the module that makes a
small browser window look like a large desktop display.

## Patched surface

| Property | Defined on | Spoofed |
| --- | --- | --- |
| `width`, `height` | `Screen.prototype` | yes |
| `availWidth`, `availHeight` | `Screen.prototype` | yes |
| `availLeft`, `availTop` | `Screen.prototype` (where present) | yes |
| `colorDepth`, `pixelDepth` | `Screen.prototype` | yes |
| `outerWidth`, `outerHeight` | `Window.prototype` where it exists, **and** the `window` own accessor in Chromium | yes |
| `screenX`, `screenY` | same as `outerWidth` | yes |
| `screenLeft`, `screenTop` | same as `outerWidth` | yes |
| `innerWidth`, `innerHeight` | — | **no — left real** |
| `devicePixelRatio` | — | **no — left real** |
| `screen.orientation` | — | **no — left real** |

The window metrics exist in two places: Chromium exposes many window attributes as
own accessors on the `window` object, while Firefox defines them on
`Window.prototype`. The module patches each location where a descriptor exists
(with the same descriptor shape), so a read through either the global or the
prototype is covered.

Note that `screenLeft`/`screenTop` are aliases of `screenX`/`screenY` in
browsers that expose both; they are patched to the same value so the aliases do
not disagree. `availLeft`/`availTop` only exist on some platforms, so the module
patches them only where the browser defines them.

## Profiles

The popup selects one profile; the isolated script resolves it into the numbers
MAIN applies.

| Profile | Reported `width` × `height` |
| --- | --- |
| `current` | The real screen — the module delegates instead of overriding. |
| `1080p` | 1920 × 1080 |
| `1440p` | 2560 × 1440 |
| `4k` | 3840 × 2160 |
| `custom` | `customScreen.width` × `customScreen.height` from settings |

For a fixed or custom profile, the remaining `Screen.prototype` values are
derived from the same pair rather than from the real display:

| Field | Value |
| --- | --- |
| `availWidth` / `availHeight` | Equal to the profile `width` / `height` — no taskbar or dock space is subtracted. |
| `availLeft` / `availTop` | `0` |
| `colorDepth` / `pixelDepth` | `24` |

For `current`, every `Screen.prototype` getter delegates to the real screen, so
the display values are the browser's own.

`current` is not "spoof to the current value"; for `Screen.prototype` it means
"do not override". It is **not** inert overall, though: the window metrics are
still spoofed. `outerWidth`/`outerHeight` report the real screen's width/height,
and `screenX`/`screenY`/`screenLeft`/`screenTop` report `0`. In a windowed
session that is already a claim — a window that is not at the top-left of a
full-size display still reports `0, 0`.

The effective profile reaches MAIN through the handshake as a resolved value; see
[../architecture/02-content-script-worlds.md](../architecture/02-content-script-worlds.md).

## Why `innerWidth` and `devicePixelRatio` stay real

This is the most important design decision in the module, and it is deliberate:

- `innerWidth` / `innerHeight` describe the **layout viewport**. The page's own
  CSS is laid out in that viewport, so reporting a different number makes the
  page's `100vw` math disagree with its actual rendered width. A page that
  measures a full-width element's `getBoundingClientRect().width` against
  `innerWidth` would see the contradiction immediately.
- `devicePixelRatio` is observable through `window.matchMedia` resolution
  queries and canvas backing-store behavior. Reporting a value the GPU does not
  honor produces a mismatch between what the page computes and what it renders.

Leaving them real means the module spoofs *display* size while keeping
*viewport* size honest. The trade-off is that the two no longer agree, which is
itself a signal — see the limits.

## The inconsistency this creates

On a genuinely fullscreen 4K display, `screen.width` is 3840 and `innerWidth` is
close to it. With a 900-pixel-wide browser window and the `4k` profile,
`screen.width` reports 3840 while `innerWidth` reports ~900. A page can compute
`screen.width - innerWidth` and get a number that no real fullscreen window
produces.

The same applies to `outerWidth`: a real window at 3840 wide has a large
`innerWidth` too. The module cannot fix this without lying about the layout
viewport, which would break rendering assumptions more visibly than it helps.
If a site is known to check viewport-to-screen ratios, the honest options are a
smaller profile or `current`.

`screen.orientation` is left real for the same class of reason: it is tied to
the device and to `matchMedia('(orientation: ...)')`, and overriding one without
the other creates a contradiction. A desktop profile on a rotated device will
therefore still report the real orientation.

## Verifying it

```ts
screen.width;          // e.g. 1920 with the 1080p profile
screen.height;         // 1080
screen.availWidth;     // equals the profile width (1920) — not the real display
screen.availHeight;    // equals the profile height
screen.availLeft;      // 0
screen.colorDepth;     // 24
screen.pixelDepth;     // 24
window.outerWidth;     // spoofed — with `current`, the real screen width
window.screenX;        // 0 while active
window.innerWidth;     // real — deliberately
window.devicePixelRatio; // real — deliberately
screen.orientation.type; // real — deliberately
```

Cross-check the real values with the extension disabled, or in Chrome's ISOLATED
world console context. Comparing `window.outerWidth` before and after toggling
the checkbox also confirms the "no reload needed" path: the number changes on the
next read, with no page reload.

## Limits

- **Desktop-shaped assumption.** Profiles assume a single-monitor desktop. A page
  that reads `screen.availLeft`/`availTop`, multi-monitor offsets, or
  `window.screenX` relative to a negative coordinate is reading values the module
  sets from a single profile, not from a real multi-display layout.
- **`screen.isExtended` and multi-screen APIs** are not patched; they report the
  real configuration.
- **No effect on layout or rendering.** Changing `screen.*` does not resize the
  window or the viewport. See [01-fullscreen.md](01-fullscreen.md) for the
  related, also-unspoofed `:fullscreen` CSS state.
- **Consistency is the weak point, not the values.** The spoofed numbers are
  plausible in isolation; the pairs (`screen.width` vs `innerWidth`,
  `outerWidth` vs `innerWidth`, `screen.*` vs `devicePixelRatio`) are where a
  determined page finds the seam.
