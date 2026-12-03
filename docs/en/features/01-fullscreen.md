# Fullscreen spoofing

The fullscreen module makes a page's Fullscreen API reads succeed as if an
element were fullscreen, and makes `requestFullscreen()` resolve instead of
waiting for a user gesture and browser chrome change.

## Patched surface

Everything below is defined on the shared prototype, not on the instance, and is
only overridden while the feature is active. Vendor spellings are included so
older libraries that probe the prefixed names get a consistent answer.

| Property / method | Defined on | Reported when active |
| --- | --- | --- |
| `fullscreenElement` | `Document.prototype` | A non-null element — the element tracked by the module, defaulting to `document.documentElement`. |
| `fullscreenEnabled` | `Document.prototype` | `true` |
| `webkitFullscreenElement`, `mozFullscreenElement`, `msFullscreenElement` | `Document.prototype` | Same element as `fullscreenElement` |
| `webkitFullscreenEnabled`, `mozFullscreenEnabled`, `msFullscreenEnabled` | `Document.prototype` | `true` |
| `fullscreen` (legacy boolean) | `Document.prototype` | `true` |
| `requestFullscreen()` | `Element.prototype` | Resolves immediately; records the element; dispatches `fullscreenchange` |
| `webkitRequestFullscreen()`, `mozRequestFullScreen()`, `msRequestFullscreen()` | `Element.prototype` | Same behavior, where the name exists |
| `exitFullscreen()` | `Document.prototype` | Resolves; clears the tracked element |
| `webkitExitFullscreen()`, `mozCancelFullScreen()`, `msExitFullscreen()` | `Document.prototype` | Same behavior, where the name exists |

The vendor name set includes historical capitalization (for example
`mozFullScreenElement` / `mozRequestFullScreen` / `mozCancelFullScreen`). The
authoritative list is the descriptor table in the fullscreen module; this table
groups the families rather than enumerating every casing.

The `fullscreenEnabled` property is what a page uses to decide whether to
attempt fullscreen at all, while `fullscreenElement` is what it uses to decide
whether it is *currently* fullscreen. Both must agree, otherwise libraries that
check one before the other take a fallback path.

## What `requestFullscreen()` does

The patched method does three things and returns:

```ts
// Shape of the behavior, not the literal source.
Element.prototype.requestFullscreen = function requestFullscreen(this: Element) {
  if (!enabled()) return originalRequestFullscreen.call(this);
  state.element = this;            // becomes the reported fullscreenElement
  queueMicrotask(() => {
    document.dispatchEvent(new Event('fullscreenchange'));
  });
  return Promise.resolve();
};
```

1. Records the element so subsequent `fullscreenElement` reads return it.
2. Returns an already-resolved promise, so `await element.requestFullscreen()`
   continues instead of rejecting with a permission error.
3. Dispatches a synthetic `fullscreenchange` on `document`, so handlers that
   wait for the state change run.

There is no user-gesture requirement in the patched path, and no browser chrome
change. The page's own `fullscreenchange` handler therefore runs, but the
element's `:fullscreen` CSS state does not apply (see the limits below).

`exitFullscreen()` clears the module's tracked element and resolves. What the
getters report immediately after an exit — the module's default element or
`null` — is decided by the fullscreen module's state handling; check it there
before writing code that depends on the post-exit value.

## Event behavior

The synthetic `fullscreenchange` is a plain `Event` dispatched on `document`.
It is not a `FullscreenChangeEvent` (no such constructor exists), it carries no
payload, and it bubbles like any other event dispatched on `document`.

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
document.fullscreenEnabled;                  // true
document.fullscreenElement;                  // an Element (document.documentElement by default)
await document.documentElement.requestFullscreen();
document.fullscreenElement === document.documentElement; // true
document.fullscreen;                          // true (legacy)
```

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
