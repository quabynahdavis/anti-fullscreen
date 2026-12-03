# Stealth hardening

The previous modules decide *what* a page reads. This module decides *how hard it
is to notice that the reading is synthetic*. It is the difference between the
1.0.0 prototype — which redefined properties directly on the `document` object —
and the current implementation.

Hardening is a mitigation, not a guarantee. The honest summary: it defeats the
cheap checks, it does not defeat a determined adversary. The limits section is
part of the specification, not a disclaimer.

## Principle 1 — patch prototypes, not instances

The prototype is the natural location for a WebIDL attribute, so patching there
matches where the browser's own definition lives.

```ts
// 1.0.0 prototype — detectable: `document` unexpectedly has an own property.
Object.defineProperty(document, 'fullscreenElement', {
  get: () => document.documentElement,
});

// Current — the own-property check returns undefined, as on a clean page.
Object.defineProperty(Document.prototype, 'fullscreenElement', {
  configurable: true,
  enumerable: true,
  get: () => /* ... */,
});
```

A page can trivially run `Object.getOwnPropertyDescriptor(document, 'fullscreenElement')`
and, in the old version, get a descriptor where a clean browser returns
`undefined`. With prototype patching that check passes. The patched definition
must still be on the same prototype the browser uses (`Document`, `Element`,
`Screen`, `Window`) — putting it on `EventTarget` or `Object.prototype` would be
visible in `Object.getOwnPropertyNames` on the wrong object.

## Principle 2 — preserve descriptor flags

Each replacement descriptor is written to match what WebIDL exposes:

| Kind | Flags used |
| --- | --- |
| Accessor (getter/setter) | `get`, `set` preserved; `enumerable: true`; `configurable: true` |
| Method | `value`, `writable: true`; `enumerable: true`; `configurable: true` |

`configurable: true` is required for the patch to be re-appliable and matches the
browser's own attributes. `enumerable: true` matters because attribute
enumeration (`for...in` over the prototype, or `Object.keys(Document.prototype)`)
would otherwise reveal a non-enumerable outlier. The setter, when a property has
one, is preserved and delegated rather than dropped — a missing setter is itself
a difference.

## Principle 3 — delegate when off

Every patched definition falls back to the original when its feature is disabled:

```ts
const originalHidden = Object.getOwnPropertyDescriptor(Document.prototype, 'hidden')!;

Object.defineProperty(Document.prototype, 'hidden', {
  configurable: true,
  enumerable: true,
  get(this: Document) {
    return active('visibility') ? false : originalHidden.get!.call(this);
  },
});
```

Three properties of this pattern are load-bearing:

- The original descriptor is captured **once**, at install time, before any
  patch. Re-reading it later would capture the patch instead of the native
  definition.
- The original getter is called with the correct `this`, so a document from a
  different frame still behaves correctly if the same prototype is shared (it is
  not shared across frames, but the discipline matters).
- Disabling a feature is a branch change, not an uninstall, which is what makes
  the popup's toggles apply without a reload.

## Principle 4 — look native to `Function.prototype.toString`

Patched functions are marked so that the usual fingerprint check passes:

```ts
const nativeToString = Function.prototype.toString;
const nativeLooking = new WeakMap<Function, string>();

function markNative<T extends Function>(fn: T, name: string, kind: 'get' | 'method'): T {
  const body = kind === 'get'
    ? `function get ${name}() { [native code] }`
    : `function ${name}() { [native code] }`;
  nativeLooking.set(fn, body);
  return fn;
}

Function.prototype.toString = markNative(function toString(this: Function) {
  return nativeLooking.get(this) ?? nativeToString.call(this);
}, 'toString', 'method');
```

The wrapper is itself registered as native, so `Function.prototype.toString.toString()`
returns `"function toString() { [native code] }"` rather than exposing the
wrapper. Getters get the `get name()` spelling, because `toString()` on a native
accessor includes the `get` keyword and a mismatch there is an easy tell.

This is a `WeakMap` lookup on every `toString` call, which is a small but real
performance cost for code that stringifies functions in a loop. It is the price
of the masking.

## What a determined page can still check

| Check | Still works? |
| --- | --- |
| `Object.getOwnPropertyDescriptor(document, 'x')` is `undefined` | No tell — prototype patched. |
| Descriptor flags match WebIDL | No tell — flags preserved. |
| `fn.toString()` is `[native code]` | No tell — masked. |
| `Object.getOwnPropertyDescriptor(Document.prototype, 'x').get === originalGetter` | **Tell** — the getter object is not identical to the browser's, and a page that captured the native getter before `document_start` can compare identities. |
| `fn.toString === Function.prototype.toString` identity, or `toString.name`/`length` | Not masked for every function; a page can compare `toString` function identities across realms. |
| Cross-realm comparison | **Tell** — an `about:blank` iframe or a `MessageChannel`-based worker has its own prototypes; the patched top-frame values will not match. The manifest declares no `all_frames`, so sub-frames are not patched at all. |
| `Error().stack` inside a patched getter | **Tell** — the stack frame is not a native frame. |
| Behavior of `:fullscreen`, layout, rendering | **Tell** — see [01-fullscreen.md](01-fullscreen.md). |
| `requestAnimationFrame` cadence, timing | **Tell** — see [04-animation-pump.md](04-animation-pump.md). |
| The bridge `postMessage` channel (`fullscreen-spoofer:v2:9f4c1e7a`) | **Tell** — see [../architecture/02-content-script-worlds.md](../architecture/02-content-script-worlds.md). |

The pattern in that table is that *definition-level* checks are handled and
*identity-level* and *rendering-level* checks are not. Masking identity would
require replacing the original getter object itself, which is not possible while
still delegating to it.

## Where the hardening does not apply

- **Already-saved references.** A page script that grabs the native getter before
  the content script runs keeps a working reference to the real definition. At
  `document_start` this window is small, but it is not zero, and inline scripts
  are a plausible competitor.
- **Other realms.** Workers, worklets, and same-origin iframes are separate
  realms. They are covered only if the manifest injects into them.
- **Non-JS surfaces.** CSS, layout, rendering, network timing, and browser UI are
  outside this module's reach entirely.
- **The extension's own presence.** No amount of descriptor fidelity hides an
  injected script from a page that looks for the message channel or for
  observable side effects.

## Verifying the hardening

In the page console, with features on and then off:

```ts
// Instance check: undefined in both states.
Object.getOwnPropertyDescriptor(document, 'fullscreenElement'); // undefined

// Descriptor shape: correct in both states.
const d = Object.getOwnPropertyDescriptor(Document.prototype, 'fullscreenElement');
({ configurable: d?.configurable, enumerable: d?.enumerable, isAccessor: !!d?.get });

// Native-looking source.
Document.prototype.requestFullscreen.toString();
// "function requestFullscreen() { [native code] }"

// Delegation when off: must equal the real value, not a spoofed one.
document.fullscreenElement; // null in a normal tab when the feature is off
```

If `toString()` shows the patched body, the masking is broken. If the value is
still spoofed with the feature off, the delegation branch is broken. Both are
regressions in this module rather than in the feature modules, because the
feature modules only supply the value.

## Design stance

The goal is a page that relies on ordinary feature detection, library fallbacks,
or simple fingerprinting and behaves as if the spoof were real. A page that
deliberately hunts for extension tampering — cross-realm checks, getter identity,
timing, rendering — will find it. Should the priority shift toward resisting that
class of adversary, the honest answer is that content-script patching is the
wrong architecture, not that this module needs more tricks.
