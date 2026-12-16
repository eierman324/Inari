import { login, get, post, parseBattles, parseBattle, parseTask, parseStats, parseResult } from './mathebattle.js';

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
// The task goes to the browser without its hidden fields; those come back sealed in a ticket,
// so the browser can neither read the CSRF token nor point the answer anywhere else.
async function withTicket(env, task) {
  if (!task.answer) return task;
  const { hidden, ...answer } = task.answer;
  const names = answer.fields.filter(f => f.type !== 'hidden').map(f => f.name);
  return { ...task, answer: { ...answer, ticket: await seal(env, { action: answer.action, hidden, names }) } };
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
        return json({ task: await withTicket(env, parseTask(page.html)), session: await seal(env, cookies) });
      }
      // Start a battle round, like "Spielen!" on the battle's start page. type: a task type id, or none for a random one.
      const play = url.pathname.match(/^\/api\/battles\/(\d+)\/play$/);
      if (play && req.method === 'POST') {
        const cookies = await open(env, req.headers.get('x-session'));
        const { type } = await req.json();
        const start = await get(cookies, `/edu_battles/start/${play[1]}`);
        if (start.status !== 200) return json({ error: 'session expired' }, 401);
        const token = start.html.match(/name="_csrfToken"[^>]*value="([^"]+)"/)?.[1];
        const prot = start.html.match(/name="prot_id"[^>]*value="([^"]*)"/)?.[1] ?? '';
        if (!token) return json({ error: 'Dieses Battle kann gerade nicht gespielt werden.' }, 409);
        const page = await post(cookies, `/edu_battles/play/${play[1]}`, { _csrfToken: token, content_type: /^\d+$/.test(type ?? '') ? type : '', prot_id: prot });
        if (page.status !== 200) return json({ error: 'session expired' }, 401);
        return json({ task: await withTicket(env, parseTask(page.html)), stats: parseStats(page.html), session: await seal(env, cookies) });
      }
      // One answer, sent when the user presses "Abgeben". Only the task's own visible fields pass.
      if (url.pathname === '/api/check' && req.method === 'POST') {
        const cookies = await open(env, req.headers.get('x-session'));
        const { ticket, fields } = await req.json();
        const t = await open(env, ticket);
        const form = { ...t.hidden };
        for (const n of t.names) if (typeof fields?.[n] === 'string') form[n] = fields[n].slice(0, 500);
        const page = await post(cookies, t.action, form);
        if (page.status !== 200) return json({ error: 'session expired' }, 401);
        const next = parseTask(page.html);
        return json({
          result: parseResult(page.html), stats: parseStats(page.html),
          next: next.questionHtml ? await withTicket(env, next) : null,
          session: await seal(env, cookies),
        });
      }
      // Live preview of a typed term, via Mathebattle's own show_term.
      if (url.pathname === '/api/preview' && req.method === 'POST') {
        const cookies = await open(env, req.headers.get('x-session'));
        const { ticket, term } = await req.json();
        const t = await open(env, ticket);
        const page = await post(cookies, '/edu_randomtasks/show_term', { inp_term_str: String(term).slice(0, 300), x_str: 'x' }, { 'x-csrf-token': t.hidden._csrfToken ?? '', 'x-requested-with': 'XMLHttpRequest' });
        const math = page.status === 200 ? page.html.match(/<math[\s\S]*<\/math>/)?.[0] ?? null : null;
        return json({ math });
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
