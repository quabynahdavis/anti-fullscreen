/**
 * The site-level decision. Sites are allowed by default; the popup records
 * explicit rules so a user can block spoofing on a single origin.
 */
export type SiteRule = 'allow' | 'block';

export type ScreenProfile = 'current' | '1080p' | '1440p' | '4k' | 'custom';

export interface CustomScreen {
  width: number;
  height: number;
}

export interface FeatureFlags {
  fullscreen: boolean;
  visibility: boolean;
  focus: boolean;
  screen: boolean;
  animation: boolean;
  events: boolean;
}

export type FeatureKey = keyof FeatureFlags;

export interface ScreenConfig {
  profile: ScreenProfile;
  custom?: CustomScreen;
}

export interface Settings {
  /** Global master switch. */
  enabled: boolean;
  features: FeatureFlags;
  /** Keyed by `location.origin`, e.g. `https://example.com`. */
  sites: Record<string, SiteRule>;
  screenProfile: ScreenProfile;
  customScreen?: CustomScreen;
}

/** The small, serialisable shape handed from the isolated world to MAIN. */
export interface RuntimeConfig {
  active: boolean;
  features: FeatureFlags;
  screen: ScreenConfig;
}
