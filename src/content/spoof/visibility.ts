import type { SpoofContext } from '../context';

const HIDDEN_PROPS = ['hidden', 'webkitHidden', 'mozHidden'] as const;
const STATE_PROPS = ['visibilityState', 'webkitVisibilityState', 'mozVisibilityState'] as const;

function isActive(ctx: SpoofContext): boolean {
  return ctx.config.active && ctx.config.features.visibility;
}

export function installVisibility(ctx: SpoofContext): void {
  for (const prop of HIDDEN_PROPS) {
    const original = ctx.originalGetter(Document.prototype, prop);
    if (ctx.originalDescriptor(Document.prototype, prop) === null) continue;

    ctx.defineGetter(Document.prototype, prop, function (this: Document): unknown {
      if (!isActive(ctx)) {
        return original === undefined ? false : original.call(this);
      }
      return false;
    });
  }

  for (const prop of STATE_PROPS) {
    const original = ctx.originalGetter(Document.prototype, prop);
    if (ctx.originalDescriptor(Document.prototype, prop) === null) continue;

    ctx.defineGetter(Document.prototype, prop, function (this: Document): unknown {
      if (!isActive(ctx)) {
        return original === undefined ? 'visible' : original.call(this);
      }
      return 'visible';
    });
  }
}
