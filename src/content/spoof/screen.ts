import type { SpoofContext } from '../context';
import type { ScreenProfile } from '../../shared/types';

interface ScreenSize {
  width: number;
  height: number;
}

const FIXED_PROFILES: Record<'1080p' | '1440p' | '4k', ScreenSize> = {
  '1080p': { width: 1920, height: 1080 },
  '1440p': { width: 2560, height: 1440 },
  '4k': { width: 3840, height: 2160 },
};

const SCREEN_PROPS = [
  'width',
  'height',
  'availWidth',
  'availHeight',
  'availLeft',
  'availTop',
  'colorDepth',
  'pixelDepth',
] as const;

const WINDOW_NUMERIC_PROPS = [
  'outerWidth',
  'outerHeight',
  'screenX',
  'screenY',
  'screenLeft',
  'screenTop',
] as const;

function isActive(ctx: SpoofContext): boolean {
  return ctx.config.active && ctx.config.features.screen;
}

function realScreenSize(ctx: SpoofContext): ScreenSize {
  const widthGetter = ctx.originalGetter(Screen.prototype, 'width');
  const heightGetter = ctx.originalGetter(Screen.prototype, 'height');
  const width = widthGetter === undefined ? 1920 : Number(widthGetter.call(screen));
  const height = heightGetter === undefined ? 1080 : Number(heightGetter.call(screen));
  return { width, height };
}

/**
 * Resolve the visible screen size for the selected profile. `null` means
 * "real screen", which lets the getters delegate to the engine.
 */
function profileSize(ctx: SpoofContext): ScreenSize | null {
  if (!isActive(ctx)) return null;
  const profile: ScreenProfile = ctx.config.screen.profile;

  if (profile === 'current') return null;
  if (profile === 'custom') {
    const custom = ctx.config.screen.custom;
    if (custom === undefined) return null;
    return { width: custom.width, height: custom.height };
  }
  return FIXED_PROFILES[profile];
}

export function installScreen(ctx: SpoofContext): void {
  const applyProfile = (prop: (typeof SCREEN_PROPS)[number], size: ScreenSize): unknown => {
    switch (prop) {
      case 'width':
      case 'availWidth':
        return size.width;
      case 'height':
      case 'availHeight':
        return size.height;
      case 'availLeft':
      case 'availTop':
        return 0;
      case 'colorDepth':
      case 'pixelDepth':
        return 24;
    }
  };

  for (const prop of SCREEN_PROPS) {
    const original = ctx.originalGetter(Screen.prototype, prop);
    if (ctx.originalDescriptor(Screen.prototype, prop) === null) continue;

    ctx.defineGetter(Screen.prototype, prop, function (this: Screen): unknown {
      const size = profileSize(ctx);
      if (size === null) {
        return original === undefined ? 0 : original.call(this);
      }
      return applyProfile(prop, size);
    });
  }

  const defineWindowGetter = (
    prop: (typeof WINDOW_NUMERIC_PROPS)[number],
    getter: () => unknown,
  ): void => {
    for (const target of [Window.prototype, window]) {
      if (ctx.originalDescriptor(target, prop) === null) continue;
      ctx.defineGetter(target, prop, getter);
    }
  };

  for (const prop of ['outerWidth', 'outerHeight'] as const) {
    const original = ctx.originalGetter(window, prop) ?? ctx.originalGetter(Window.prototype, prop);
    defineWindowGetter(prop, function (this: Window): unknown {
      if (!isActive(ctx)) {
        return original === undefined ? 0 : original.call(this);
      }
      const size = profileSize(ctx) ?? realScreenSize(ctx);
      return prop === 'outerWidth' ? size.width : size.height;
    });
  }

  for (const prop of ['screenX', 'screenY', 'screenLeft', 'screenTop'] as const) {
    const original = ctx.originalGetter(window, prop) ?? ctx.originalGetter(Window.prototype, prop);
    defineWindowGetter(prop, function (this: Window): unknown {
      if (!isActive(ctx)) {
        return original === undefined ? 0 : original.call(this);
      }
      return 0;
    });
  }
}
