import { normalizeRuntimeConfig } from './defaults';
import type { RuntimeConfig } from './types';

/**
 * Window.postMessage namespace used by the isolated <-> MAIN bridge. The page
 * itself can see and forge these messages. That is an accepted, documented
 * trust boundary: the worst a page can do is switch spoofing off or on for
 * itself, never for another origin and never anything privileged.
 */
export const CHANNEL = 'fullscreen-spoofer:v2:9f4c1e7a';

export interface ReadyMessage {
  channel: typeof CHANNEL;
  type: 'ready';
}

export interface ConfigMessage {
  channel: typeof CHANNEL;
  type: 'config';
  config: RuntimeConfig;
}

export type BridgeMessage = ReadyMessage | ConfigMessage;

export function createReadyMessage(): ReadyMessage {
  return { channel: CHANNEL, type: 'ready' };
}

export function createConfigMessage(config: RuntimeConfig): ConfigMessage {
  return { channel: CHANNEL, type: 'config', config };
}

/**
 * Validates the outer envelope of a bridge message.
 * Config payloads are normalised separately by normalizeRuntimeConfig().
 */
export function parseBridgeMessage(data: unknown): BridgeMessage | null {
  if (typeof data !== 'object' || data === null) return null;
  const candidate = data as Record<string, unknown>;
  if (candidate.channel !== CHANNEL) return null;

  if (candidate.type === 'ready') {
    return createReadyMessage();
  }

  if (candidate.type === 'config') {
    return createConfigMessage(normalizeRuntimeConfig(candidate.config));
  }

  return null;
}
