import type { SpoofContext } from '../context';
import { patchEventAttribute } from './attributes';

function isFocusSuppressed(ctx: SpoofContext): boolean {
  return (
    ctx.config.active && (ctx.config.features.focus || ctx.config.features.events)
  );
}

export function installFocus(ctx: SpoofContext): void {
  const original = ctx.originalMethod(Document.prototype, 'hasFocus');

  if (ctx.originalDescriptor(Document.prototype, 'hasFocus') !== null) {
    ctx.defineMethod(Document.prototype, 'hasFocus', function (this: Document): boolean {
      if (!ctx.config.active || !ctx.config.features.focus) {
        return original === undefined ? true : (original.call(this) as boolean);
      }
      return true;
    });
  }

  // Blur/focus events are filtered in events.ts; handler attributes need
  // separate treatment because the browser invokes them directly.
  for (const prop of ['onblur', 'onfocus'] as const) {
    patchEventAttribute(
      ctx,
      [Window.prototype, window],
      prop,
      () => isFocusSuppressed(ctx),
      window,
    );
  }
}
