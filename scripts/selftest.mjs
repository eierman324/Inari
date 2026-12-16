// Offline self-check of the worker against a fake mathebattle.de. Run: node scripts/selftest.mjs
import assert from 'node:assert/strict';
import worker from '../src/index.js';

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
console.log('selftest ok');
