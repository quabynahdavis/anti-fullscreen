import type { FeatureFlags, RuntimeConfig, ScreenProfile, Settings, SiteRule } from './types';

export const DEFAULT_FEATURES: FeatureFlags = {
  fullscreen: true,
  visibility: true,
  focus: true,
  screen: true,
  animation: false,
  events: true,
};

export const DEFAULT_SETTINGS: Settings = {
  enabled: true,
  features: { ...DEFAULT_FEATURES },
  sites: {},
  screenProfile: 'current',
};

export const DEFAULT_RUNTIME_CONFIG: RuntimeConfig = {
  active: true,
  features: { ...DEFAULT_FEATURES },
  screen: { profile: 'current' },
};

const SCREEN_PROFILES: readonly ScreenProfile[] = ['current', '1080p', '1440p', '4k', 'custom'];
const FEATURE_KEYS: readonly (keyof FeatureFlags)[] = [
  'fullscreen',
  'visibility',
  'focus',
  'screen',
  'animation',
  'events',
];

const MIN_SCREEN_EDGE = 320;
const MAX_SCREEN_EDGE = 16384;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isScreenProfile(value: unknown): value is ScreenProfile {
  return typeof value === 'string' && (SCREEN_PROFILES as readonly string[]).includes(value);
}

function clampEdge(value: unknown): number | undefined {
  if (typeof value !== 'number' || !Number.isFinite(value)) return undefined;
  const rounded = Math.round(value);
  if (rounded < MIN_SCREEN_EDGE || rounded > MAX_SCREEN_EDGE) return undefined;
  return rounded;
}

function normalizeCustomScreen(value: unknown): Settings['customScreen'] {
  if (!isRecord(value)) return undefined;
  const width = clampEdge(value.width);
  const height = clampEdge(value.height);
  if (width === undefined || height === undefined) return undefined;
  return { width, height };
}

function normalizeSiteKey(key: string): string | null {
  try {
    const url = new URL(key);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
    return url.origin;
  } catch {
    return null;
  }
}

function normalizeSites(value: unknown): Record<string, SiteRule> {
  if (!isRecord(value)) return {};
  const sites: Record<string, SiteRule> = {};
  for (const [rawKey, rule] of Object.entries(value)) {
    if (rule !== 'allow' && rule !== 'block') continue;
    const key = normalizeSiteKey(rawKey);
    if (key === null) continue;
    sites[key] = rule;
  }
  return sites;
}

function normalizeFeatures(value: unknown): FeatureFlags {
  const source = isRecord(value) ? value : {};
  const features = { ...DEFAULT_FEATURES };
  for (const key of FEATURE_KEYS) {
    const candidate = source[key];
    if (typeof candidate === 'boolean') features[key] = candidate;
  }
  return features;
}

/**
 * Accepts anything (storage can be stale or hand-edited) and returns a fully
 * populated Settings object. Unknown keys are dropped, numbers are rounded and
 * clamped, and invalid screen profiles fall back to `current`.
 */
export function normalizeSettings(value: unknown): Settings {
  const source = isRecord(value) ? value : {};
  const screenProfile = isScreenProfile(source.screenProfile) ? source.screenProfile : 'current';
  const customScreen = normalizeCustomScreen(source.customScreen);

  const settings: Settings = {
    enabled: typeof source.enabled === 'boolean' ? source.enabled : DEFAULT_SETTINGS.enabled,
    features: normalizeFeatures(source.features),
    sites: normalizeSites(source.sites),
    screenProfile,
  };
  if (customScreen !== undefined) settings.customScreen = customScreen;
  return settings;
}

/** A site is active when the master switch is on and the origin is not blocked. */
export function isActiveFor(settings: Settings, origin: string): boolean {
  if (!settings.enabled) return false;
  return settings.sites[origin] !== 'block';
}

export function runtimeConfigFor(settings: Settings, origin: string): RuntimeConfig {
  const screen: RuntimeConfig['screen'] = { profile: settings.screenProfile };
  if (settings.customScreen !== undefined) screen.custom = { ...settings.customScreen };
  return {
    active: isActiveFor(settings, origin),
    features: { ...settings.features },
    screen,
  };
}

/**
 * Same validation as normalizeSettings, but for the MAIN-world handshake.
 * A malicious page can post a config message; the worst it can do is toggle
 * spoofing for itself, so invalid fields simply fall back to defaults.
 */
export function normalizeRuntimeConfig(value: unknown): RuntimeConfig {
  const source = isRecord(value) ? value : {};
  const screenSource = isRecord(source.screen) ? source.screen : {};
  const profile = isScreenProfile(screenSource.profile) ? screenSource.profile : 'current';
  const custom = normalizeCustomScreen(screenSource.custom);
  const screen: RuntimeConfig['screen'] = { profile };
  if (custom !== undefined) screen.custom = custom;
  return {
    active: typeof source.active === 'boolean' ? source.active : DEFAULT_RUNTIME_CONFIG.active,
    features: normalizeFeatures(source.features),
    screen,
  };
}
