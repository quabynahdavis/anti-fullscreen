import browser from '../shared/browser';
import { DEFAULT_SETTINGS } from '../shared/defaults';
import { originFromUrl } from '../shared/origin';
import { getSettings, saveSettings } from '../shared/storage';

const BADGE_COLOR = '#c62828';

async function seedDefaults(): Promise<void> {
  const existing = await browser.storage.local.get('settings');
  if (existing.settings === undefined) {
    await saveSettings(DEFAULT_SETTINGS);
  }
}

async function updateBadge(tab: browser.Tabs.Tab): Promise<void> {
  if (tab.id === undefined) return;

  const settings = await getSettings();
  let off = !settings.enabled;

  if (!off && tab.url !== undefined) {
    const origin = originFromUrl(tab.url);
    if (origin !== null && settings.sites[origin] === 'block') off = true;
  }

  await browser.action.setBadgeText({ tabId: tab.id, text: off ? 'OFF' : '' });
  if (off) {
    await browser.action.setBadgeBackgroundColor({ tabId: tab.id, color: BADGE_COLOR });
  }
}

async function updateActiveBadges(): Promise<void> {
  const tabs = await browser.tabs.query({ active: true });
  await Promise.all(tabs.map((tab) => updateBadge(tab)));
}

function reportFailure(context: string, error: unknown): void {
  console.warn(`[Fullscreen Spoofer] ${context}`, error);
}

browser.runtime.onInstalled.addListener((details) => {
  if (details.reason === 'install') {
    seedDefaults()
      .then(updateActiveBadges)
      .catch((error: unknown) => reportFailure('install initialisation failed', error));
  }
});

browser.runtime.onStartup.addListener(() => {
  updateActiveBadges().catch((error: unknown) => reportFailure('startup badge failed', error));
});

browser.tabs.onActivated.addListener(({ tabId }) => {
  browser.tabs
    .get(tabId)
    .then(updateBadge)
    .catch((error: unknown) => reportFailure('tab activation badge failed', error));
});

browser.tabs.onUpdated.addListener((_tabId, changeInfo, tab) => {
  if (changeInfo.url === undefined && changeInfo.status !== 'complete') return;
  updateBadge(tab).catch((error: unknown) => reportFailure('tab update badge failed', error));
});

browser.storage.onChanged.addListener((changes, areaName) => {
  if (areaName !== 'local' || changes.settings === undefined) return;
  updateActiveBadges().catch((error: unknown) => reportFailure('settings badge failed', error));
});
