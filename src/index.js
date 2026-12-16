import { login, get, parseBattles, parseBattle, parseTask } from './mathebattle.js';

// The session cookies travel to the browser AES-GCM encrypted, so the worker keeps no state.
async function key(env) {
  const raw = Uint8Array.from(atob(env.SESSION_KEY), c => c.charCodeAt(0));
  return crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['encrypt', 'decrypt']);
}
const b64 = u8 => btoa(String.fromCharCode(...u8));
async function seal(env, obj) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await key(env), new TextEncoder().encode(JSON.stringify(obj))));
  return b64(iv) + '.' + b64(ct);
}
async function open(env, token) {
  const [iv, ct] = (token || '').split('.').map(s => Uint8Array.from(atob(s), c => c.charCodeAt(0)));
  return JSON.parse(new TextDecoder().decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, await key(env), ct)));
}
const json = (data, status = 200) => Response.json(data, { status, headers: { 'cache-control': 'no-store' } });

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    try {
      if (url.pathname === '/api/login' && req.method === 'POST') {
        const { username, password } = await req.json();
        if (!username || !password) return json({ error: 'missing credentials' }, 400);
        const { cookies } = await login(username, password);
        return json({ session: await seal(env, cookies) });
      }
      if (url.pathname === '/api/battles' && req.method === 'GET') {
        const cookies = await open(env, req.headers.get('x-session'));
        const page = await get(cookies, '/');
        if (page.status !== 200) return json({ error: 'session expired' }, 401);
        return json({ battles: parseBattles(page.html), session: await seal(env, cookies) });
      }
      const battle = url.pathname.match(/^\/api\/battles\/(\d+)$/);
      if (battle && req.method === 'GET') {
        const cookies = await open(env, req.headers.get('x-session'));
        const page = await get(cookies, `/edu_battles/start/${battle[1]}`);
        if (page.status !== 200) return json({ error: 'session expired' }, 401);
        return json({ battle: parseBattle(page.html), session: await seal(env, cookies) });
      }
      const training = url.pathname.match(/^\/api\/training\/(\d+)$/);
      if (training && req.method === 'GET') {
        const cookies = await open(env, req.headers.get('x-session'));
        const page = await get(cookies, `/edu_randomtasks/training_show/${training[1]}`);
        if (page.status !== 200) return json({ error: 'session expired' }, 401);
        return json({ task: parseTask(page.html), session: await seal(env, cookies) });
      }
      if (url.pathname === '/api/page' && req.method === 'GET') {
        const cookies = await open(env, req.headers.get('x-session'));
        const page = await get(cookies, url.searchParams.get('path') || '/');
        return json({ ...page, session: await seal(env, cookies) });
      }
    } catch (e) {
      // Only the message, never the request body: it holds the password.
      return json({ error: e.message }, e.message === 'login failed' ? 401 : 502);
    }
    return env.ASSETS.fetch(req);
  },
};
