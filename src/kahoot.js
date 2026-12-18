import { userId } from './accounts.js';

// Kahoot: the browser plays through a socket here; the worker gets Kahoot's session token and relays the socket.
// Kahoot hands out a JS "challenge" with the token. Workers cannot eval, and we would not run Kahoot's code anyway:
// it always has the same shape, so we read the message and the offset sum out of it and decode it ourselves.
export function solve(challenge) {
  const c = challenge.replace(/\s/g, '');
  const msg = c.match(/decode\.call\(this,'([^']*)'\)/)?.[1];
  const off = c.match(/varoffset=([\d+*\-()]+);/)?.[1];
  const [, mod, add] = c.match(/\+offset\)%(\d+)\)\+(\d+)\)/) ?? [];
  if (msg == null || !off || !mod) throw new Error('challenge');
  const o = calc(off);
  return [...msg].map((ch, i) => String.fromCharCode(((ch.charCodeAt(0) * i + o) % +mod) + +add)).join('');
}
// + - * and brackets, nothing else
function calc(s) {
  let i = 0;
  const atom = () => {
    if (s[i] === '(') { i++; const v = sum(); if (s[i++] !== ')') throw new Error('challenge'); return v; }
    if (s[i] === '-') { i++; return -atom(); }
    const n = /^\d+/.exec(s.slice(i))?.[0];
    if (!n) throw new Error('challenge');
    i += n.length;
    return +n;
  };
  const prod = () => { let v = atom(); while (s[i] === '*') { i++; v *= atom(); } return v; };
  const sum = () => { let v = prod(); while (s[i] === '+' || s[i] === '-') v = s[i++] === '+' ? v + prod() : v - prod(); return v; };
  const v = sum();
  if (i !== s.length) throw new Error('challenge');
  return v;
}

const HEAD = { origin: 'https://kahoot.it', referer: 'https://kahoot.it/', 'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36' };
const json = (data, status = 200) => Response.json(data, { status, headers: { 'cache-control': 'no-store' } });

// GET /api/kahoot?pin=: the token for Kahoot's game socket. The browser opens that socket itself:
// Kahoot drops players whose socket comes from a data centre (a relay through the worker was cut right at login),
// and kahoot.it sends no CORS header for us, so only this lookup runs here.
// Errors as codes the app turns into text: signed-out, changed, two-step, no-game
// namerator (host's random-name generator) is not an error: we return the flag and the app joins with a generated name, like Kahoot's own app
export async function kahoot(req, env, url) {
  if (url.pathname !== '/api/kahoot' || req.method !== 'GET') return null;
  if (!(await userId(env, req).catch(() => null))) return json({ error: 'signed-out' }, 401);
  const pin = url.searchParams.get('pin') || '';
  if (!/^\d{4,10}$/.test(pin)) return json({ error: 'no-game' }, 404);
  const r = await fetch(`https://kahoot.it/reserve/session/${pin}/?${Date.now()}`, { headers: HEAD, signal: AbortSignal.timeout(10_000) });
  const head = r.headers.get('x-kahoot-session-token');
  if (r.status === 404 || !head) return json({ error: 'no-game' }, 404);
  const data = await r.json().catch(() => ({}));
  if (data.twoFactorAuth) return json({ error: 'two-step' }, 409);
  try {
    const key = solve(data.challenge || ''), raw = atob(head);
    return json({ token: [...raw].map((c, i) => String.fromCharCode(c.charCodeAt(0) ^ key.charCodeAt(i % key.length))).join(''), namerator: !!data.namerator });
  } catch { return json({ error: 'changed' }, 502); }
}
