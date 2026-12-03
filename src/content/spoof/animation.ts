import type { SpoofContext } from '../context';

type FrameCallback = (time: number) => void;

/**
 * Best-effort animation pump for hidden tabs.
 *
 * A hidden tab's timers and message tasks may still be throttled by the
 * browser; no extension can guarantee 60 fps there. A MessageChannel is less
 * aggressively throttled than setTimeout in Chromium, and the setTimeout
 * fallback keeps the loop alive when MessageChannel is unavailable.
 */
class FramePump {
  private readonly queue = new Map<number, FrameCallback>();
  private nextId = 1;
  private scheduled = false;
  private readonly channel: MessageChannel | null = null;
  private timeout: ReturnType<typeof setTimeout> | null = null;

  constructor() {
    if (typeof MessageChannel === 'function') {
      try {
        const channel = new MessageChannel();
        this.channel = channel;
        channel.port1.onmessage = () => this.onTick();
      } catch {
        this.channel = null;
      }
    }
  }

  request(callback: FrameCallback): number {
    const id = this.nextId++;
    this.queue.set(id, callback);
    this.schedule();
    return id;
  }

  cancel(id: number): void {
    this.queue.delete(id);
    if (this.queue.size === 0) this.clearScheduled();
  }

  private schedule(): void {
    if (this.scheduled || this.queue.size === 0) return;
    this.scheduled = true;
    if (this.channel !== null) {
      this.channel.port2.postMessage(0);
      return;
    }
    this.timeout = setTimeout(() => this.onTick(), 16);
  }

  private clearScheduled(): void {
    if (this.timeout !== null) {
      clearTimeout(this.timeout);
      this.timeout = null;
    }
    this.scheduled = false;
  }

  private onTick(): void {
    this.scheduled = false;
    if (this.queue.size === 0) return;

    const batch = [...this.queue.entries()];
    this.queue.clear();
    const now = performance.now();
    for (const [, callback] of batch) {
      try {
        callback(now);
      } catch (error) {
        // Match rAF semantics: one throwing callback must not starve the rest.
        setTimeout(() => {
          throw error;
        }, 0);
      }
    }

    // Pace MessageChannel ticks to roughly a frame. Background throttling can
    // stretch this out; there is no way around that from a content script.
    if (this.queue.size > 0) {
      this.timeout = setTimeout(() => this.schedule(), 16);
    }
  }
}

function originalRequestAnimationFrame(
  ctx: SpoofContext,
): ((this: Window, callback: FrameRequestCallback) => number) | undefined {
  const method =
    ctx.originalMethod(window, 'requestAnimationFrame') ??
    ctx.originalMethod(Window.prototype, 'requestAnimationFrame');
  return method as
    | ((this: Window, callback: FrameRequestCallback) => number)
    | undefined;
}

function originalCancelAnimationFrame(
  ctx: SpoofContext,
): ((this: Window, id: number) => void) | undefined {
  const method =
    ctx.originalMethod(window, 'cancelAnimationFrame') ??
    ctx.originalMethod(Window.prototype, 'cancelAnimationFrame');
  return method as ((this: Window, id: number) => void) | undefined;
}

export function installAnimation(ctx: SpoofContext): void {
  const originalRequest = originalRequestAnimationFrame(ctx);
  const originalCancel = originalCancelAnimationFrame(ctx);
  const pump = new FramePump();

  const isActive = (): boolean => ctx.config.active && ctx.config.features.animation;

  const request = function (
    this: Window,
    callback: FrameRequestCallback,
  ): number {
    if (typeof callback !== 'function') {
      throw new TypeError('requestAnimationFrame requires a function callback');
    }
    if (!isActive() || originalRequest === undefined) {
      if (originalRequest === undefined) return 0;
      return originalRequest.call(this, callback);
    }
    return pump.request(callback);
  };

  const cancel = function (this: Window, id: number): void {
    if (!isActive() || originalCancel === undefined) {
      originalCancel?.call(this, id);
      return;
    }
    pump.cancel(id);
  };

  for (const prop of ['requestAnimationFrame', 'cancelAnimationFrame'] as const) {
    const target = prop === 'requestAnimationFrame' ? request : cancel;
    if (ctx.originalDescriptor(window, prop) !== null) {
      ctx.defineMethod(window, prop, target);
    }
    if (ctx.originalDescriptor(Window.prototype, prop) !== null) {
      ctx.defineMethod(Window.prototype, prop, target);
    }
  }
}
