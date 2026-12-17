import { userId } from './accounts.js';

// Live users and how often AI and humans answer right or wrong, for the landing page and the account page.
const LIVE_MS = 120_000;
const NAMES = ['ai_right', 'ai_wrong', 'human_right', 'human_wrong'];

export async function counts(env, scope) {
  const { results } = await env.DB.prepare('SELECT name, n FROM counters WHERE scope = ?').bind(scope).all();
  const c = Object.fromEntries(NAMES.map(k => [k, 0]));
  for (const r of results) c[r.name] = r.n;
  return c;
}

export async function stats(req, env, url) {
  if (url.pathname !== '/api/stats' || req.method !== 'GET') return null;
  const id = url.searchParams.get('id'), now = Date.now();
  // only a ping (with id) writes; plain reads come every few seconds and stay cheap
  if (/^[0-9a-f-]{36}$/.test(id ?? '')) {
    await env.DB.prepare('INSERT INTO presence (id, seen, uid) VALUES (?, ?, ?) ON CONFLICT(id) DO UPDATE SET seen = excluded.seen, uid = excluded.uid')
      .bind(id, now, await userId(env, req)).run();
    await env.DB.prepare('DELETE FROM presence WHERE seen < ?').bind(now - LIVE_MS).run();
  }
  // online: signed-in users with a tab open; offline: every other user
  const u = await env.DB.prepare('SELECT (SELECT COUNT(*) FROM users) AS users, (SELECT COUNT(DISTINCT p.uid) FROM presence p JOIN users ON users.id = p.uid WHERE p.seen >= ?) AS online')
    .bind(now - LIVE_MS).first();
  return Response.json({ users: u.users, online: u.online, offline: u.users - u.online, ...await counts(env, '') }, { headers: { 'cache-control': 'no-store' } });
}

// shortcut: the browser says whether the AI typed the answer; only real Mathebattle sessions get here, so a fake costs real answers
export async function count(env, uid, ai, verdict) {
  if (verdict !== 'right' && verdict !== 'wrong') return;
  const name = `${ai ? 'ai' : 'human'}_${verdict}`;
  const up = s => env.DB.prepare('INSERT INTO counters VALUES (?, ?, 1) ON CONFLICT(scope, name) DO UPDATE SET n = n + 1').bind(s, name);
  await env.DB.batch(uid ? [up(''), up(uid)] : [up('')]);
}
