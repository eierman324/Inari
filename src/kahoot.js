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

// Close codes the app turns into text: 4001 not signed in, 4002 Kahoot changed, 4003 two-step, 4004 no game, 4005 name generator
async function connect(pin) {
  const r = await fetch(`https://kahoot.it/reserve/session/${pin}/?${Date.now()}`, { headers: HEAD });
  const head = r.headers.get('x-kahoot-session-token');
  if (r.status === 404 || !head) return 4004;
  const data = await r.json().catch(() => ({}));
  if (data.twoFactorAuth) return 4003;
  if (data.namerator) return 4005;
  let token;
  try { const key = solve(data.challenge || ''), raw = atob(head); token = [...raw].map((c, i) => String.fromCharCode(c.charCodeAt(0) ^ key.charCodeAt(i % key.length))).join(''); }
  catch { return 4002; }
  const up = await fetch(`https://kahoot.it/cometd/${pin}/${token}`, { headers: { ...HEAD, upgrade: 'websocket' } });
  return up.webSocket ?? 4002;
}

export async function kahoot(req, env, url) {
  if (url.pathname !== '/api/kahoot') return null;
  if (req.headers.get('upgrade') !== 'websocket') return new Response('websocket only', { status: 426 });
  const [client, server] = Object.values(new WebSocketPair());
  server.accept();
  const pin = url.searchParams.get('pin') || '';
  const up = !(await userId(env, req).catch(() => null)) ? 4001 : /^\d{4,10}$/.test(pin) ? await connect(pin).catch(() => 4002) : 4004;
  if (typeof up === 'number') server.close(up, 'kahoot');
  else {
    up.accept();
    server.addEventListener('message', e => up.send(e.data));
    up.addEventListener('message', e => server.send(e.data));
    const end = (ws, code) => { try { ws.close(code, 'kahoot'); } catch {} }; // the other side may be closed already
    server.addEventListener('close', () => end(up, 1000));
    up.addEventListener('close', () => end(server, 1000));
    up.addEventListener('error', () => end(server, 1011));
  }
  return new Response(null, { status: 101, webSocket: client });
}
