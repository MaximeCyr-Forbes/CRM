import { beforeEach, afterEach, expect, it, vi } from 'vitest';
const payload = { kind: 'javascript', name: 'TypeError', reactCode: null, page: 'dashboard', frames: ['index-ABC.js:12:34'] };
const request = (body: unknown = payload, origin = 'https://crm.test') => new Request('https://crm.test/api/access/client-error', {
  method: 'POST', headers: { origin, 'Content-Type': 'application/json' }, body: JSON.stringify(body),
});
let POST: typeof import('./route').POST;
beforeEach(async () => { vi.resetModules(); POST = (await import('./route')).POST; vi.spyOn(console, 'error').mockImplementation(() => {}); });
afterEach(() => vi.restoreAllMocks());
it('accepts a public same-origin technical report without needing a broken session', async () => {
  expect((await POST(request({ ...payload, email: 'private@example.test', token: 'secret' }))).status).toBe(204);
  expect(console.error).toHaveBeenCalledWith('[CRM_CLIENT_ERROR]', JSON.stringify(payload));
});
it('rejects cross-origin and absent-origin reports before logging', async () => {
  expect((await POST(request(payload, 'https://other.test'))).status).toBe(403);
  expect((await POST(request(payload, ''))).status).toBe(403);
  expect(console.error).not.toHaveBeenCalled();
});
it('rejects unbounded streamed bodies without trusting Content-Length', async () => {
  expect((await POST(request({ message: 'x'.repeat(3000) }))).status).toBe(413);
  expect(console.error).not.toHaveBeenCalled();
});
it('rejects malformed reports and never logs raw content', async () => {
  expect((await POST(request({ ...payload, frames: ['secret'] }))).status).toBe(400);
  expect(console.error).not.toHaveBeenCalled();
});
it('caps diagnostic log volume within the process', async () => {
  for (let i = 0; i < 30; i++) expect((await POST(request())).status).toBe(204);
  expect((await POST(request())).status).toBe(429);
  expect(console.error).toHaveBeenCalledTimes(30);
});
