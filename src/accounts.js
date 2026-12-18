// Inari accounts: sign in with Google, Discord or a link by e-mail. All three land on the same account
// when they share a verified e-mail. An account keeps one Mathebattle login, sealed with CRED_KEY.
import { counts } from './stats.js';
import { login } from './mathebattle.js';
import { seal, open } from './crypto.js';
import { human } from './turnstile.js';

const DAY = 86400;
const MAX_MB = 1;
const json = (data, status = 200, headers = {}) => Response.json(data, { status, headers: { 'cache-control': 'no-store', ...headers } });
const cookie = (req, name) => req.headers.get('cookie')?.match(new RegExp(`(?:^|;\\s*)${name}=([^;]*)`))?.[1];
const setCookie = (name, value, age) => `${name}=${value}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${age}`;
const back = (to, cookies = []) => {
  const headers = new Headers({ location: to });
  for (const c of cookies) headers.append('set-cookie', c);
  return new Response(null, { status: 302, headers });
};
const fail = code => back(`/app/?fehler=${code}`, [setCookie('mp_state', '', 0)]);

const PROVIDERS = {
  google: {
    auth: 'https://accounts.google.com/o/oauth2/v2/auth', token: 'https://oauth2.googleapis.com/token',
    me: 'https://openidconnect.googleapis.com/v1/userinfo', scope: 'openid email',
    id: 'GOOGLE_ID', secret: 'GOOGLE_SECRET', who: u => [u.sub, u.email, u.email_verified === true],
  },
  discord: {
    auth: 'https://discord.com/oauth2/authorize', token: 'https://discord.com/api/oauth2/token',
    me: 'https://discord.com/api/users/@me', scope: 'identify email',
    id: 'DISCORD_ID', secret: 'DISCORD_SECRET', who: u => [u.id, u.email, u.verified === true],
  },
};

// Known login way first, so a later e-mail change at Google or Discord keeps the account.
// Otherwise join the user with this e-mail, or make one. Only ever called with a verified e-mail.
export async function signIn(env, provider, subject, email) {
  email = email.trim().toLowerCase();
  const known = await env.DB.prepare('SELECT user_id FROM identities WHERE provider = ? AND subject = ?').bind(provider, String(subject)).first('user_id');
  if (known) return known;
  let uid = await env.DB.prepare('SELECT id FROM users WHERE email = ?').bind(email).first('id');
  const add = [];
  if (!uid) add.push(env.DB.prepare('INSERT INTO users (id, email, created_at) VALUES (?, ?, ?)').bind(uid = crypto.randomUUID(), email, Date.now()));
  add.push(env.DB.prepare('INSERT INTO identities (provider, subject, user_id) VALUES (?, ?, ?)').bind(provider, String(subject), uid));
  await env.DB.batch(add);
  return uid;
}

// shortcut: the session is a sealed cookie, not a table row, so it cannot be revoked before it runs out;
// deleting the account still ends it, because every request checks the user exists. Add a sessions table if "log out everywhere" is wanted.
const userCookie = async (env, uid) => setCookie('mp', await seal(env, { uid, exp: Date.now() + 30 * DAY * 1000 }, { aad: 'user' }), 30 * DAY);
const welcome = async (env, uid) => back('/app/', [await userCookie(env, uid), setCookie('mp_state', '', 0), setCookie('mp_mail', '', 0)]);

// The six-digit code for one e-mail request: derived from its id, so nothing is stored.
const MAIL_MIN = 15;
async function mailCode(env, rid) {
  const k = await crypto.subtle.importKey('raw', Uint8Array.from(atob(env.SESSION_KEY), c => c.charCodeAt(0)), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const mac = new DataView(await crypto.subtle.sign('HMAC', k, new TextEncoder().encode('mailcode:' + rid)));
  return String(mac.getUint32(0) % 1_000_000).padStart(6, '0');
}
const esc = s => s.replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const codePage = (email, code) => new Response(`<!doctype html>
<html lang="de"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Dein Code · Inari</title><meta name="robots" content="noindex"><link rel="icon" href="/favicon.svg?v=fox2" type="image/svg+xml">
<link rel="stylesheet" href="/fonts/fonts.css"><link rel="stylesheet" href="/look.css?v=4j"><link rel="stylesheet" href="/legal/legal.css?v=5"></head>
<body class="home"><header class="bar"><a class="logo" href="/"><img src="/logo.svg?v=fox2" alt="">Inari<small>Beta</small></a></header>
<main class="legal code-page"><h1>Dein Code</h1>
<p>Du hast die Anmeldung für <strong>${esc(email)}</strong> auf einem anderen Gerät oder in einem anderen Browser gestartet. Gib dort diesen Code ein:</p>
<p class="code" aria-label="Code ${code.split('').join(' ')}">${code.slice(0, 3)} ${code.slice(3)}</p>
<p class="stand">Der Code gilt so lange wie der Link, höchstens ${MAIL_MIN} Minuten. Gib ihn nur ein, wenn du die Anmeldung selbst gestartet hast, und nenne ihn niemandem.</p>
</main></body></html>`, { headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'referrer-policy': 'no-referrer' } });
export async function userId(env, req) {
  const s = await open(env, cookie(req, 'mp'), { aad: 'user' }).catch(() => null);
  if (!s || s.exp < Date.now()) return null;
  return env.DB.prepare('SELECT id FROM users WHERE id = ?').bind(s.uid).first('id');
}

// A stored Mathebattle login opens only for its own user and row.
const credOpts = (uid, id) => ({ k: 'CRED_KEY', aad: `mb:${uid}:${id}` });
const mbLogin = async (env, { username, password }) => ({ username, session: await seal(env, (await login(username, password)).cookies) });

const EMAIL = /^[^\s@]{1,64}@[^\s@]+\.[^\s@]{2,}$/;

export async function accounts(req, env, url) {
  const p = url.pathname, m = req.method;

  // ---- sign in ----
  const start = p.match(/^\/auth\/(google|discord)$/);
  if (start && m === 'GET') {
    const pr = PROVIDERS[start[1]];
    if (!env[pr.id]) return fail('aus');
    const state = crypto.randomUUID();
    const q = new URLSearchParams({ client_id: env[pr.id], redirect_uri: `${url.origin}/auth/${start[1]}/callback`, response_type: 'code', scope: pr.scope, state, prompt: 'select_account' });
    if (start[1] === 'discord') q.delete('prompt');
    return back(`${pr.auth}?${q}`, [setCookie('mp_state', await seal(env, { state, p: start[1] }, { aad: 'state' }), 600)]);
  }
  const cb = p.match(/^\/auth\/(google|discord)\/callback$/);
  if (cb && m === 'GET') {
    const pr = PROVIDERS[cb[1]];
    const st = await open(env, cookie(req, 'mp_state'), { aad: 'state' }).catch(() => null);
    const code = url.searchParams.get('code');
    if (!code) return fail('abgebrochen');
    if (!st || st.p !== cb[1] || st.state !== url.searchParams.get('state')) return fail('login');
    try {
      const t = await fetch(pr.token, {
        method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' },
        body: new URLSearchParams({ client_id: env[pr.id], client_secret: env[pr.secret], grant_type: 'authorization_code', code, redirect_uri: `${url.origin}/auth/${cb[1]}/callback` }),
      }).then(r => r.json());
      if (!t.access_token) return fail('login');
      const [subject, email, verified] = pr.who(await fetch(pr.me, { headers: { authorization: `Bearer ${t.access_token}` } }).then(r => r.json()));
      if (!subject || !email) return fail('login');
      if (!verified) return fail(`unbestaetigt-${cb[1]}`);
      return welcome(env, await signIn(env, cb[1], subject, email));
    } catch { return fail('login'); }
  }
  // E-mail link like Claude's: the link signs in the browser that asked for it (it holds the request in mp_mail).
  // Anywhere else the link only shows a six-digit code, which works in the asking browser.
  if (p === '/api/mail' && m === 'POST') {
    const body = await req.json();
    const email = String(body.email ?? '').trim().toLowerCase();
    if (email.length > 254 || !EMAIL.test(email)) return json({ error: 'Das sieht nicht wie eine E-Mail-Adresse aus.' }, 400);
    if (env.MAIL_LIMIT && !(await env.MAIL_LIMIT.limit({ key: req.headers.get('cf-connecting-ip') || 'local' })).success)
      return json({ error: 'Zu viele Versuche. Warte eine Minute.' }, 429);
    const bot = await human(env, req, url, body.turnstile, 'login');
    if (bot) return json({ error: bot[0] }, bot[1]);
    if (!env.RESEND_KEY) return json({ error: 'Der Login per E-Mail ist noch nicht eingerichtet.' }, 503);
    const rid = crypto.randomUUID(), exp = Date.now() + MAIL_MIN * 60 * 1000;
    const token = await seal(env, { email, exp, rid }, { aad: 'mail' });
    const link = `${url.origin}/auth/email?t=${encodeURIComponent(token)}`;
    const r = await fetch('https://api.resend.com/emails', {
      method: 'POST', headers: { authorization: `Bearer ${env.RESEND_KEY}`, 'content-type': 'application/json' },
      body: JSON.stringify({
        from: env.MAIL_FROM, to: [email], subject: 'Dein Login für Inari',
        text: `Hallo,\n\nmit diesem Link meldest du dich bei Inari an. Er gilt ${MAIL_MIN} Minuten:\n\n${link}\n\nÖffnest du ihn auf einem anderen Gerät, zeigt er dir einen sechsstelligen Code. Den gibst du dort ein, wo du die Anmeldung gestartet hast.\n\nWenn du das nicht warst, ignoriere diese Mail einfach.`,
      }),
    });
    if (!r.ok) return json({ error: 'Die Mail ging gerade nicht raus. Versuch es gleich noch einmal.' }, 502);
    return json({ ok: true }, 200, { 'set-cookie': setCookie('mp_mail', await seal(env, { email, exp, rid }, { aad: 'mailreq' }), MAIL_MIN * 60) });
  }
  if (p === '/auth/email' && m === 'GET') {
    // shortcut: the link works more than once within its 15 minutes (mail scanners open links too); a used-links table would make it single use
    const t = await open(env, url.searchParams.get('t'), { aad: 'mail' }).catch(() => null);
    if (!t || t.exp < Date.now()) return fail('link');
    const asked = await open(env, cookie(req, 'mp_mail'), { aad: 'mailreq' }).catch(() => null);
    if (asked && asked.rid === t.rid) return welcome(env, await signIn(env, 'email', t.email, t.email));
    return codePage(t.email, await mailCode(env, t.rid));
  }
  if (p === '/api/mail/code' && m === 'POST') {
    const asked = await open(env, cookie(req, 'mp_mail'), { aad: 'mailreq' }).catch(() => null);
    if (!asked || asked.exp < Date.now()) return json({ error: 'Die Anmeldung ist abgelaufen. Lass dir einen neuen Link schicken.' }, 410);
    // a few tries per minute for one request: guessing six digits within 15 minutes stays hopeless
    if (env.MAIL_LIMIT && !(await env.MAIL_LIMIT.limit({ key: 'code:' + asked.rid })).success)
      return json({ error: 'Zu viele Versuche. Warte eine Minute.' }, 429);
    const code = String((await req.json()).code ?? '').replace(/\D/g, '');
    const want = await mailCode(env, asked.rid);
    // compared without an early exit, so the answer time says nothing about how many digits were right
    if (code.length !== 6 || [...want].reduce((d, c, i) => d | (c.charCodeAt(0) ^ code.charCodeAt(i)), 0)) return json({ error: 'Der Code stimmt nicht.' }, 400);
    const uid = await signIn(env, 'email', asked.email, asked.email);
    const headers = new Headers({ 'cache-control': 'no-store' });
    headers.append('set-cookie', await userCookie(env, uid));
    headers.append('set-cookie', setCookie('mp_mail', '', 0));
    return Response.json({ ok: true }, { headers });
  }

  // ---- signed in ----
  if (!p.startsWith('/api/me') && !p.startsWith('/api/accounts') && p !== '/api/logout') return null;
  if (p === '/api/logout' && m === 'POST') return json({ ok: true }, 200, { 'set-cookie': setCookie('mp', '', 0) });
  const uid = await userId(env, req);
  if (!uid) return json({ error: 'signed out' }, 401);

  if (p === '/api/me' && m === 'GET') {
    const email = await env.DB.prepare('SELECT email FROM users WHERE id = ?').bind(uid).first('email');
    const { results } = await env.DB.prepare('SELECT id, secret FROM mb_accounts WHERE user_id = ? ORDER BY created_at').bind(uid).all();
    const list = await Promise.all(results.map(async a => ({ id: a.id, username: (await open(env, a.secret, credOpts(uid, a.id))).username })));
    const ways = await env.DB.prepare('SELECT DISTINCT provider FROM identities WHERE user_id = ?').bind(uid).all();
    return json({ email, providers: ways.results.map(w => w.provider).sort(), accounts: list, stats: await counts(env, uid) });
  }
  if (p === '/api/me' && m === 'DELETE') {
    await env.DB.batch(['mb_accounts', 'identities'].map(t => env.DB.prepare(`DELETE FROM ${t} WHERE user_id = ?`).bind(uid))
      .concat(env.DB.prepare('DELETE FROM counters WHERE scope = ?').bind(uid))
      .concat(env.DB.prepare('DELETE FROM users WHERE id = ?').bind(uid)));
    return json({ ok: true }, 200, { 'set-cookie': setCookie('mp', '', 0) });
  }
  if (p === '/api/accounts' && m === 'POST') {
    const { username, password } = await req.json();
    if (typeof username !== 'string' || typeof password !== 'string' || !username.trim() || !password) return json({ error: 'missing credentials' }, 400);
    const n = await env.DB.prepare('SELECT COUNT(*) AS n FROM mb_accounts WHERE user_id = ?').bind(uid).first('n');
    if (n >= MAX_MB) return json({ error: 'Du hast schon ein MatheBattle-Konto verknüpft. Entferne es zuerst unter Konto.' }, 409);
    const mb = await mbLogin(env, { username: username.trim(), password }); // throws 'login failed' on wrong data, so only working logins are stored
    const id = crypto.randomUUID();
    await env.DB.prepare('INSERT INTO mb_accounts (id, user_id, secret, created_at) VALUES (?, ?, ?, ?)')
      .bind(id, uid, await seal(env, { username: mb.username, password }, credOpts(uid, id)), Date.now()).run();
    return json({ id, ...mb });
  }
  const one = p.match(/^\/api\/accounts\/([0-9a-f-]{36})(\/login)?$/);
  if (one) {
    const row = await env.DB.prepare('SELECT secret FROM mb_accounts WHERE id = ? AND user_id = ?').bind(one[1], uid).first();
    if (!row) return json({ error: 'not found' }, 404);
    if (one[2] && m === 'POST') return json({ id: one[1], ...(await mbLogin(env, await open(env, row.secret, credOpts(uid, one[1])))) });
    if (!one[2] && m === 'DELETE') {
      await env.DB.prepare('DELETE FROM mb_accounts WHERE id = ? AND user_id = ?').bind(one[1], uid).run();
      return json({ ok: true });
    }
  }
  return json({ error: 'not found' }, 404);
}
