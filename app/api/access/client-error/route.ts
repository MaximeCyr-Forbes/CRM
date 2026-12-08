import { parseClientFailure } from '../../../lib/auth/client-failure';
export const dynamic = 'force-dynamic';
let windowStart = 0;
let reports = 0;
export async function POST(request: Request) {
  const headers = { 'Cache-Control': 'no-store' };
  if (request.headers.get('origin') !== new URL(request.url).origin) return new Response(null, { status: 403, headers });
  if (!request.headers.get('content-type')?.startsWith('application/json')) return new Response(null, { status: 415, headers });
  if (Number(request.headers.get('content-length')) > 2048) return new Response(null, { status: 413, headers });
  // Bound streamed requests too; no unbounded JSON body or arbitrary text in logs.
  const reader = request.body?.getReader();
  if (!reader) return new Response(null, { status: 400, headers });
  let text = '', bytes = 0;
  const decoder = new TextDecoder();
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > 2048) { await reader.cancel(); return new Response(null, { status: 413, headers }); }
      text += decoder.decode(value, { stream: true });
    }
    text += decoder.decode();
    const report = parseClientFailure(JSON.parse(text));
    if (!report) return new Response(null, { status: 400, headers });
    const now = Date.now();
    if (now - windowStart > 60_000) { windowStart = now; reports = 0; }
    if (++reports > 30) return new Response(null, { status: 429, headers });
    console.error('[CRM_CLIENT_ERROR]', JSON.stringify(report));
    return new Response(null, { status: 204, headers });
  } catch { return new Response(null, { status: 400, headers }); }
  finally { reader.releaseLock(); }
}
