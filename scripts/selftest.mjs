// Offline self-check of the worker against a fake mathebattle.de. Run: node scripts/selftest.mjs
import assert from 'node:assert/strict';
import worker from '../src/index.js';
import { seal } from '../src/crypto.js';
import { login, parseBattles, parseBattle, parseTask, parseStats, parseResult } from '../src/mathebattle.js';

const seen = [];
const TASK = `<h3 class='typ'>Typ: T</h3><div class='exercise_question'><p>Q</p></div> <div class='exercise_form'> <form method="post" action="/edu_randomtasks/check"><input type='text' name='term'><input type="hidden" name="rsid" value="R1"><input type="hidden" name="_csrfToken" value="SECRET"></form></div>`;
globalThis.fetch = async (url, init = {}) => {
  seen.push({ url, method: init.method || 'GET', cookie: init.headers?.cookie, body: String(init.body ?? '') });
  if (url.endsWith('/users/login') && !init.method)
    return new Response('<input type="hidden" name="_csrfToken" value="TOK">', { headers: { 'set-cookie': 'csrfToken=c1; path=/' } });
  if (url.endsWith('/users/login')) {
    const ok = new URLSearchParams(init.body).get('password') === 'right';
    return new Response('', { status: 302, headers: { location: ok ? '/dashboard' : '/users/login', 'set-cookie': 'CAKEPHP=s1; HttpOnly' } });
  }
  if (url.startsWith('https://api.deepseek.com')) { seen.push({ ai: JSON.parse(init.body) }); return Response.json({ choices: [{ message: { content: '1. Schritt\nErgebnis: 2a' } }] }); }
  if (url.endsWith('/training_show/478')) return new Response(TASK);
  if (url.endsWith('/edu_randomtasks/check')) return new Response('', { status: 302, headers: { location: 'https://mathebattle.de/edu_randomtasks/result' } });
  if (url.endsWith('/edu_randomtasks/result')) return new Response(`<h2>Leider falsch !</h2> <div id='response'> <h4>Lösung:</h4><p>x</p> <div class="right buttons"> <a href="/edu_randomtasks/training_show/478">nochmal</a> </div></div>`);
  return new Response('<a href="/tasks">Aufgaben</a>', { status: 200 });
};
const env = { SESSION_KEY: Buffer.alloc(32, 7).toString('base64'), ASSETS: { fetch: () => new Response('asset') } };
const call = (path, init) => worker.fetch(new Request('https://x' + path, init), env);

// Mathebattle login itself; the worker reaches it only through a stored account (see the accounts part below)
await assert.rejects(login('u', 'wrong'), /login failed/);
const session = await seal(env, (await login('u', 'right')).cookies);
assert.ok(!session.includes('CAKEPHP') && !session.includes('right'), 'session is sealed');
assert.equal((await call('/api/login', { method: 'POST', body: '{}' })).status, 200, 'no login without an account any more (falls through to the assets)');
const loginPost = seen.find(s => s.method === 'POST');
assert.equal(new URLSearchParams(loginPost.body).get('_csrfToken'), 'TOK');
assert.equal(loginPost.cookie, 'csrfToken=c1');

let r = await call('/api/page?path=/tasks', { headers: { 'x-session': session } });
assert.equal(r.status, 200);
assert.match((await r.json()).html, /Aufgaben/);
assert.match(seen.at(-1).cookie, /CAKEPHP=s1/);

assert.equal((await call('/api/page?path=//evil.com', { headers: { 'x-session': session } })).status, 502);
assert.equal((await call('/api/page?path=/x', { headers: { 'x-session': 'bad.token' } })).status, 502);
assert.equal(await (await call('/')).text(), 'asset');
const sample = `<h3 class='hl_kurs'><em>Kurs: </em>Klasse 9b (<em>von X, Y</em>) </h3>
<div class='battle_box' title='Ende: 18.12.26'> <div class='stat fleft'></div> <a href="/edu_battles/start/276910">Potenz &amp; Wurzel</a> <div class='edit'></div> <div class='end_date'>Ende: 18.12.26</div> </div>
<div class='battle_box_sub'> <a href="/edu_battles/start/9">Training &amp;quot;X&amp;quot;</a> <div class='edit'></div> </div>
<h3 class='hl_kurs'><em>Kurs: </em>Mathe 9 (<em>von Z</em>)</h3> <div class='battle_box'><div class='stat fleft'></div> <a href="/edu_battles/start/5">B</a> <div class='end_date'>Ende: 01.01.27</div></div>`;
assert.deepEqual(parseBattles(sample), [
  { id: 276910, name: 'Potenz & Wurzel', end: '18.12.26', course: 'Klasse 9b', group: false },
  { id: 9, name: 'Training "X"', end: null, course: 'Klasse 9b', group: true },
  { id: 5, name: 'B', end: '01.01.27', course: 'Mathe 9', group: false },
]);
assert.deepEqual(parseBattle(`<h2>Mathebattle "Terme &amp; mehr" starten</h2>
<p>Abzug bei falschem Ergebnis?</p> <p class='answer'> Nein </p> <p>Spielbar</p> <p class='answer'> von 23.09.2025, 00:00 bis 30.09.2025, 00:00 </p>
<p>Erstellt von</p> <p class='answer'> Lehrkraft </p>
<label><input type="radio" name="content_type" value="477" id="c"> <span style='width: 320px; '> 1 Terme aufstellen </span> <span></span> <span><em>richtig: 1</em></span> <span><em>Ziel: 2</em></span> <span><em><strong>fehlend: 1</strong></em></span></label>`), {
  title: 'Terme & mehr', penalty: 'Nein', playable: 'von 23.09.2025, 00:00 bis 30.09.2025, 00:00',
  types: [{ id: 477, name: '1 Terme aufstellen', counted: true, correct: 1, goal: 2, missing: 1 }],
});
assert.deepEqual(parseTask(`<h2 class="aufgabe">Aufgabe:</h2> <h3 class='typ'>Typ: Terme vereinfachen (einfach)</h3> <div></div>
<div class='exercise_question'><p>Vereinfache: <math><mn>3</mn><mi>a</mi></math></p><p class="comment">(nur verrechnen)</p></div>
<div class='exercise_form'> <form name="eingabe_form" method="post" action="/edu_randomtasks/check" onsubmit="return (typeof f != 'function' || f(this))"><div class="term_form"><input type='text' name='term' id='term_input'></div>
<input type="hidden" name="rsid" value=""><input type="hidden" name="_csrfToken" value="T"><div class="submit"><input type="submit" name="submit_button" value="lösen"></div><input type="hidden" name="no_wertung" id="no_wertung" value="0"></form></div>`), {
  type: 'Terme vereinfachen (einfach)',
  points: null,
  questionHtml: '<p>Vereinfache: <math><mn>3</mn><mi>a</mi></math></p><p class="comment">(nur verrechnen)</p>',
  answer: {
    action: '/edu_randomtasks/check',
    fields: [{ name: 'term', type: 'text' }, { name: 'rsid', type: 'hidden' }, { name: 'no_wertung', type: 'hidden' }],
    hidden: { rsid: '', _csrfToken: 'T', no_wertung: '0' },
    // no CSRF token, no hidden fields, no submit button in what reaches the browser
    html: `<div class="term_form"><input type='text' name='term' id='term_input'></div>\n<div class="submit"></div>`,
  },
});
// a type name carrying the "not counted" icon
{
  const b = parseBattle(`<h2>Mathebattle "S" starten</h2><input type="radio" name="content_type" value="573" id="content-type-573"> <span style='width: 320px; '> 1 <img src="/img/icons/no_p16.png" title="Diese Aufgaben werden nicht gewertet" alt=""> 1. Strahlensatz (gleiche Seite) </span> <span></span> <span><em>richtig: 4</em></span> <span><em>Ziel: 4</em></span> <span><em><strong>fehlend: 0</strong></em></span>`);
  assert.equal(b.types[0].name, '1 1. Strahlensatz (gleiche Seite)');
  assert.equal(b.types[0].counted, false);
}
// a fraction task: selects count as fields, the form html is passed on, the diagram stays in the raw question
{
  const t = parseTask(`<h3 class='typ'>Typ: Bruch</h3><div class='exercise_question'><div id="c_div"><canvas id="c" width="300" height="300"></canvas></div><script>drawKosy(1)</script><p>Text</p></div> <div class='exercise_form'> <form name="eingabe_form" method="post" action="/edu_randomtasks/check"><div class="flexed"><select name="vorz"><option value="1">+</option></select><div style="border-bottom: 1px solid"><input type="text" name="zaehler"></div><input type='text' name='nenner'></div><input type="hidden" name="rsid" value="x"><input type="submit" name="submit_button" value="lösen"></form></div>`);
  assert.deepEqual(t.answer.fields, [{ name: 'vorz', type: 'select' }, { name: 'zaehler', type: 'text' }, { name: 'nenner', type: 'text' }, { name: 'rsid', type: 'hidden' }]);
  assert.ok(t.answer.html.includes('border-bottom'));
  assert.ok(t.questionHtml.includes('<canvas') && t.questionHtml.includes('drawKosy'));
}

// training task: hidden fields travel sealed, never readable by the browser
{
  const r = await call('/api/training/478', { headers: { 'x-session': session } });
  const { task } = await r.json();
  assert.ok(task.answer.ticket && !task.answer.hidden && !JSON.stringify(task).includes('SECRET'));
  // answer: only the task's own visible fields go out, plus the sealed hidden ones
  const c = await call('/api/check', { method: 'POST', headers: { 'x-session': session }, body: JSON.stringify({ ticket: task.answer.ticket, fields: { term: '2a', rsid: 'evil', extra: 'x' } }) });
  const sent = new URLSearchParams(seen.find(x => x.url.endsWith('/edu_randomtasks/check')).body);
  assert.equal(sent.get('term'), '2a'); assert.equal(sent.get('rsid'), 'R1'); assert.equal(sent.get('_csrfToken'), 'SECRET'); assert.equal(sent.get('extra'), null);
  const res = await c.json();
  assert.equal(res.result.verdict, 'wrong'); assert.equal(res.result.messageHtml, '<h4>Lösung:</h4><p>x</p>'); assert.equal(res.next, null);
  // AI: the task text comes from the ticket; without a key it says so
  const ex = b => call('/api/explain', { method: 'POST', headers: { 'x-session': session }, body: JSON.stringify(b) });
  assert.equal((await ex({ ticket: task.answer.ticket })).status, 503);
  env.DEEPSEEK_API_KEY = 'k';
  assert.equal((await (await ex({ ticket: task.answer.ticket, image: 'data:image/png;base64,AAAA' })).json()).text, '1. Schritt\nErgebnis: 2a');
  const ai = seen.findLast(x => x.ai).ai.messages[1].content;
  assert.ok(ai[0].text.includes('<p>Q</p>') && ai[0].text.includes('[Feld term]') && ai[1].image_url.url.startsWith('data:image/png'));
  assert.equal((await ex({ ticket: 'a.b' })).status, 502);
  // a forged ticket is refused
  assert.equal((await call('/api/check', { method: 'POST', headers: { 'x-session': session }, body: JSON.stringify({ ticket: 'a.b', fields: {} }) })).status, 502);
}
assert.deepEqual(parseStats(`<div id='EduBattleStat'> <h3>x</h3> <div class='fleft'>Versuche:</div><div class='fright'>26</div> <div class='fleft'>davon richtig:</div><div class='fright'> 12</div> <div class='fleft'>davon falsch:</div><div class='fright'> 14</div> <div class='fleft'><strong>Punkte:</strong></div><div class='fright'><strong>30</strong></div> <div class='fleft'></div><div class='fright'><strong><em><a href="#">mehr</a>`), { tries: 26, right: 12, wrong: 14, points: 30 });
assert.equal(parseResult(`<h2>Richtig !</h2> <div id='response'><p>a</p><div class="right buttons"><a href="/x">n</a></div></div>`).verdict, 'right');
assert.equal(parseTask(`<h2>Aufgabe: (2 Punkte)</h2>`).points, 2);
assert.equal(parseResult(`<h2>Richtig !</h2> <div id='response'><h4>Lösung:</h4><p>a</p> </div> </div> <div id="footer"><p>x</p></div>`).messageHtml, '<h4>Lösung:</h4><p>a</p>');

// ---- accounts: a real SQLite behind a D1-shaped shim, fake Google, Discord and Resend ----
{
  const { DatabaseSync } = await import('node:sqlite');
  const { readFileSync } = await import('node:fs');
  const db = new DatabaseSync(':memory:');
  for (const m of ['0001_accounts', '0002_stats', '0003_presence_user', '0004_tickets', '0005_mails_seen']) db.exec(readFileSync(new URL(`../migrations/${m}.sql`, import.meta.url), 'utf8'));
  const stmt = (sql, args = []) => ({
    bind: (...a) => stmt(sql, a),
    first: async col => { const r = db.prepare(sql).get(...args); return col ? r?.[col] ?? null : r ?? null; },
    all: async () => ({ results: db.prepare(sql).all(...args) }),
    run: async () => db.prepare(sql).run(...args),
  });
  env.DB = { prepare: sql => stmt(sql), batch: async list => { db.exec('BEGIN'); try { for (const s of list) await s.run(); db.exec('COMMIT'); } catch (e) { db.exec('ROLLBACK'); throw e; } } };
  env.CRED_KEY = Buffer.alloc(32, 9).toString('base64');
  Object.assign(env, { GOOGLE_ID: 'gid', GOOGLE_SECRET: 'gs', DISCORD_ID: 'did', DISCORD_SECRET: 'ds', MAIL_FROM: 'MathePeace <login@x>' });

  let discordUser = { id: 'd1', email: 'a@x.de', verified: false }, mail = null, dc = [], chans = 0, raws = {}, failPost = false, turnstileAction = 'login';
  const mb = globalThis.fetch;
  globalThis.fetch = async (url, init = {}) => {
    if (url === 'https://oauth2.googleapis.com/token') return Response.json({ access_token: new URLSearchParams(init.body).get('code') === 'good' ? 'g' : undefined });
    if (url.startsWith('https://openidconnect.googleapis.com')) return Response.json({ sub: 'g1', email: 'A@x.de', email_verified: true });
    if (url === 'https://discord.com/api/oauth2/token') return Response.json({ access_token: 'd' });
    if (url === 'https://discord.com/api/users/@me') return Response.json(discordUser);
    if (url === 'https://api.resend.com/emails') { mail = JSON.parse(init.body); return Response.json({ id: 'm1' }); }
    if (url.startsWith('https://api.resend.com/emails/receiving/')) return Response.json({ raw: { download_url: 'https://raw/' + url.split('/').pop() } });
    if (url.startsWith('https://raw/')) return new Response(raws[url.slice(12)]);
    if (url.includes('/guilds/down/') || (failPost && url.endsWith('/messages'))) return new Response('down', { status: 503 });
    if (url.startsWith('https://discord.com/api/v10/')) {
      const body = init.body instanceof FormData ? { ...JSON.parse(init.body.get('payload_json')), files: init.body.getAll('files[0]').length } : init.body && JSON.parse(init.body);
      dc.push({ path: url.slice(27), method: init.method, body });
      if (url.endsWith('/users/@me/guilds')) return Response.json([{ id: 'g', name: 'MathePeace' }]);
      return Response.json(url.endsWith('/channels') ? { id: 'ch' + ++chans } : {});
    }
    if (url === 'https://challenges.cloudflare.com/turnstile/v0/siteverify') {
      const b = JSON.parse(init.body);
      return Response.json(b.secret === 'ts' && b.response === 'mensch' ? { success: true, hostname: 'x', action: b.response === 'mensch' ? turnstileAction : '' } : { success: false });
    }
    return mb(url, init);
  };
  const mp = r => r.headers.getSetCookie().find(c => c.startsWith('mp='))?.split(';')[0];
  const oauth = async (p, code = 'good', badState = false) => {
    const s = await call(`/auth/${p}`);
    const state = new URL(s.headers.get('location')).searchParams.get('state');
    const jar = s.headers.getSetCookie().find(c => c.startsWith('mp_state=')).split(';')[0];
    return call(`/auth/${p}/callback?code=${code}&state=${badState ? 'x' : state}`, { headers: { cookie: jar } });
  };
  const me = c => call('/api/me', { headers: { cookie: c } });

  assert.match((await oauth('google', 'good', true)).headers.get('location'), /fehler=login/, 'state must match');
  let r = await oauth('google');
  assert.equal(r.headers.get('location'), '/app/');
  const g = mp(r);
  assert.deepEqual(await (await me(g)).json(), { email: 'a@x.de', providers: ['google'], accounts: [], stats: { ai_right: 0, ai_wrong: 0, human_right: 0, human_wrong: 0 } });
  assert.equal((await me('mp=a.b')).status, 401);

  // unverified Discord e-mail: refused, nothing linked
  assert.match((await oauth('discord')).headers.get('location'), /fehler=unbestaetigt-discord/);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM identities').get().n, 1);
  // verified: same account, then Discord stays linked even with another e-mail there
  discordUser = { ...discordUser, verified: true };
  const d = mp(await oauth('discord'));
  discordUser = { id: 'd1', email: 'neu@x.de', verified: true };
  const d2 = mp(await oauth('discord'));
  for (const c of [d, d2]) assert.equal((await (await me(c)).json()).email, 'a@x.de');
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM users').get().n, 1);

  // e-mail link
  const mailTo = (e, turnstile = 'mensch') => call('/api/mail', { method: 'POST', body: JSON.stringify({ email: e, turnstile }) });
  // Turnstile: no secret, no token, a wrong token or a token for another form: no mail
  assert.equal((await mailTo('a@x.de')).status, 503);
  env.TURNSTILE_SECRET = 'ts';
  assert.equal((await mailTo('a@x.de', null)).status, 403);
  assert.equal((await mailTo('a@x.de', 'bot')).status, 403);
  turnstileAction = 'kontakt';
  assert.equal((await mailTo('a@x.de')).status, 403);
  turnstileAction = 'login';
  assert.equal(mail, null);
  assert.equal((await mailTo('a@x.de')).status, 503);
  env.RESEND_KEY = 'rk';
  assert.equal((await mailTo('kein-at')).status, 400);
  r = await mailTo(' A@X.de ');
  assert.equal(r.status, 200);
  assert.deepEqual(mail.to, ['a@x.de']);
  const asked = r.headers.getSetCookie().find(c => c.startsWith('mp_mail=')).split(';')[0];
  const link = new URL(mail.text.match(/https:\/\/x\/auth\/email\?t=\S+/)[0]);
  // opened in another browser: no login, a page with the code instead
  r = await call(link.pathname + link.search);
  assert.equal(r.status, 200);
  assert.equal(mp(r), undefined);
  const code = (await r.text()).match(/class="code"[^>]*>(\d{3}) (\d{3})</).slice(1).join('');
  const typed = (c, jar = asked) => call('/api/mail/code', { method: 'POST', headers: jar ? { cookie: jar } : {}, body: JSON.stringify({ code: c }) });
  assert.equal((await typed(code, null)).status, 410);
  assert.equal((await typed(String((Number(code) + 1) % 1e6).padStart(6, '0'))).status, 400);
  assert.equal((await typed('12345')).status, 400);
  // a second request gets its own code, so the first code does not open it
  const asked2 = (await mailTo('a@x.de')).headers.getSetCookie().find(c => c.startsWith('mp_mail=')).split(';')[0];
  assert.equal((await typed(code, asked2)).status, 400);
  const c = mp(await typed(code.slice(0, 3) + ' ' + code.slice(3)));
  assert.deepEqual((await (await me(c)).json()).providers, ['discord', 'email', 'google']);
  // opened in the browser that asked: signed in right away
  r = await call(link.pathname + link.search, { headers: { cookie: asked } });
  assert.equal(r.headers.get('location'), '/app/');
  const e = mp(r);
  assert.deepEqual((await (await me(e)).json()).providers, ['discord', 'email', 'google']);
  assert.match((await call('/auth/email?t=a.b')).headers.get('location'), /fehler=link/);
  // a session token is no login link and the other way round
  assert.match((await call('/auth/email?t=' + encodeURIComponent(g.slice(3)))).headers.get('location'), /fehler=link/);
  assert.equal((await me('mp=' + link.searchParams.get('t'))).status, 401);

  // contact form: needs its own Turnstile action, goes to the operator with the sender as reply-to
  const kontakt = b => call('/api/kontakt', { method: 'POST', body: JSON.stringify(b) });
  mail = null;
  assert.equal((await kontakt({ email: 'c@x.de', nachricht: 'Hallo du', turnstile: 'mensch' })).status, 403);
  turnstileAction = 'kontakt';
  assert.equal((await kontakt({ email: 'c@x.de', nachricht: 'Hallo du', turnstile: 'bot' })).status, 403);
  assert.equal((await kontakt({ email: 'c@x.de', nachricht: 'Hallo du', website: 'spam' })).status, 200);
  assert.equal(mail, null);
  assert.equal((await kontakt({ email: 'c@x.de', nachricht: 'Hallo du', turnstile: 'mensch' })).status, 200);
  assert.equal(mail.reply_to, 'c@x.de');
  assert.match(mail.text, /Hallo du/);
  turnstileAction = 'login';

  // ---- support tickets: Discord channels, mail in and out ----
  {
    Object.assign(env, { DISCORD_BOT_TOKEN: 'bt', TICKET_GUILD: 'g', TICKET_CATEGORY: 'cat', TICKET_ROLE: 'team', DISCORD_APP_ID: 'app', SUPPORT_MAIL: 'support@x', RELAY_SECRET: 'rs' });
    turnstileAction = 'kontakt';
    mail = null;
    // contact form: a ticket channel only the team sees, no operator mail
    assert.equal((await kontakt({ email: 'C@x.de', nachricht: 'Hilfe bitte', turnstile: 'mensch' })).status, 200);
    turnstileAction = 'login';
    assert.equal(mail, null);
    const made = dc.find(c => c.path === '/guilds/g/channels');
    assert.equal(made.body.name, 'ticket-0001');
    assert.deepEqual(made.body.permission_overwrites.map(o => o.id), ['g', 'app', 'team']);
    const ch = db.prepare('SELECT channel FROM tickets WHERE id = 1').get().channel;
    assert.match(dc.at(-1).body.content, /c@x\.de[\s\S]*Hilfe bitte/);

    // team writes in the channel: out by mail, notes with // and repeats stay in
    const relay = (b, key = 'rs') => call('/discord/relay', { method: 'POST', headers: { authorization: `Bearer ${key}` }, body: JSON.stringify({ channel: ch, author: 'Felix', ...b }) });
    assert.equal((await relay({ id: '10', content: 'x' }, 'wrong')).status, 401);
    assert.equal((await (await relay({ id: '10', content: 'Hast du es neu geladen?' })).json()).sent, true);
    assert.deepEqual(mail.to, ['c@x.de']);
    assert.equal(mail.reply_to, 'support@x');
    assert.match(mail.subject, /^\[Ticket #1\] Kontaktformular$/);
    assert.match(mail.text, /neu geladen\?[\s\S]*Felix/);
    mail = null;
    assert.equal((await (await relay({ id: '10', content: 'nochmal' })).json()).sent, false, 'same message twice');
    assert.equal((await (await relay({ id: '11', content: '// intern' })).json()).sent, false);
    assert.equal(mail, null);
    assert.deepEqual(await (await call('/discord/relay', { headers: { authorization: 'Bearer rs' } })).json(), [{ channel: ch, after: '11' }]);

    // mail in, by Resend webhook: a reply lands in its channel without the quote, anything else opens a new ticket
    env.RESEND_WEBHOOK_SECRET = 'whsec_' + Buffer.from('hook-secret').toString('base64');
    const hookKey = await crypto.subtle.importKey('raw', Buffer.from('hook-secret'), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
    const hook = async (raw, { to = 'support@x', sign = true, type = 'email.received', id = 'e' + Object.keys(raws).length } = {}) => {
      raws[id] = raw;
      const body = JSON.stringify({ type, data: { email_id: id, to: [to] } }), ts = String(Math.floor(Date.now() / 1000));
      const sig = Buffer.from(await crypto.subtle.sign('HMAC', hookKey, new TextEncoder().encode(`msg1.${ts}.${body}`))).toString('base64');
      return call('/resend/webhook', { method: 'POST', body, headers: { 'svix-id': 'msg1', 'svix-timestamp': ts, 'svix-signature': `v1,${sign ? sig : 'AAAA'}` } });
    };
    const mime = (from, subject, text, extra = '') => `From: ${from}\r\nTo: support@x\r\nSubject: ${subject}\r\nMessage-ID: <m${dc.length}@x>\r\n${extra ? `Auto-Submitted: ${extra}\r\n` : ''}Content-Type: text/plain; charset=utf-8\r\n\r\n${text}`;
    dc.length = 0;
    assert.equal((await hook(mime('c@x.de', 'x', 'y'), { sign: false })).status, 401);
    assert.equal((await hook(mime('c@x.de', 'x', 'y'), { to: 'andere@x' })).status, 200);
    assert.equal(dc.length, 0, 'other addresses of the domain are not tickets');
    assert.equal((await hook(mime('c@x.de', 'Re: [Ticket #1] Kontaktformular', 'Ja, klappt jetzt.\r\n\r\nAm Mi., 17. Dez. 2026 um 22:10 schrieb MathePeace:\r\n> Hast du es neu geladen?'))).status, 200);
    assert.deepEqual(dc.map(c => c.path), [`/channels/${ch}/messages`]);
    assert.match(dc[0].body.content, /Ja, klappt jetzt\.$/);
    assert.ok(!dc[0].body.content.includes('neu geladen'));
    await hook(mime('fremd@x.de', 'Re: [Ticket #1] Kontaktformular', 'Ich bin nicht c'));
    await hook(mime('d@x.de', 'AW: Frage zum Login', 'Wie geht das?'));
    assert.deepEqual(db.prepare('SELECT email, subject FROM tickets WHERE id > 1').all().map(r => ({ ...r })), [{ email: 'fremd@x.de', subject: '[Ticket #1] Kontaktformular' }, { email: 'd@x.de', subject: 'Frage zum Login' }]);
    // attachments (screenshots) travel along as files
    assert.equal((await hook('From: e@x.de\r\nSubject: Bild\r\nContent-Type: multipart/mixed; boundary=B\r\n\r\n--B\r\nContent-Type: text/plain\r\n\r\nSiehe Bild\r\n--B\r\nContent-Type: image/png\r\nContent-Disposition: attachment; filename=a.png\r\nContent-Transfer-Encoding: base64\r\n\r\niVBORw0KGgo=\r\n--B--\r\n')).status, 200);
    assert.equal(dc.at(-1).body.files, 1);
    const n = dc.length;
    await hook(mime('d@x.de', 'Abwesend', 'Bin im Urlaub', 'auto-replied'));
    assert.equal(dc.length, n, 'auto-replies are dropped');
    // Discord down: 500, so Resend delivers the mail again later
    env.TICKET_GUILD = 'down';
    assert.equal((await hook(mime('f@x.de', 'Neu', 'Hallo'), { id: 'again' })).status, 500);
    env.TICKET_GUILD = 'g';
    // channel made but its first message failed: no empty channel and no ticket stay behind
    failPost = true; dc.length = 0;
    assert.equal((await hook(mime('f@x.de', 'Neu', 'Hallo'), { id: 'again' })).status, 500);
    failPost = false;
    assert.ok(dc.some(c => c.method === 'DELETE' && c.path.startsWith('/channels/ch')));
    const before = db.prepare('SELECT COUNT(*) AS n FROM tickets').get().n;
    // the retry after the failures makes the ticket, every later delivery of the same mail is ignored
    assert.equal((await hook(mime('f@x.de', 'Neu', 'Hallo'), { id: 'again' })).status, 200);
    assert.equal((await hook(mime('f@x.de', 'Neu', 'Hallo'), { id: 'again' })).status, 200);
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM tickets').get().n, before + 1, 'one mail, one ticket');
    // another run still working on a mail: Resend is asked to come back; a stale claim is taken over
    db.prepare('INSERT INTO mails_seen (email_id, at) VALUES (?, ?)').run('busy', Date.now());
    assert.equal((await hook(mime('g@x.de', 'B', 'x'), { id: 'busy' })).status, 409);
    db.prepare('UPDATE mails_seen SET at = 0 WHERE email_id = ?').run('busy');
    assert.equal((await hook(mime('g@x.de', 'B', 'x'), { id: 'busy' })).status, 200);

    // Discord buttons: only signed requests; open once per user; close locks the opener out
    const kp = await crypto.subtle.generateKey({ name: 'Ed25519' }, true, ['sign', 'verify']);
    env.DISCORD_PUBLIC_KEY = Buffer.from(await crypto.subtle.exportKey('raw', kp.publicKey)).toString('hex');
    const waits = [];
    const interact = async (b, sign = true) => {
      const body = JSON.stringify(b), ts = '1700000000';
      const sig = Buffer.from(await crypto.subtle.sign('Ed25519', kp.privateKey, new TextEncoder().encode(ts + body))).toString('hex');
      const r = await worker.fetch(new Request('https://x/discord/interactions', { method: 'POST', body, headers: { 'x-signature-ed25519': sign ? sig : '00'.repeat(64), 'x-signature-timestamp': ts } }), env, { waitUntil: p => waits.push(p) });
      await Promise.all(waits.splice(0));
      return r;
    };
    assert.equal((await interact({ type: 1 }, false)).status, 401);
    assert.deepEqual(await (await interact({ type: 1 })).json(), { type: 1 });
    env.TICKET_OPENER = 'opener';
    const press = (id, channel_id, roles = ['opener']) => interact({ type: 3, application_id: 'app', token: 'tok', channel_id, member: { user: { id: 'u7' }, roles }, data: { custom_id: id } });
    assert.match((await (await press('ticket:open', undefined, [])).json()).data.content, /keine Tickets/);
    dc.length = 0;
    assert.equal((await (await press('ticket:open')).json()).type, 5);
    const own = dc.find(c => c.path === '/guilds/g/channels');
    assert.deepEqual(own.body.permission_overwrites.at(-1), { id: 'u7', type: 1, allow: '101376' });
    assert.match(dc.at(-1).body.content, /Dein Ticket ist offen: <#ch\d+>/);
    const userCh = dc.at(-1).body.content.match(/<#(ch\d+)>/)[1];
    await press('ticket:open');
    assert.match(dc.at(-1).body.content, /schon ein offenes Ticket/);
    await press('ticket:close', userCh);
    assert.ok(dc.some(c => c.method === 'PATCH' && c.path === `/channels/${userCh}` && c.body.permission_overwrites.length === 3));
    assert.match(dc.at(-1).body.content, /geschlossen/);
    await press('ticket:open');
    assert.match(dc.at(-1).body.content, /Dein Ticket ist offen/, 'a new one after closing');
    // the cron sweep deletes closed channels after 30 seconds, not before
    dc.length = 0;
    await worker.scheduled({}, env, { waitUntil: p => waits.push(p) }); await Promise.all(waits.splice(0));
    assert.ok(!dc.some(c => c.method === 'DELETE'), 'too early');
    db.prepare('UPDATE tickets SET closed_at = 1 WHERE closed_at IS NOT NULL').run();
    await worker.scheduled({}, env, { waitUntil: p => waits.push(p) }); await Promise.all(waits.splice(0));
    assert.ok(dc.some(c => c.method === 'DELETE' && c.path === `/channels/${userCh}`));
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM tickets WHERE closed_at IS NOT NULL').get().n, 0);

    // one-time setup: category and support channel only the opener role can see, with the button
    const setup = key => call('/discord/setup', { method: 'POST', headers: { authorization: `Bearer ${key}` } });
    assert.equal((await setup('wrong')).status, 401);
    assert.equal((await setup('rs')).status, 409, 'TICKET_CATEGORY is set already');
    delete env.TICKET_CATEGORY;
    dc.length = 0;
    const ids = await (await setup('rs')).json();
    assert.equal(ids.TICKET_GUILD, 'g');
    assert.equal(dc[2].body.parent_id, ids.TICKET_CATEGORY);
    assert.deepEqual(dc[2].body.permission_overwrites.at(-1), { id: 'opener', type: 0, allow: '66560', deny: '2048' });
    assert.equal(dc[3].body.components[0].components[0].custom_id, 'ticket:open');
    delete env.DISCORD_BOT_TOKEN;
  }

  // Mathebattle logins: only working ones are stored, never readable in the database
  const add = (c, b) => call('/api/accounts', { method: 'POST', headers: { cookie: c }, body: JSON.stringify(b) });
  assert.equal((await add(g, { username: 'schueler1', password: 'wrong' })).status, 401);
  r = await add(g, { username: 'schueler1', password: 'right' });
  const acc = await r.json();
  assert.ok(acc.id && acc.session && acc.username === 'schueler1' && !JSON.stringify(acc).includes('right'));
  assert.equal((await add(g, { username: 'schueler2', password: 'right' })).status, 409); // one Mathebattle account per user
  const row = db.prepare('SELECT secret FROM mb_accounts').get();
  assert.ok(!row.secret.includes('right') && !row.secret.includes('schueler1'));
  assert.deepEqual((await (await me(d)).json()).accounts, [{ id: acc.id, username: 'schueler1' }]);
  seen.length = 0;
  r = await call(`/api/accounts/${acc.id}/login`, { method: 'POST', headers: { cookie: e } });
  assert.equal(r.status, 200);
  assert.equal(new URLSearchParams(seen.find(s => s.method === 'POST').body).get('password'), 'right');

  // another user can neither use the account nor open its sealed secret in a row of their own
  discordUser = { id: 'd9', email: 'b@x.de', verified: true };
  const other = mp(await oauth('discord'));
  assert.equal((await call(`/api/accounts/${acc.id}/login`, { method: 'POST', headers: { cookie: other } })).status, 404);
  assert.equal((await call(`/api/accounts/${acc.id}`, { method: 'DELETE', headers: { cookie: other } })).status, 404);
  const otherId = db.prepare('SELECT id FROM users WHERE email = ?').get('b@x.de').id, copy = crypto.randomUUID();
  db.prepare('INSERT INTO mb_accounts VALUES (?, ?, ?, 0)').run(copy, otherId, row.secret);
  assert.equal((await call(`/api/accounts/${copy}/login`, { method: 'POST', headers: { cookie: other } })).status, 502);

  // statistics: every verdict counts for everyone and for the signed-in user, AI and human apart
  const ticket = (await (await call('/api/training/478', { headers: { 'x-session': session } })).json()).task.answer.ticket;
  const check = (c, ai) => call('/api/check', { method: 'POST', headers: { 'x-session': session, cookie: c }, body: JSON.stringify({ ticket, fields: { term: '1' }, ai }) });
  for (const [c, ai] of [[g, true], [g, false], ['', true], [g, 'yes']]) assert.equal((await check(c, ai)).status, 200);
  const ping = c => call('/api/stats?id=' + crypto.randomUUID(), { headers: { cookie: c } }).then(r => r.json());
  await ping(g); await ping(g); await ping(''); // two tabs of one user and a visitor
  assert.deepEqual({ ...await ping('') }, { users: 2, online: 1, offline: 1, ai_right: 0, ai_wrong: 2, human_right: 0, human_wrong: 2 });
  assert.deepEqual((await (await me(g)).json()).stats, { ai_right: 0, ai_wrong: 1, human_right: 0, human_wrong: 2 });
  await call('/api/stats?id=../../x'); // not an id: not stored
  db.prepare('UPDATE presence SET seen = 0').run();
  assert.equal((await (await call('/api/stats')).json()).online, 0, 'gone after two minutes');

  // deleting the account removes everything and ends every session
  assert.equal((await call('/api/me', { method: 'DELETE', headers: { cookie: g } })).status, 200);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM counters WHERE scope != ''").get().n, 0, 'own statistics go with the account');
  for (const c of [g, d, e]) assert.equal((await me(c)).status, 401);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM mb_accounts WHERE user_id != ?').get(otherId).n, 0);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM identities WHERE user_id != ?').get(otherId).n, 0);
  globalThis.fetch = mb;
}
console.log('selftest ok');

// Kahoot's token challenge: our decoder must give what running Kahoot's JS gives (shape as kahoot.it sends it)
{
  const { solve } = await import('../src/kahoot.js');
  const ch = `decode.call(this, 'kq3Bz0pLm9QwXr'); function decode(message) {var offset = (25\t*\t40 + 52) * 91 - 7; if(\tthis .angular.isObject(offset)) console.log("Offset derived as: {", offset, "}"); return  _.replace(message,/./g, function(char, position) {return String.fromCharCode((((char.charCodeAt(0)*position)+ offset ) % 77) + 48);});}`;
  const run = Function('var _ = { replace: (s, a, b) => s.replace(a, b) }; this.angular = { isObject: () => false }; return ' + ch.replace(/this \./g, 'this.')).call({});
  assert.equal(solve(ch), run, 'kahoot challenge');
  assert.throws(() => solve(ch.replace('* 91', '* alert(1)')), /challenge/);
}
console.log('kahoot ok');
