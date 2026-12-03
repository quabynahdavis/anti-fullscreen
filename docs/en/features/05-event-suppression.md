# Event suppression

Some signals are not properties. A page can learn that a tab was backgrounded
from the events the browser dispatches, regardless of what `document.hidden`
reports. This module filters those events so the property spoof and the event
stream tell the same story.

## What is filtered

| Event | Target | Filtered |
| --- | --- | --- |
| `visibilitychange` | `document` | yes |
| `webkitvisibilitychange` | `document` | yes |
| `mozvisibilitychange` | `document` | yes |
| `blur` | `window` | yes |
| `focus` | `window` | yes |
| `focusin` | any | **no — deliberately** |
| `focusout` | any | **no — deliberately** |

The `document.onvisibilitychange` handler attribute is patched too, using the
same predicate, so a page that assigns a handler instead of calling
`addEventListener` is covered as well.

Everything not listed in that table is outside the filtered set, including
`pagehide`/`pageshow`, `freeze`/`resume` if the browser dispatches them, and
element-level `blur`/`focus`.

The scope is precise: `shouldDrop()` drops a registration when the event type is
one of the three visibility events, or when the type is `blur`/`focus` **and the
registration target is `window`**. Element-level `blur`/`focus` (an input losing
focus, for example) are left alone, because suppressing those would break
ordinary form behavior without helping the tab-level story. Dropped
registrations are remembered per target, so a later `removeEventListener` with the
matching listener and capture flag succeeds instead of silently failing.

`focusin` and `focusout` are intentionally not filtered. They bubble, they are
used by form validation and by accessibility tooling, and blocking them produces
visible breakage for no gain: they fire on element focus changes within the same
window, not on tab switches.

## Why filter at all

`visibilitychange` and `blur`/`focus` are how a page learns about a state change
without polling. If `document.visibilityState` says `"visible"` but a
`visibilitychange` event arrives saying otherwise, a page that trusts the event
over the property gets the real answer. Suppressing the event removes the
contradiction.

The cost is that legitimate handlers also stop running: a video player that
pauses on `visibilitychange`, a chat client that marks itself away on `blur`, and
a "save on tab hide" handler all silently do nothing. That is a user-visible
behavior change on sites that rely on these events, and it is the main reason
the module is a separate checkbox rather than always-on.

## How suppression is scoped

The module installs its interception at `document_start`, which places it before
any page script can register its own listeners. Two consequences follow:

- **Listeners registered after the patch are filtered.** This covers essentially
  all page code, because page scripts run after `document_start`.
- **Listeners registered before the patch are not.** A listener installed by an
  inline script in the document head could, depending on ordering, survive
  filtering. In practice the content script at `document_start` runs first, so
  the window is narrow — but it is not a formal guarantee.

Suppression is not "event never dispatched": for `focusin`/`focusout` and the
events listed as not filtered, dispatch is normal. For the filtered set, the
registration itself is dropped: a page calling `addEventListener` on the window
or document does not get attached to the real event target while the predicate
holds, so the callback never runs.

## Interaction with the focus and visibility modules

Three independent flags can produce the same observable "no event" result, and
they compose:

| Configuration | `document.hidden` | `visibilitychange` delivered | window `blur` delivered |
| --- | --- | --- | --- |
| All off | real | yes | yes |
| Visibility only (Focus off) | `false` | yes (real event, contradicts property) | yes |
| Events only | real | no | no |
| Visibility + Events | `false` | no | no |
| Focus on, everything else off | real | yes | no |

The rows above assume **Focus is off** except the last one. Focus independently
suppresses window `blur`/`focus` listeners (and the `window.onblur` /
`window.onfocus` attributes), so a "Visibility only" configuration still
delivers `blur` only when Focus is also off.

The "visibility only" row is the interesting one: the page is told it is visible
by the property but still receives the real transition event. That combination
is internally inconsistent and easy to detect. If the goal is a coherent story,
the visibility and events modules belong together.

## Verifying it

```ts
const log: string[] = [];
document.addEventListener('visibilitychange', () => log.push('visibilitychange'));
window.addEventListener('blur', () => log.push('window:blur'));
window.addEventListener('focus', () => log.push('window:focus'));
document.addEventListener('focusin', () => log.push('focusin'));

// switch away and back, then read:
log; // with events on: [] for the first three; focusin entries may appear
```

Check the negative case as carefully as the positive one: with **both** the
events and focus modules off, `log` must contain the real events. Turning events
off alone is not enough, because Focus keeps suppressing window `blur`/`focus`
on its own. If the events stay missing with both off, the patch is not delegating
correctly — a bug in the stealth layer, not the feature (see
[06-stealth-hardening.md](06-stealth-hardening.md)).

`pagehide`/`pageshow` are not part of the filtered set in the current
implementation. That matters because the ISOLATED script listens for `pageshow`
to re-send config
([../architecture/02-content-script-worlds.md](../architecture/02-content-script-worlds.md)):
the two listeners live in different worlds, so MAIN's filter would not affect the
ISOLATED one either way, but keeping the lifecycle events unfiltered avoids any
question of the page's own bfcache bookkeeping breaking.

## Limits

- **The browser still knows.** Suppression changes what the page observes, not
  what the browser does. A page cannot ask the browser directly, but extension
  or DevTools instrumentation can.
- **Non-JS signals remain.** A page can use `IntersectionObserver`,
  `requestVideoFrameCallback`, `captureStream` frame counts, or simply compare
  timestamps to infer that it was not being rendered. None of those are events.
- **Already-attached listeners and `on*` properties.** This module also patches
  `document.onvisibilitychange`; the focus module handles `window.onblur` /
  `window.onfocus` separately (see
  [02-visibility-and-focus.md](02-visibility-and-focus.md)). A listener attached
  before `document_start` is outside all of these.
- **`focusin`/`focusout` remain available.** A page that uses them to detect
  focus change still can, which is a deliberate tolerance rather than an
  oversight.
