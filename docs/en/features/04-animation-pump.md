# Animation pump

The animation module is the only feature that is off by default, and the only
one that changes *when* page code runs rather than *what* it reads. It is
explicitly best-effort: it can make animation loops tick in a background tab, but
it cannot make the browser render, composite, or schedule like a foreground tab.

## What it does

`requestAnimationFrame` normally fires only when the page is being composited,
which stops in a background tab. The module replaces it with a pump that is
driven by `MessageChannel` messages, so callbacks are scheduled by the event loop
rather than by the compositor:

```ts
// Shape of the mechanism, not the literal source.
const channel = new MessageChannel();
channel.port1.onmessage = () => {
  const now = performance.now();
  for (const cb of pending) cb(now);
  pending.clear();
  if (pending.size) channel.port2.postMessage(0);
};

globalThis.requestAnimationFrame = (cb: FrameRequestCallback) => {
  if (!enabled()) return originalRaf.call(globalThis, cb);
  const id = nextId++;
  pending.set(id, cb);
  if (!scheduled) {
    scheduled = true;
    channel.port2.postMessage(0);
  }
  return id;
};
```

The patch is installed on `Window.prototype` (and reached through the global
`requestAnimationFrame` / `webkitRequestAnimationFrame` entry points) so both the
bare function call and a saved method reference are covered.

## Why `MessageChannel`

Browsers clamp `setTimeout` and `setInterval` aggressively in background tabs —
to roughly one call per second, and under intensive throttling to far less. A
message posted to a `MessagePort` is a task in the event loop rather than a
timer, so it is not subject to the timer clamp. That makes it a better substrate
for a pump than a recursive `setTimeout`.

It is not a bypass. Browsers have other protections for background tabs
(rendering is still suspended, some scheduling and priority hints still apply),
and the details differ per browser and version. The pump wins the timer clamp;
it does not win back compositing.

## Consequences for page code

| Aspect | Behavior |
| --- | --- |
| Callback argument | A `performance.now()`-style timestamp from the pump, not a compositor frame timestamp. |
| Cadence | As fast as the event loop drains, not tied to display refresh or vsync. |
| `cancelAnimationFrame` | Honored — the id returned by the patched `requestAnimationFrame` can be cancelled. |
| Nesting | A callback that schedules another callback keeps the pump alive. |
| Background visibility | Callbacks keep firing, which is the point — and is also observable. |

Because the cadence is not vsync-bound, a loop that assumes ~16.7 ms steps will
run at whatever rate the event loop gives it. Code that accumulates deltas from
the timestamp argument behaves better than code that assumes a fixed step.

## Detectability

The pump is the feature most likely to be noticed, for three reasons:

- **Callbacks fire while hidden.** With the visibility and event modules on, the
  page believes it is visible, so a page comparing "am I visible?" with "did
  `requestAnimationFrame` fire?" sees agreement. But a page that separately
  measures frame cadence — for example, by timing the interval between callbacks
  — sees a pattern that does not match a real display refresh.
- **Timing signature.** `MessageChannel`-driven callbacks produce tighter,
  more uniform intervals than compositor-driven ones, and they do not align to
  any display period.
- **Scheduling cost.** A pump on a fast loop consumes CPU in a tab the browser
  believes is idle. Over a long session this is visible as battery drain or
  fan activity even when nothing is drawn.

This is why it is off by default and why the docs describe it as best-effort
rather than as a background-rendering fix. If a page only needs timers to keep
running, declare why; if it needs animation, the pump gives it callbacks but not
frames.

## Interaction with other modules

- **Visibility** — independent. `document.hidden` is `false` only when the
  visibility feature is on; the pump works with it off too, which would produce
  the odd combination of "hidden" plus firing `requestAnimationFrame`.
- **Events** — independent. `visibilitychange` filtering does not affect the
  pump's scheduling.
- **Screen** — independent. No shared state.

There is no dependency between modules, which also means there are no
consistency checks: enabling the pump alone is a valid (if inconsistent)
configuration and the extension does not warn about it.

## Verifying it

With the feature **off** (the default), a background tab should stop ticking:

```ts
let n = 0;
const loop = () => { n++; requestAnimationFrame(loop); };
requestAnimationFrame(loop);
// switch tabs for ~10 s, come back
n; // small — the browser suspended the loop
```

With the feature **on**, the same probe should keep counting while the tab is in
the background, at a rate set by the event loop rather than by the display:

```ts
performance.now(); // compare timestamps between two callbacks
```

Take the measurement with the tab genuinely backgrounded (another window in
front), not merely unfocused, since occlusion handling differs between
platforms. Chrome's tab-strip "throttled" indicators and DevTools' performance
panel can both show whether the browser is still clamping.

## Limits

- **No rendering.** Canvas `drawImage`, WebGL, and video frames still do not
  advance in a background tab; callbacks run, output does not appear.
- **No guarantee against throttling.** The pump avoids the timer clamp, not
  every background policy. Behavior is browser- and version-dependent, and this
  document deliberately does not promise a specific rate.
- **CPU cost.** This is the one feature that spends user resources continuously.
  Leave it off unless a specific site needs it.
- **Not invisible.** Timing and cadence are observable; see the detectability
  section above.
