import type { SpoofContext } from '../context';

const ELEMENT_PROPS = [
  'fullscreenElement',
  'webkitFullscreenElement',
  'mozFullScreenElement',
  'msFullscreenElement',
] as const;

const ENABLED_PROPS = [
  'fullscreenEnabled',
  'webkitFullscreenEnabled',
  'mozFullScreenEnabled',
  'msFullscreenEnabled',
] as const;

const LEGACY_PROPS = ['fullscreen'] as const;

const REQUEST_METHODS = [
  'requestFullscreen',
  'webkitRequestFullscreen',
  'mozRequestFullScreen',
  'msRequestFullscreen',
] as const;

const EXIT_METHODS = [
  'exitFullscreen',
  'webkitExitFullscreen',
  'mozCancelFullScreen',
  'msExitFullscreen',
] as const;

const FULLSCREEN_EVENTS = [
  'fullscreenchange',
  'webkitfullscreenchange',
  'mozfullscreenchange',
  'MSFullscreenChange',
] as const;

/**
 * Three-way fullscreen state, tracked per page:
 * - default  -> report documentElement ("always fullscreen" illusion)
 * - requested -> report the tracked element
 * - exited   -> report null so site exit handlers clear their UI
 */
let fullscreenExited = false;

function isActive(ctx: SpoofContext): boolean {
  return ctx.config.active && ctx.config.features.fullscreen;
}

function emitFullscreenEvents(): void {
  for (const type of FULLSCREEN_EVENTS) {
    document.dispatchEvent(new Event(type));
  }
}

/**
 * Only patch properties the engine actually defines. Creating `moz*` aliases
 * inside Chrome (or `ms*` anywhere) would be a fingerprint in itself.
 */
function defineExistingGetter(
  ctx: SpoofContext,
  target: object,
  prop: string,
  getter: (this: never) => unknown,
): void {
  if (ctx.originalDescriptor(target, prop) === null) return;
  ctx.defineGetter(target, prop, getter as () => unknown);
}

function installElementGetters(ctx: SpoofContext): void {
  for (const prop of ELEMENT_PROPS) {
    const original = ctx.originalGetter(Document.prototype, prop);
    defineExistingGetter(ctx, Document.prototype, prop, function (this: Document): unknown {
      if (!isActive(ctx)) {
        return original === undefined ? null : original.call(this);
      }
      const requested = ctx.requestedFullscreenElement;
      if (requested !== null && requested.isConnected) return requested;
      if (fullscreenExited) return null;
      return this.documentElement;
    });
  }

  for (const prop of ENABLED_PROPS) {
    const original = ctx.originalGetter(Document.prototype, prop);
    defineExistingGetter(ctx, Document.prototype, prop, function (this: Document): unknown {
      if (!isActive(ctx)) {
        return original === undefined ? false : original.call(this);
      }
      return true;
    });
  }

  for (const prop of LEGACY_PROPS) {
    const original = ctx.originalGetter(Document.prototype, prop);
    defineExistingGetter(ctx, Document.prototype, prop, function (this: Document): unknown {
      if (!isActive(ctx)) {
        return original === undefined ? false : original.call(this);
      }
      const element = this.fullscreenElement;
      return element !== null && element !== undefined;
    });
  }
}

function installRequestMethods(ctx: SpoofContext): void {
  for (const prop of REQUEST_METHODS) {
    const original = ctx.originalMethod(Element.prototype, prop);
    if (original === undefined) continue;

    ctx.defineMethod(Element.prototype, prop, function (
      this: Element,
      options?: FullscreenOptions,
    ): Promise<void> {
      if (!isActive(ctx)) {
        return original.call(this, options) as Promise<void>;
      }
      ctx.requestedFullscreenElement = this;
      fullscreenExited = false;
      emitFullscreenEvents();
      return Promise.resolve();
    });
  }
}

function installExitMethods(ctx: SpoofContext): void {
  for (const prop of EXIT_METHODS) {
    const original = ctx.originalMethod(Document.prototype, prop);
    if (original === undefined) continue;

    ctx.defineMethod(Document.prototype, prop, function (this: Document): Promise<void> {
      if (!isActive(ctx)) {
        return original.call(this) as Promise<void>;
      }
      ctx.requestedFullscreenElement = null;
      fullscreenExited = true;
      emitFullscreenEvents();
      return Promise.resolve();
    });
  }
}

export function installFullscreen(ctx: SpoofContext): void {
  installElementGetters(ctx);
  installRequestMethods(ctx);
  installExitMethods(ctx);
}
