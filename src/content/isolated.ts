import { DEFAULT_SETTINGS, runtimeConfigFor } from '../shared/defaults';
import { createConfigMessage, parseBridgeMessage } from '../shared/messages';
import { getSettings, subscribe } from '../shared/storage';
import type { Settings } from '../shared/types';

let settings: Settings = DEFAULT_SETTINGS;

function postConfig(): void {
  const message = createConfigMessage(runtimeConfigFor(settings, location.origin));
  window.postMessage(message, '*');
}

/**
 * The page can read and forge these messages. That is intentional and safe:
 * a forged message can only toggle spoofing for the page itself, never read
 * storage, reach another origin, or call extension APIs.
 */
window.addEventListener('message', (event: MessageEvent) => {
  if (event.source !== window || event.origin !== location.origin) return;
  const message = parseBridgeMessage(event.data);
  if (message === null || message.type !== 'ready') return;
  postConfig();
});

window.addEventListener('pageshow', () => postConfig());

subscribe((next) => {
  settings = next;
  postConfig();
});

getSettings()
  .then((loaded) => {
    settings = loaded;
    postConfig();
  })
  .catch((error: unknown) => {
    console.warn('[Fullscreen Spoofer] could not load settings', error);
    postConfig();
  });
