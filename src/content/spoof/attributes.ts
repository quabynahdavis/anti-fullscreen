import type { SpoofContext } from '../context';

type EventHandlerFunction = (this: unknown, event: Event) => unknown;

interface AttributeState {
  stored: EventHandlerFunction | null;
}

function asHandler(value: unknown): EventHandlerFunction | null {
  return typeof value === 'function' ? (value as EventHandlerFunction) : null;
}

/**
 * Patch an event-handler IDL attribute (e.g. `window.onblur`) on one target.
 * While `shouldSuppress()` is true the assigned handler is stored but never
 * forwarded to the browser, so it cannot fire. When suppression ends the
 * handler is re-installed on the original setter.
 */
function patchAttributeTarget(
  ctx: SpoofContext,
  target: object,
  prop: string,
  state: AttributeState,
  shouldSuppress: () => boolean,
  receiver: object,
): boolean {
  const descriptor = ctx.originalDescriptor(target, prop);
  if (descriptor?.get === undefined && descriptor?.set === undefined) return false;

  const originalGet = descriptor?.get as ((this: unknown) => unknown) | undefined;
  const originalSet = descriptor?.set as
    | ((this: unknown, value: unknown) => void)
    | undefined;

  ctx.defineAccessor(
    target,
    prop,
    function (this: unknown): unknown {
      if (shouldSuppress() && state.stored !== null) return state.stored;
      return originalGet === undefined ? null : originalGet.call(this);
    },
    function (this: unknown, value: unknown): void {
      if (shouldSuppress()) {
        state.stored = asHandler(value);
        originalSet?.call(this, null);
        return;
      }
      state.stored = null;
      originalSet?.call(this, value);
    },
  );

  ctx.onConfigChange(() => {
    if (shouldSuppress()) {
      const live = originalGet?.call(receiver);
      if (state.stored === null) state.stored = asHandler(live);
      if (live !== null && live !== undefined) originalSet?.call(receiver, null);
      return;
    }
    if (state.stored !== null) {
      originalSet?.call(receiver, state.stored);
      state.stored = null;
    }
  });

  return true;
}

/**
 * Patch an event-handler attribute across every target that owns it. Chromium
 * exposes window attributes as own accessors; Firefox uses Window.prototype.
 */
export function patchEventAttribute(
  ctx: SpoofContext,
  targets: readonly object[],
  prop: string,
  shouldSuppress: () => boolean,
  receiver: object,
): void {
  const state: AttributeState = { stored: null };
  for (const target of targets) {
    patchAttributeTarget(ctx, target, prop, state, shouldSuppress, receiver);
  }
}
