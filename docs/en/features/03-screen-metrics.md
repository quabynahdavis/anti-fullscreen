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
| `outerWidth`, `outerHeight` | `Window.prototype` | yes |
| `screenX`, `screenY` | `Window.prototype` | yes |
| `screenLeft`, `screenTop` | `Window.prototype` | yes |
| `innerWidth`, `innerHeight` | — | **no — left real** |
| `devicePixelRatio` | — | **no — left real** |
| `screen.orientation` | — | **no — left real** |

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

`current` is not "spoof to the current value"; it means "do not override", so the
feature is effectively inert for `screen.*` while that profile is selected. The
effective profile reaches MAIN through the handshake as a resolved value; see
[../architecture/02-content-script-worlds.md](../architecture/02-content-script-worlds.md).

How `availWidth`/`availHeight` derive from a profile (whether they equal
`width`/`height` or subtract window-manager space) and what `colorDepth` /
`pixelDepth` are set to are decided by the screen module. Confirm there before
depending on the exact numbers; a page comparing `availHeight` against `height`
for a taskbar-sized difference is a realistic check.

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
screen.availWidth;     // profile-dependent, see the module
screen.colorDepth;     // module-defined
window.outerWidth;     // spoofed
window.screenX;        // spoofed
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
- **`screen.isExtended` and multi-screen APIs** are not covered by this
  documentation; if the module does not patch them, they report the real
  configuration.
- **No effect on layout or rendering.** Changing `screen.*` does not resize the
  window or the viewport. See [01-fullscreen.md](01-fullscreen.md) for the
  related, also-unspoofed `:fullscreen` CSS state.
- **Consistency is the weak point, not the values.** The spoofed numbers are
  plausible in isolation; the pairs (`screen.width` vs `innerWidth`,
  `outerWidth` vs `innerWidth`, `screen.*` vs `devicePixelRatio`) are where a
  determined page finds the seam.
