import {day, digest} from './clip-http.mjs';

const encoder = new TextEncoder();
const cookieName = '__Host-orono-review';
const sessionAge = 7 * day;
const keyFor = secret => crypto.subtle.importKey('raw', encoder.encode(secret), {name: 'HMAC', hash: 'SHA-256'}, false, ['sign', 'verify']);

export async function sign(secret, message) {
  const bytes = new Uint8Array(await crypto.subtle.sign('HMAC', await keyFor(secret), encoder.encode(message)));
  return Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('');
}

export async function sessionCookie(secret) {
  const expires = Date.now() + sessionAge;
  const signature = await sign(secret, 'review-session/' + expires);
  return `${cookieName}=${expires}.${signature}; Path=/; Max-Age=${sessionAge / 1000}; HttpOnly; Secure; SameSite=Strict`;
}

export async function isOwner(request, env) {
  if (!env.REVIEW_PASSWORD) return false;
  const cookies = request.headers.get('Cookie') || '';
  const session = cookies.match(/(?:^|;\s*)__Host-orono-review=(\d{13})\.([a-f0-9]{64})(?:;|$)/);
  if (session && Number(session[1]) > Date.now()) {
    const signature = Uint8Array.from(session[2].match(/../g), byte => parseInt(byte, 16));
    if (await crypto.subtle.verify('HMAC', await keyFor(env.REVIEW_PASSWORD), signature, encoder.encode('review-session/' + session[1]))) return true;
  }
  const header = request.headers.get('Authorization') || '';
  if (header.length > 512 || !header.startsWith('Basic ')) return false;
  const actual = await digest(encoder.encode(header));
  const expected = await digest(encoder.encode('Basic ' + btoa('owner:' + env.REVIEW_PASSWORD)));
  return crypto.subtle.timingSafeEqual(encoder.encode(actual), encoder.encode(expected));
}
