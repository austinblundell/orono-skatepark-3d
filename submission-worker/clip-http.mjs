export const MiB = 1024 * 1024;
export const maxFile = 50_000_000;
export const provisionalPoints = 300;
export const day = 24 * 60 * 60 * 1000;
export const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, HEAD, POST, PUT, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Range, X-Edit-Key, X-Photo-Caption, X-Photo-Width, X-Photo-Height',
  'Access-Control-Expose-Headers': 'Content-Range, Retry-After, X-Scan-Format, X-Scan-Encoding',
  'X-Content-Type-Options': 'nosniff',
  'Cache-Control': 'no-store'
};
export const json = (data, status = 200) => Response.json(data, {status, headers: cors});
export const fail = (status, message) => json({message}, status);

export async function readBytes(request, limit, exact = false) {
  const declared = request.headers.get('Content-Length');
  if (declared !== null && (!/^\d+$/.test(declared) || +declared > limit || (exact && +declared !== limit))) throw Error();
  if (!request.body) throw Error();
  const reader = request.body.getReader();
  const bytes = new Uint8Array(limit);
  let length = 0, expired = false;
  const timer = setTimeout(() => { expired = true; reader.cancel().catch(() => {}); }, exact ? 120000 : 10000);
  try {
    for (;;) {
      const {value, done} = await reader.read();
      if (done) break;
      if (length + value.byteLength > limit) throw Error();
      bytes.set(value, length);
      length += value.byteLength;
    }
    if (expired || (exact && length !== limit)) throw Error();
    return bytes.subarray(0, length);
  } catch (error) {
    reader.cancel().catch(() => {});
    throw error;
  } finally {
    clearTimeout(timer);
    reader.releaseLock();
  }
}

export async function readJSON(request, limit = 2048) {
  if (request.headers.get('Content-Type')?.split(';')[0] !== 'application/json') return null;
  try { return JSON.parse(new TextDecoder().decode(await readBytes(request, limit))); }
  catch { return null; }
}

export async function digest(value) {
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', value));
  return Array.from(hash, byte => byte.toString(16).padStart(2, '0')).join('');
}
