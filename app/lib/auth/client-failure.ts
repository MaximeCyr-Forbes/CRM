/** Only allowlisted technical codes and asset locations may leave the browser.
 * Never transmit raw messages, stacks, URLs, identity or browser storage. */
export const FAILURE_KINDS = ['chunk', 'storage', 'dom', 'react', 'javascript'] as const;
export const FAILURE_NAMES = ['Error', 'TypeError', 'ReferenceError', 'SyntaxError', 'RangeError', 'SecurityError', 'QuotaExceededError', 'NotFoundError'] as const;
export type ClientFailure = {
  kind: typeof FAILURE_KINDS[number];
  name: typeof FAILURE_NAMES[number];
  reactCode: string | null;
  page: 'login' | 'dashboard' | 'home' | 'other';
  frames: string[];
};
export const ASSET_FRAME = /^[A-Za-z0-9_-]+\.(?:js|mjs):\d{1,8}:\d{1,8}$/;
export function describeClientFailure(error: Error, pathname: string): ClientFailure {
  const message = typeof error.message === 'string' ? error.message : '';
  const name = FAILURE_NAMES.find(name => name === error.name) ?? 'Error';
  const reactCode = message.match(/Minified React error #(\d{1,4})\b/)?.[1] ?? null;
  const kind = /dynamically imported module|Importing a module script failed|Loading chunk|ChunkLoadError/i.test(message) ? 'chunk'
    : name === 'SecurityError' || name === 'QuotaExceededError' ? 'storage'
    : name === 'NotFoundError' ? 'dom' : reactCode ? 'react' : 'javascript';
  const frames = Array.from((error.stack ?? '').matchAll(/\/_next\/static\/chunks\/([A-Za-z0-9_-]+\.(?:js|mjs):\d{1,8}:\d{1,8})(?=[)\s]|$)/g), match => match[1]).slice(0, 5);
  return { kind, name, reactCode, frames, page: pathname === '/login' ? 'login' : pathname === '/dashboard' ? 'dashboard' : pathname === '/' ? 'home' : 'other' };
}
export function parseClientFailure(value: unknown): ClientFailure | null {
  if (!value || typeof value !== 'object') return null;
  const v = value as Record<string, unknown>;
  if (!FAILURE_KINDS.includes(v.kind as ClientFailure['kind']) || !FAILURE_NAMES.includes(v.name as ClientFailure['name'])
    || !['login', 'dashboard', 'home', 'other'].includes(String(v.page))
    || (v.reactCode !== null && (typeof v.reactCode !== 'string' || !/^\d{1,4}$/.test(v.reactCode)))
    || !Array.isArray(v.frames) || v.frames.length > 5 || !v.frames.every(frame => typeof frame === 'string' && ASSET_FRAME.test(frame))) return null;
  // Reconstruct; never log additional caller-supplied fields.
  return { kind: v.kind as ClientFailure['kind'], name: v.name as ClientFailure['name'], reactCode: v.reactCode as string | null, page: v.page as ClientFailure['page'], frames: v.frames as string[] };
}
