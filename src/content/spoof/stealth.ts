/**
 * Native-look helpers for MAIN-world patches.
 *
 * The goal is not to defeat a determined fingerprinting service (that is an
 * unwinnable arms race) but to remove the cheap tells: patched functions must
 * stringify like native code and patched accessors must keep the original
 * descriptor shape.
 */

const nativeSources = new WeakMap<Function, string>();
let stealthInstalled = false;

function nativeSource(name: string, kind: 'get' | 'set' | 'method'): string {
  if (kind === 'get') return `function get ${name}() { [native code] }`;
  if (kind === 'set') return `function set ${name}(value) { [native code] }`;
  return `function ${name}() { [native code] }`;
}

/**
 * Record a native-looking source string and align `fn.name` (plus `fn.length`
 * when the caller supplies it). Returns the same function for chaining.
 */
export function markNative<T extends Function>(
  fn: T,
  name: string,
  kind: 'get' | 'set' | 'method' = 'method',
  length?: number,
): T {
  nativeSources.set(fn, nativeSource(name, kind));
  try {
    Object.defineProperty(fn, 'name', {
      value: kind === 'method' ? name : `${kind} ${name}`,
      configurable: true,
    });
  } catch {
    // Some exotic callables reject name redefinition; the source string is
    // still covered, so this is non-fatal.
  }
  if (length !== undefined) {
    try {
      Object.defineProperty(fn, 'length', { value: length, configurable: true });
    } catch {
      // Ignore, as above.
    }
  }
  return fn;
}

/** Install the toString patch. Idempotent; call once before any spoof module. */
export function installStealth(): void {
  if (stealthInstalled) return;
  stealthInstalled = true;

  const originalToString = Function.prototype.toString;
  const patched = function toString(this: Function): string {
    const recorded = nativeSources.get(this);
    if (recorded !== undefined) return recorded;
    return originalToString.call(this);
  };

  nativeSources.set(patched, 'function toString() { [native code] }');
  Object.defineProperty(patched, 'name', { value: 'toString', configurable: true });
  Object.defineProperty(patched, 'length', { value: 0, configurable: true });
  Object.defineProperty(Function.prototype, 'toString', {
    value: patched,
    writable: true,
    configurable: true,
    enumerable: false,
  });
}

interface AccessorShape {
  configurable: boolean;
  enumerable: boolean;
  set?: (value: unknown) => void;
}

/**
 * Accessor getters created from object-literal getters have dynamic `this`,
 * zero arity and no own `prototype`. A plain function expression would expose
 * `fn.prototype`, which native accessors do not have.
 */
function createGetterShim(
  prop: string,
  getter: () => unknown,
): ((this: unknown) => unknown) | undefined {
  const holder: Record<string, unknown> = {
    get [prop]() {
      return getter.call(this);
    },
  };
  return Object.getOwnPropertyDescriptor(holder, prop)?.get as
    | ((this: unknown) => unknown)
    | undefined;
}

function createSetterShim(
  prop: string,
  setter: (value: unknown) => void,
): ((this: unknown, value: unknown) => void) | undefined {
  const holder: Record<string, unknown> = {
    set [prop](value: unknown) {
      setter.call(this, value);
    },
  };
  return Object.getOwnPropertyDescriptor(holder, prop)?.set as
    | ((this: unknown, value: unknown) => void)
    | undefined;
}

/** Methods keep dynamic `this` but, unlike function expressions, no `.prototype`. */
function createMethodShim(
  prop: string,
  fn: (...args: never[]) => unknown,
): ((...args: never[]) => unknown) | undefined {
  const holder: Record<string, unknown> = {
    [prop](this: unknown, ...args: unknown[]) {
      return (fn as Function).apply(this, args);
    },
  };
  return holder[prop] as ((...args: never[]) => unknown) | undefined;
}

function accessorShape(target: object, prop: string): AccessorShape {
  const descriptor = Object.getOwnPropertyDescriptor(target, prop);
  const shape: AccessorShape = {
    configurable: descriptor?.configurable ?? true,
    enumerable: descriptor?.enumerable ?? false,
  };
  if (descriptor?.set !== undefined) {
    shape.set = descriptor.set as (value: unknown) => void;
  }
  return shape;
}

/**
 * Define a native-marked getter while preserving the original descriptor's
 * configurability, enumerability and setter (when one exists).
 */
export function defineGetter(target: object, prop: string, getter: () => unknown): void {
  const shape = accessorShape(target, prop);
  const shim = createGetterShim(prop, getter);
  if (shim === undefined) return;
  const marked = markNative(shim, prop, 'get', 0);
  const descriptor: PropertyDescriptor = {
    get: marked,
    configurable: shape.configurable,
    enumerable: shape.enumerable,
  };
  if (shape.set !== undefined) descriptor.set = shape.set;
  Object.defineProperty(target, prop, descriptor);
}

/** Define a getter and setter pair, preserving the original descriptor shape. */
export function defineAccessor(
  target: object,
  prop: string,
  getter: () => unknown,
  setter: (value: unknown) => void,
): void {
  const shape = accessorShape(target, prop);
  const getterShim = createGetterShim(prop, getter);
  const setterShim = createSetterShim(prop, setter);
  if (getterShim === undefined || setterShim === undefined) return;
  const markedGetter = markNative(getterShim, prop, 'get', 0);
  const markedSetter = markNative(setterShim, prop, 'set', 1);
  Object.defineProperty(target, prop, {
    get: markedGetter,
    set: markedSetter,
    configurable: shape.configurable,
    enumerable: shape.enumerable,
  });
}

/**
 * Replace a data method while keeping the original function's enumerability,
 * writability, configurability, name and arity.
 */
export function defineMethod(
  target: object,
  prop: string,
  fn: (...args: never[]) => unknown,
): void {
  const descriptor = Object.getOwnPropertyDescriptor(target, prop);
  const originalLength =
    typeof descriptor?.value === 'function'
      ? (descriptor.value as Function).length
      : undefined;
  const shim = createMethodShim(prop, fn);
  if (shim === undefined) return;
  const marked = markNative(shim, prop, 'method', originalLength);
  Object.defineProperty(target, prop, {
    value: marked,
    writable: descriptor?.writable ?? true,
    configurable: descriptor?.configurable ?? true,
    enumerable: descriptor?.enumerable ?? false,
  });
}
