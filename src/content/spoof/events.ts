import type { SpoofContext } from '../context';
import { patchEventAttribute } from './attributes';

const VISIBILITY_EVENTS = new Set([
  'visibilitychange',
  'webkitvisibilitychange',
  'mozvisibilitychange',
]);

type Listener = EventListenerOrEventListenerObject;

interface DroppedListener {
  type: string;
  listener: Listener;
  capture: boolean;
}

type AddListener = (
  this: EventTarget,
  type: string,
  listener: Listener | null,
  options?: boolean | AddEventListenerOptions,
) => void;

type RemoveListener = (
  this: EventTarget,
  type: string,
  listener: Listener | null,
  options?: boolean | EventListenerOptions,
) => void;

function captureOf(options: boolean | AddEventListenerOptions | EventListenerOptions | undefined): boolean {
  return typeof options === 'boolean' ? options : options?.capture === true;
}

// Visibility owns the document properties; Event suppression owns the events.
// Do not OR these flags together: the Visibility checkbox must not start
// swallowing visibilitychange listeners on its own.
function isVisibilitySuppressed(ctx: SpoofContext): boolean {
  return ctx.config.active && ctx.config.features.events;
}

// Focus and Event suppression both hide window blur/focus delivery: Focus
// alone keeps hasFocus()/handler attributes coherent, while Event suppression
// alone drops listeners. Either flag is sufficient here.
function isFocusSuppressed(ctx: SpoofContext): boolean {
  return ctx.config.active && (ctx.config.features.focus || ctx.config.features.events);
}

function shouldDrop(ctx: SpoofContext, target: EventTarget, type: string): boolean {
  if (!ctx.config.active) return false;
  if (VISIBILITY_EVENTS.has(type)) return isVisibilitySuppressed(ctx);
  if ((type === 'blur' || type === 'focus') && target === window) return isFocusSuppressed(ctx);
  return false;
}

export function installEvents(ctx: SpoofContext): void {
  const originalAdd = ctx.originalMethod(EventTarget.prototype, 'addEventListener') as
    | AddListener
    | undefined;
  const originalRemove = ctx.originalMethod(EventTarget.prototype, 'removeEventListener') as
    | RemoveListener
    | undefined;

  if (originalAdd !== undefined) {
    // Listeners that were dropped must still be removable by the page.
    const dropped = new WeakMap<EventTarget, DroppedListener[]>();

    const add = function (
      this: EventTarget,
      type: string,
      listener: Listener | null,
      options?: boolean | AddEventListenerOptions,
    ): void {
      if (listener !== null && shouldDrop(ctx, this, type)) {
        const entries = dropped.get(this) ?? [];
        entries.push({ type, listener, capture: captureOf(options) });
        dropped.set(this, entries);
        return;
      }
      originalAdd.call(this, type, listener, options);
    };

    const remove = function (
      this: EventTarget,
      type: string,
      listener: Listener | null,
      options?: boolean | EventListenerOptions,
    ): void {
      if (listener !== null) {
        const entries = dropped.get(this);
        if (entries !== undefined) {
          const capture = captureOf(options);
          const index = entries.findIndex(
            (entry) =>
              entry.type === type && entry.listener === listener && entry.capture === capture,
          );
          if (index !== -1) {
            entries.splice(index, 1);
            if (entries.length === 0) dropped.delete(this);
            return;
          }
        }
      }
      originalRemove?.call(this, type, listener, options);
    };

    ctx.defineMethod(EventTarget.prototype, 'addEventListener', add);
    if (originalRemove !== undefined) {
      ctx.defineMethod(EventTarget.prototype, 'removeEventListener', remove);
    }
  }

  patchEventAttribute(
    ctx,
    [Document.prototype],
    'onvisibilitychange',
    () => isVisibilitySuppressed(ctx),
    document,
  );
}
