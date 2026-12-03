# Visibility and focus

Two related modules answer the question "does this page think the user is
looking at it?". The visibility module handles the Page Visibility API; the
focus module handles `document.hasFocus()` and the window-level focus events.
They are separate feature flags because sites use them for different purposes
and a user may want one without the other.

## Visibility

| Property | Defined on | Reported when active |
| --- | --- | --- |
| `hidden` | `Document.prototype` | `false` |
| `visibilityState` | `Document.prototype` | `"visible"` |
| `webkitHidden` / `webkitVisibilityState` | `Document.prototype` | `false` / `"visible"` |
| `mozHidden` / `mozVisibilityState` | `Document.prototype` | `false` / `"visible"` |

The two properties are patched together on purpose. `hidden` is defined as
`visibilityState === "hidden"` in the specification, and a page that reads both
and finds them inconsistent has a strong signal that something is patched. The
module keeps them consistent in the same getter branch.

With the feature off, both delegate to the original getters, so a backgrounded
tab reports the browser's truth. See
[../features/06-stealth-hardening.md](06-stealth-hardening.md) for the
delegation pattern.

### What this does not do

- It does not stop the browser from throttling the tab. Timers still clamp,
  rendering still stops, and network scheduling is unchanged. The page *reads*
  "visible"; the browser still treats it as hidden. See
  [04-animation-pump.md](04-animation-pump.md) for the separate, best-effort
  attempt at timers.
- It does not change `document.visibilityState` for code that captured the
  getter before `document_start`. Patching prototypes covers calls through the
  property; a page that stored `const getter = Object.getOwnPropertyDescriptor(...)`
  before the content script ran would keep the native one. In practice content
  scripts at `document_start` run before page scripts, so this window is small.
- It does not create visibility transitions. Nothing dispatches
  `visibilitychange` to simulate "became visible"; a page waiting for that
  event waits forever unless the events module lets the real one through (it
  does not — see [05-event-suppression.md](05-event-suppression.md)).

## Focus

| Surface | Behavior when active |
| --- | --- |
| `document.hasFocus()` | Returns `true`. |
| `window` `blur` event | Suppressed (not delivered to listeners registered after the patch). |
| `window` `focus` event | Suppressed. |
| `window.onblur` | Assignment is stored, but the handler is not invoked by a real blur. |
| `window.onfocus` | Same: stored, never fired by a real focus change. |

Only the **window** handler attributes are patched, on the `window` own accessor
in Chromium and on `Window.prototype` in Firefox — Chromium exposes these as own
accessors, Firefox on the prototype, so both locations are needed.
`document.onblur` / `document.onfocus` are not touched; a page using them would
see nothing anyway, because blur and focus do not target the document.

`hasFocus` is defined on `Document.prototype`, so it covers `document.hasFocus()`
and any saved reference to the method. It does not affect `document.activeElement`
— that stays real, so a page can still see which element has DOM focus, and
observing that `activeElement` is `null` or a non-input while `hasFocus()`
returns `true` is an inconsistency a page could notice.

The `onblur` / `onfocus` behavior is worth spelling out because it is unusual:
assigning a handler normally installs a listener that the browser invokes. Here
the setter stores the function and installs `null` on the real attribute, so
reading `window.onblur` returns the stored handler while a real blur does not
call it. Cleanup is `window.onblur = null`; `removeEventListener` is not the API
for an `on*` attribute and would be a no-op here as it is natively. Code that
relies on `onblur` firing — a "pause on tab switch" handler, for instance —
silently never runs.

## Interaction with the events module

The focus module and the events module overlap, and they are independent flags:

| Listener style | Focus module | Events module |
| --- | --- | --- |
| `window.addEventListener('blur', fn)` | suppressed | suppressed |
| `window.addEventListener('focus', fn)` | suppressed | suppressed |
| `window.onblur = fn` | stored, not called | also suppressed — the handler-attribute predicate is `focus \|\| events` |
| `document.addEventListener('focusin', fn)` | delivered | delivered — deliberately not filtered |
| `element.addEventListener('blur', fn, true)` | delivered (capture on a lower target) | delivered — filtering targets window listeners |

In other words: turning the focus module off restores `hasFocus` but **not** the
`onblur`/`onfocus` handlers, because the events flag alone is enough to keep them
inert. Window-level `blur`/`focus` listeners are likewise suppressed by either
flag. Both must be off for the window events and handlers to behave natively.

## Verifying it

```ts
document.hidden;                 // false
document.visibilityState;        // "visible"
document.webkitHidden;           // false
document.hasFocus();             // true

const seen: string[] = [];
window.addEventListener('blur', () => seen.push('blur'));
window.addEventListener('focus', () => seen.push('focus'));
// switch tabs, or open DevTools and detach/attach the window
seen;                            // [] while the events module is on
```

To check the real value, switch to the ISOLATED world context in Chrome and read
`document.visibilityState` there, or disable both modules and re-read. Be aware
that DevTools focus itself fires a real `blur` on the page in some window
managers, which is convenient for testing the suppression and confusing when
you forget it.

## Limits

- **Real throttling continues.** A hidden tab is still hidden to the browser.
  Any measurement based on wall-clock time will still show the delays.
- **Screenshot and occlusion signals are untouched.** A page that uses
  IntersectionObserver, `requestVideoFrameCallback`, or `captureStream` to infer
  foreground status may still conclude it is backgrounded.
- **`visibilityState` consistency is only as good as the patched pair.** A page
  that computes its own "hidden" from `document.hasFocus()` plus
  `document.visibilityState` gets a consistent "visible, focused" answer, but one
  that also reads `window.outerWidth`/`outerHeight` or `screen.*` may see a
  mismatch if the screen module is off. See
  [03-screen-metrics.md](03-screen-metrics.md).
