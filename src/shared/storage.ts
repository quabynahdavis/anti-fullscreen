import browser from './browser';
import { normalizeSettings } from './defaults';
import type { Settings } from './types';

export const SETTINGS_KEY = 'settings';

export async function getSettings(): Promise<Settings> {
  const stored = await browser.storage.local.get(SETTINGS_KEY);
  return normalizeSettings(stored[SETTINGS_KEY]);
}

export async function saveSettings(settings: Settings): Promise<Settings> {
  const normalized = normalizeSettings(settings);
  await browser.storage.local.set({ [SETTINGS_KEY]: normalized });
  return normalized;
}

/**
 * Subscribe to settings changes. Returns an unsubscribe function so content
 * scripts and the popup never leak listeners across reloads.
 */
interface StorageChangeLike {
  newValue?: unknown;
}

export function subscribe(listener: (settings: Settings) => void): () => void {
  const onChanged = (changes: Record<string, StorageChangeLike>, areaName: string): void => {
    if (areaName !== 'local') return;
    const change = changes[SETTINGS_KEY];
    if (change === undefined) return;
    listener(normalizeSettings(change.newValue));
  };

  browser.storage.onChanged.addListener(onChanged);
  return () => browser.storage.onChanged.removeListener(onChanged);
}
