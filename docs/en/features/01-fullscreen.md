# Fullscreen spoofing

The fullscreen module makes a page's Fullscreen API reads succeed as if an
element were fullscreen, and makes `requestFullscreen()` resolve instead of
waiting for a user gesture and browser chrome change.

## Patched surface

Everything below is defined on the shared prototype, not on the instance, and is
only overridden while the feature is active.

**A descriptor is patched only if the engine already defines it.** Creating a
`moz*` or `ms*` alias in a browser that never had one is itself a fingerprint, so
the vendor rows below are conditional rather than universal.

| Property / method | Defined on | Reported when active |
| --- | --- | --- |
| `fullscreenElement` | `Document.prototype` | The element tracked from the last `requestFullscreen` call while it is still connected, otherwise `this.documentElement`. |
| `fullscreenEnabled` | `Document.prototype` | `true` |
| `webkitFullscreenElement`, `mozFullScreenElement`, `msFullscreenElement` | `Document.prototype`, where defined | Same element as `fullscreenElement` |
| `webkitFullscreenEnabled`, `mozFullScreenEnabled`, `msFullscreenEnabled` | `Document.prototype`, where defined | `true` |
| `fullscreen` (legacy boolean) | `Document.prototype`, **only where the engine defines the descriptor** | `true` |
| `requestFullscreen()` | `Element.prototype` | Resolves immediately; records the element; dispatches the change events synchronously |
| `webkitRequestFullscreen()`, `mozRequestFullScreen()`, `msRequestFullscreen()` | `Element.prototype`, where defined | Same behavior |
| `exitFullscreen()` | `Document.prototype` | Resolves; clears the tracked element; dispatches the change events synchronously |
| `webkitExitFullscreen()`, `mozCancelFullScreen()`, `msExitFullscreen()` | `Document.prototype`, where defined | Same behavior |

The capitalization is not cosmetic: the historical Firefox spellings are
`mozFullScreenElement`, `mozFullScreenEnabled`, `mozRequestFullScreen`, and
`mozCancelFullScreen`, and the module uses exactly those. The authoritative list
is the descriptor table at the top of the fullscreen module.

The `fullscreenEnabled` property is what a page uses to decide whether to
attempt fullscreen at all, while `fullscreenElement` is what it uses to decide
whether it is *currently* fullscreen. Both must agree, otherwise libraries that
check one before the other take a fallback path.

## What `requestFullscreen()` does

The patched method records the element, emits the change events, and returns a
resolved promise — in that order, with no deferral:

```ts
// Shape of the behavior, not the literal source.
Element.prototype.requestFullscreen = function requestFullscreen(this: Element) {
  if (!isActive()) return originalRequestFullscreen.call(this);
  ctx.requestedFullscreenElement = this;
  emitFullscreenEvents();          // synchronous
  return Promise.resolve();
};
```

1. Records the element so subsequent `fullscreenElement` reads return it.
2. Dispatches `fullscreenchange` (and the vendor-prefixed change events)
   **synchronously**, before the method returns.
3. Returns an already-resolved promise, so `await element.requestFullscreen()`
   continues instead of rejecting with a permission error.

Because the dispatch is synchronous, a `fullscreenchange` listener runs before
the caller's `await` continues. Code that awaits the promise and *then* reads
state sees the event already delivered; code that expects the event on a later
task will not. There is no user-gesture requirement in the patched path and no
browser chrome change, but the element's `:fullscreen` CSS state does not apply
(see the limits below).

`exitFullscreen()` does the same in reverse: it clears the tracked element,
sets an `exited` flag, dispatches the change events synchronously, and resolves.
The getter then checks three states in order:

1. If a request is in flight (`requestedFullscreenElement` is connected), return it.
2. If `exited` is true, return `null`.
3. Otherwise return `document.documentElement` (the default illusion).

This three-way state means **after an explicit exit, `fullscreenElement` becomes
`null`**, which matches what a real `exitFullscreen()` does and lets sites like
YouTube clear their fullscreen UI in their `fullscreenchange` handler. A fresh
page that never called the API still sees the default illusion.

## Event behavior

Each synthetic event is a plain `Event` dispatched on `document`, not a
`FullscreenChangeEvent` (no such constructor exists). It carries no payload and
bubbles like any other event dispatched on `document`.

Both `requestFullscreen()` and `exitFullscreen()` dispatch the same set, one of
each that the engine names:

```text
fullscreenchange, webkitfullscreenchange, mozfullscreenchange, MSFullscreenChange
```

`fullscreenerror` is not dispatched by the patched path: since nothing can fail,
the error event is never reached. A page that treats "no error event within N
ms" as failure will still see its timeout fire.

## Limits

| Limit | Effect |
| --- | --- |
| `:fullscreen` CSS pseudo-class | Not spoofed. Elements do not enter the browser's fullscreen top layer, so styles keyed off `:fullscreen` never apply, and `:not(:fullscreen)` keeps matching. |
| Layout and viewport | Unchanged. The page's CSS viewport keeps its real size; the extension does not resize anything. |
| Browser UI | Unchanged. There is no fullscreen mode, no toolbar hiding, no escape-key handling. |
| Screen metrics | Unrelated; `screen.*` only changes if the screen feature is on. See [03-screen-metrics.md](03-screen-metrics.md). |
| `document.fullscreenElement` identity | A page can compare the returned element's own properties or its position in the DOM; the spoof returns a real element, so only the *fullscreen* claim is synthetic. |

The `:fullscreen` gap is the most reliable way to tell a spoofed page from a
genuinely fullscreen one, because it is observable from CSS alone via
`getComputedStyle` or a `matchMedia`-style probe of a styled element. If a site
depends on `:fullscreen` for its layout, it will look non-fullscreen no matter
what the API reports.

## Verifying it

In the page console with the feature on:

```ts
// Three-way state
document.fullscreenElement;                  // documentElement (default illusion)
await document.documentElement.requestFullscreen();
document.fullscreenElement === document.documentElement; // true — requested state
document.exitFullscreen();
document.fullscreenElement;                  // null — exited state
document.fullscreen;                          // false (legacy)
```

After the feature is toggled off or the origin is blocked, the getters delegate to the original browser implementation.

That the promise resolved is the interesting assertion; the browser will not
show any chrome change. To confirm the patch is on the prototype rather than the
instance:

```ts
Object.getOwnPropertyDescriptor(Document.prototype, 'fullscreenElement');
Object.getOwnPropertyDescriptor(document, 'fullscreenElement'); // undefined
```

With the feature off, the same reads must return the browser's real values —
`fullscreenElement` is `null` in a normal tab, and `requestFullscreen()` rejects
without a user gesture.
