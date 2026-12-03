# Animation pump

The animation module is the only feature that is off by default, and the only
one that changes *when* page code runs rather than *what* it reads. It is
explicitly best-effort: it can make animation loops tick in a background tab, but
it cannot make the browser render, composite, or schedule like a foreground tab.

## What it does

`requestAnimationFrame` normally fires only when the page is being composited,
which stops in a background tab. The module replaces it with a pump driven by
`MessageChannel` messages, so callbacks are scheduled by the event loop rather
than by the compositor:

```ts
// Inside the pump: one MessageChannel tick drains the queued callbacks,
// then schedules the next tick roughly a frame later.
private onTick(): void {
  const batch = [...this.queue.entries()];
  this.queue.clear();
  const now = performance.now();
  for (const [, callback] of batch) callback(now);
  // Pace MessageChannel ticks to roughly a frame.
  if (this.queue.size > 0) this.timeout = setTimeout(() => this.schedule(), 16);
}
```

The patch replaces the existing `window` own accessor in Chromium and the
`Window.prototype` method where present — both are patched when both descriptors
exist, so a call through the global and a saved method reference behave the
same. There is no `webkitRequestAnimationFrame` alias: creating a prefixed entry
point the browser does not define would be a fingerprint in itself.

## Why `MessageChannel`

Browsers clamp `setTimeout` and `setInterval` aggressively in background tabs —
to roughly one call per second, and under intensive throttling to far less. A
message posted to a `MessagePort` is a task in the event loop rather than a
timer, so the wake-up itself does not wait on the timer clamp. That makes it a
better substrate for a pump than a recursive `setTimeout`.

It is not a bypass. The pump still paces its batches with a 16 ms `setTimeout`,
and that pacing timer is subject to background clamping like any other; if
`MessageChannel` is unavailable the pump falls back to a `setTimeout`-driven
loop. Browsers also suspend rendering and apply their own scheduling policy, and
the details differ per browser and version. The pump avoids depending on
`requestAnimationFrame`, which stops entirely in a background tab; it does not
win back compositing or a guaranteed rate.

## Consequences for page code

| Aspect | Behavior |
| --- | --- |
| Callback argument | A `performance.now()`-style timestamp taken when the batch runs, not a compositor frame timestamp. |
| Cadence | Batches are paced with a 16 ms `setTimeout`, so roughly 60 ticks per second at best. In a background tab that timer can be clamped, so the rate is "as fast as the browser allows", never a guaranteed frame rate. |
| Batching | Every callback queued before a tick runs in the same batch, with one shared timestamp. |
| `cancelAnimationFrame` | Honored — the id returned by the patched `requestAnimationFrame` can be cancelled. |
| Nested scheduling | A callback that schedules another callback keeps the pump alive on the next batch. |
| Throwing callbacks | Re-thrown asynchronously so one failure does not starve the rest of the batch. |
| Background visibility | Callbacks keep firing, which is the point — and is also observable. |

Because the cadence is driven by a timer rather than vsync, a loop that assumes
~16.7 ms steps will drift when the timer is clamped. Code that accumulates deltas
from the timestamp argument behaves better than code that assumes a fixed step.

## Detectability

The pump is the feature most likely to be noticed, for three reasons:

- **Callbacks fire while hidden.** With the visibility and event modules on, the
  page believes it is visible, so a page comparing "am I visible?" with "did
  `requestAnimationFrame` fire?" sees agreement. But a page that separately
  measures frame cadence — for example, by timing the interval between callbacks
  — sees a pattern that does not match a real display refresh.
- **Timing signature.** Callback timing follows the pacing timer, not a display
  period: intervals cluster near the pacing delay instead of aligning to a
  refresh rate, and they keep coming while the tab is hidden.
- **Scheduling cost.** A pump ticking toward 60 times a second consumes CPU in a
  tab the browser believes is idle. Over a long session this is visible as
  battery drain or fan activity even when nothing is drawn.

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
