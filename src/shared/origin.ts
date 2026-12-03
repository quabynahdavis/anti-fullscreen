/**
 * Returns the canonical origin for an http(s) URL, or null for anything else
 * (chrome://, about:, file://, extension pages, malformed URLs).
 */
export function originFromUrl(url: string | undefined): string | null {
  if (url === undefined) return null;
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    return parsed.origin;
  } catch {
    return null;
  }
}

export function isHttpOrigin(origin: string): boolean {
  try {
    const { protocol } = new URL(origin);
    return protocol === 'http:' || protocol === 'https:';
  } catch {
    return false;
  }
}
