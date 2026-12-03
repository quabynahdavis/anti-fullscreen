import { DEFAULT_RUNTIME_CONFIG } from '../shared/defaults';
import { createReadyMessage, parseBridgeMessage } from '../shared/messages';
import type { RuntimeConfig } from '../shared/types';
import { defineAccessor, defineGetter, defineMethod, markNative } from './spoof/stealth';

export type OriginalGetter = (this: unknown) => unknown;
export type OriginalMethod = (this: unknown, ...args: unknown[]) => unknown;

export interface SpoofContext {
  /** Mutable live config; getters consult it on every access. */
  readonly config: RuntimeConfig;
  readonly originals: WeakMap<object, Map<string, PropertyDescriptor | null>>;
  readonly markNative: typeof markNative;
  requestedFullscreenElement: Element | null;
  defineGetter(target: object, prop: string, getter: () => unknown): void;
  defineAccessor(
    target: object,
    prop: string,
    getter: () => unknown,
    setter: (value: unknown) => void,
  ): void;
  defineMethod(target: object, prop: string, fn: (...args: never[]) => unknown): void;
  originalDescriptor(target: object, prop: string): PropertyDescriptor | null;
  originalGetter(target: object, prop: string): OriginalGetter | undefined;
  originalMethod(target: object, prop: string): OriginalMethod | undefined;
  /** Runs immediately and whenever a config message arrives. Returns unsubscribe. */
  onConfigChange(listener: (config: RuntimeConfig) => void): () => void;
}

const DOCUMENT_PROPS = [
  'fullscreenElement',
  'fullscreenEnabled',
  'webkitFullscreenElement',
  'webkitFullscreenEnabled',
  'mozFullScreenElement',
  'mozFullScreenEnabled',
  'msFullscreenElement',
  'msFullscreenEnabled',
  'fullscreen',
  'hidden',
  'visibilityState',
  'webkitHidden',
  'webkitVisibilityState',
  'mozHidden',
  'mozVisibilityState',
  'onvisibilitychange',
  'exitFullscreen',
  'webkitExitFullscreen',
  'mozCancelFullScreen',
  'msExitFullscreen',
  'hasFocus',
] as const;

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

const ELEMENT_METHODS = [
  'requestFullscreen',
  'webkitRequestFullscreen',
  'mozRequestFullScreen',
  'msRequestFullscreen',
] as const;

const WINDOW_PROPS = [
  'outerWidth',
  'outerHeight',
  'screenX',
  'screenY',
  'screenLeft',
  'screenTop',
  'onblur',
  'onfocus',
  'requestAnimationFrame',
  'cancelAnimationFrame',
] as const;

function capture(
  originals: SpoofContext['originals'],
  target: object,
  props: readonly string[],
): void {
  const descriptors = new Map<string, PropertyDescriptor | null>();
  for (const prop of props) {
    descriptors.set(prop, Object.getOwnPropertyDescriptor(target, prop) ?? null);
  }
  originals.set(target, descriptors);
}

/**
 * Snapshot every descriptor we might patch before installing anything. This
 * avoids accidentally capturing our own patched getter as the "original".
 */
function captureOriginals(): SpoofContext['originals'] {
  const originals: SpoofContext['originals'] = new WeakMap();
  capture(originals, Document.prototype, DOCUMENT_PROPS);
  capture(originals, Screen.prototype, SCREEN_PROPS);
  capture(originals, Element.prototype, ELEMENT_METHODS);
  capture(originals, EventTarget.prototype, ['addEventListener', 'removeEventListener']);
  capture(originals, Window.prototype, WINDOW_PROPS);
  // Chromium exposes many window attributes as own accessors on the Window
  // object rather than on Window.prototype. Patching only the prototype there
  // would have no effect, so snapshot the own descriptors too.
  capture(originals, window, WINDOW_PROPS);
  return originals;
}

function applyRuntimeConfig(target: RuntimeConfig, incoming: RuntimeConfig): void {
  target.active = incoming.active;
  Object.assign(target.features, incoming.features);
  target.screen.profile = incoming.screen.profile;
  if (incoming.screen.custom !== undefined) {
    target.screen.custom = { ...incoming.screen.custom };
  } else {
    delete target.screen.custom;
  }
}

export function createSpoofContext(): SpoofContext {
  const config: RuntimeConfig = {
    active: DEFAULT_RUNTIME_CONFIG.active,
    features: { ...DEFAULT_RUNTIME_CONFIG.features },
    screen: { ...DEFAULT_RUNTIME_CONFIG.screen },
  };
  const originals = captureOriginals();
  const configListeners = new Set<(config: RuntimeConfig) => void>();

  const originalDescriptor = (target: object, prop: string): PropertyDescriptor | null => {
    const descriptors = originals.get(target);
    if (descriptors === undefined) return null;
    return descriptors.get(prop) ?? null;
  };

  const context: SpoofContext = {
    config,
    originals,
    markNative,
    requestedFullscreenElement: null,
    defineGetter,
    defineAccessor,
    defineMethod,
    originalDescriptor,
    originalGetter(target, prop) {
      const getter = originalDescriptor(target, prop)?.get;
      return typeof getter === 'function' ? (getter as OriginalGetter) : undefined;
    },
    originalMethod(target, prop) {
      const value = originalDescriptor(target, prop)?.value;
      return typeof value === 'function' ? (value as OriginalMethod) : undefined;
    },
    onConfigChange(listener) {
      configListeners.add(listener);
      listener(config);
      return () => configListeners.delete(listener);
    },
  };

  window.addEventListener('message', (event: MessageEvent) => {
    if (event.source !== window || event.origin !== location.origin) return;
    const message = parseBridgeMessage(event.data);
    if (message === null || message.type !== 'config') return;
    applyRuntimeConfig(context.config, message.config);
    for (const listener of configListeners) listener(context.config);
  });

  return context;
}

/** Announce MAIN-world readiness and listen for the isolated world's config. */
export function announceReady(): void {
  window.postMessage(createReadyMessage(), '*');
}
