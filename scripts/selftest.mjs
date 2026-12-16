// Offline self-check of the worker against a fake mathebattle.de. Run: node scripts/selftest.mjs
import assert from 'node:assert/strict';
import worker from '../src/index.js';
import { parseBattles } from '../src/mathebattle.js';

const seen = [];
globalThis.fetch = async (url, init = {}) => {
  seen.push({ url, method: init.method || 'GET', cookie: init.headers?.cookie, body: String(init.body ?? '') });
  if (url.endsWith('/users/login') && !init.method)
    return new Response('<input type="hidden" name="_csrfToken" value="TOK">', { headers: { 'set-cookie': 'csrfToken=c1; path=/' } });
  if (url.endsWith('/users/login')) {
    const ok = new URLSearchParams(init.body).get('password') === 'right';
    return new Response('', { status: 302, headers: { location: ok ? '/dashboard' : '/users/login', 'set-cookie': 'CAKEPHP=s1; HttpOnly' } });
  }
  return new Response('<a href="/tasks">Aufgaben</a>', { status: 200 });
};
const env = { SESSION_KEY: Buffer.alloc(32, 7).toString('base64'), ASSETS: { fetch: () => new Response('asset') } };
const call = (path, init) => worker.fetch(new Request('https://x' + path, init), env);
const post = body => call('/api/login', { method: 'POST', body: JSON.stringify(body) });

let r = await post({ username: 'u', password: 'wrong' });
assert.equal(r.status, 401);
assert.ok(!(await r.text()).includes('wrong'), 'password must not echo back');

r = await post({ username: 'u', password: 'right' });
assert.equal(r.status, 200);
const { session } = await r.json();
assert.ok(!session.includes('CAKEPHP') && !session.includes('right'), 'session is sealed');
const loginPost = seen.find(s => s.method === 'POST');
assert.equal(new URLSearchParams(loginPost.body).get('_csrfToken'), 'TOK');
assert.equal(loginPost.cookie, 'csrfToken=c1');

r = await call('/api/page?path=/tasks', { headers: { 'x-session': session } });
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
console.log('selftest ok');
