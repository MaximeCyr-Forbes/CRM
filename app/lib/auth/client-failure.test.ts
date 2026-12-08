import { describe, expect, it } from 'vitest';
import { describeClientFailure, parseClientFailure } from './client-failure';
describe('private client failure diagnostics', () => {
  it('retains technical asset positions, never messages, identities, URL parameters or storage', () => {
    const error = new TypeError('Cannot read private.client@example.test token=secret');
    error.stack = 'private.client@example.test\n at x (https://crm.test/_next/static/chunks/index-ABC.js:12:34)\n at https://other.test/private?token=secret';
    const report = describeClientFailure(error, '/contacts/private-id?token=secret');
    expect(report).toEqual({ kind: 'javascript', name: 'TypeError', reactCode: null, page: 'other', frames: ['index-ABC.js:12:34'] });
    expect(JSON.stringify(report)).not.toMatch(/private|secret|https/);
  });
  it.each([
    ['SecurityError', 'blocked', 'storage'], ['QuotaExceededError', 'full', 'storage'],
    ['Error', 'Failed to fetch dynamically imported module: https://private.test', 'chunk'],
    ['TypeError', 'Importing a module script failed.', 'chunk'],
    ['NotFoundError', 'removeChild failed', 'dom'], ['Error', 'Minified React error #310;', 'react'],
  ])('classifies %s %s', (name, message, kind) => {
    expect(describeClientFailure(Object.assign(new Error(message), { name }), '/dashboard').kind).toBe(kind);
  });
  it('strips injected extra fields and rejects arbitrary values before logging', () => {
    const report = describeClientFailure(new Error('private'), '/login');
    expect(parseClientFailure({ ...report, token: 'secret' })).toEqual(report);
    for (const patch of [{ kind: 'secret' }, { name: 'secret' }, { page: 'secret' }, { reactCode: 'secret' }, { frames: ['https://private.test'] }, { frames: ['x.js:1:2\nsecret'] }]) {
      expect(parseClientFailure({ ...report, ...patch })).toBeNull();
    }
  });
});
