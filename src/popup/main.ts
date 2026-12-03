import browser from '../shared/browser';
import { DEFAULT_SETTINGS, normalizeSettings } from '../shared/defaults';
import { originFromUrl } from '../shared/origin';
import { getSettings, saveSettings, subscribe } from '../shared/storage';
import type { FeatureKey, ScreenProfile, Settings } from '../shared/types';
import './style.css';

const FEATURE_KEYS: readonly FeatureKey[] = [
  'fullscreen',
  'visibility',
  'focus',
  'screen',
  'animation',
  'events',
];

const SCREEN_PROFILES: readonly ScreenProfile[] = ['current', '1080p', '1440p', '4k', 'custom'];

function element<T extends Element>(id: string): T {
  const found = document.getElementById(id);
  if (found === null) throw new Error(`Fullscreen Spoofer popup: missing #${id}`);
  return found as unknown as T;
}

const master = element<HTMLInputElement>('master');
const siteAllow = element<HTMLInputElement>('site-allow');
const siteStatus = element<HTMLSpanElement>('site-status');
const siteOrigin = element<HTMLParagraphElement>('site-origin');
const siteNote = element<HTMLParagraphElement>('site-note');
const screenProfile = element<HTMLSelectElement>('screen-profile');
const customScreen = element<HTMLDivElement>('custom-screen');
const customWidth = element<HTMLInputElement>('custom-width');
const customHeight = element<HTMLInputElement>('custom-height');
const resetButton = element<HTMLButtonElement>('reset');
const saveStatus = element<HTMLParagraphElement>('save-status');
const version = element<HTMLParagraphElement>('version');

const featureInputs = new Map<FeatureKey, HTMLInputElement>();
for (const input of document.querySelectorAll<HTMLInputElement>('input[data-feature]')) {
  const key = input.dataset.feature;
  if (key !== undefined && (FEATURE_KEYS as readonly string[]).includes(key)) {
    featureInputs.set(key as FeatureKey, input);
  }
}

let settings: Settings = normalizeSettings(DEFAULT_SETTINGS);
let origin: string | null = null;

function isScreenProfile(value: string): value is ScreenProfile {
  return (SCREEN_PROFILES as readonly string[]).includes(value);
}

function setStatus(message: string): void {
  saveStatus.textContent = message;
}

function render(next: Settings): void {
  settings = next;

  master.checked = next.enabled;
  for (const [key, input] of featureInputs) input.checked = next.features[key];

  const profile = next.screenProfile;
  screenProfile.value = profile;
  customScreen.hidden = profile !== 'custom';

  const custom = next.customScreen;
  if (custom !== undefined) {
    customWidth.value = String(custom.width);
    customHeight.value = String(custom.height);
  } else if (profile === 'custom') {
    customWidth.value = String(Math.round(window.screen.width));
    customHeight.value = String(Math.round(window.screen.height));
  }

  const available = origin !== null;
  siteAllow.disabled = !available;
  siteNote.hidden = available;
  siteOrigin.textContent = origin ?? 'Not available on this page';
  siteAllow.checked = origin !== null && next.sites[origin] !== 'block';

  if (!next.enabled) {
    siteStatus.textContent = 'Paused globally';
    siteStatus.dataset.state = 'paused';
  } else if (origin === null) {
    siteStatus.textContent = 'Unavailable';
    siteStatus.dataset.state = 'unavailable';
  } else if (next.sites[origin] === 'block') {
    siteStatus.textContent = 'Blocked here';
    siteStatus.dataset.state = 'blocked';
  } else {
    siteStatus.textContent = 'Active';
    siteStatus.dataset.state = 'active';
  }
}

function draft(): Settings {
  const next: Settings = {
    ...settings,
    features: { ...settings.features },
    sites: { ...settings.sites },
  };
  if (settings.customScreen !== undefined) {
    next.customScreen = { ...settings.customScreen };
  }
  return next;
}

async function persist(next: Settings): Promise<void> {
  try {
    const saved = await saveSettings(next);
    render(saved);
    setStatus('Saved');
  } catch (error) {
    console.error('[Fullscreen Spoofer] popup save failed', error);
    setStatus('Could not save settings.');
  }
}

master.addEventListener('change', () => {
  const next = draft();
  next.enabled = master.checked;
  void persist(next);
});

for (const [key, input] of featureInputs) {
  input.addEventListener('change', () => {
    const next = draft();
    next.features[key] = input.checked;
    void persist(next);
  });
}

siteAllow.addEventListener('change', () => {
  const currentOrigin = origin;
  if (currentOrigin === null) return;
  const next = draft();
  if (siteAllow.checked) {
    delete next.sites[currentOrigin];
  } else {
    next.sites[currentOrigin] = 'block';
  }
  void persist(next);
});

screenProfile.addEventListener('change', () => {
  const profile = screenProfile.value;
  if (!isScreenProfile(profile)) return;
  const next = draft();
  next.screenProfile = profile;
  if (profile === 'custom' && next.customScreen === undefined) {
    next.customScreen = {
      width: Math.max(320, Math.round(window.screen.width)),
      height: Math.max(320, Math.round(window.screen.height)),
    };
  }
  void persist(next);
});

function applyCustomSize(): void {
  if (!customWidth.checkValidity() || !customHeight.checkValidity()) {
    setStatus('Enter a size between 320 and 16384 px.');
    return;
  }
  const width = Math.round(Number(customWidth.value));
  const height = Math.round(Number(customHeight.value));
  if (!Number.isFinite(width) || !Number.isFinite(height)) {
    setStatus('Enter a valid pixel size.');
    return;
  }
  const next = draft();
  next.screenProfile = 'custom';
  next.customScreen = { width, height };
  void persist(next);
}

customWidth.addEventListener('change', applyCustomSize);
customHeight.addEventListener('change', applyCustomSize);

resetButton.addEventListener('click', () => {
  void persist(normalizeSettings(DEFAULT_SETTINGS));
});

subscribe((next) => {
  render(next);
});

async function init(): Promise<void> {
  version.textContent = `v${browser.runtime.getManifest().version}`;

  try {
    const [tabs, loaded] = await Promise.all([
      browser.tabs.query({ active: true, currentWindow: true }),
      getSettings(),
    ]);
    origin = originFromUrl(tabs[0]?.url);
    render(loaded);
  } catch (error) {
    console.error('[Fullscreen Spoofer] popup initialisation failed', error);
    render(normalizeSettings(DEFAULT_SETTINGS));
    setStatus('Could not read settings.');
  }
}

void init();
