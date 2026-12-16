// Offline self-check of the worker against a fake mathebattle.de. Run: node scripts/selftest.mjs
import assert from 'node:assert/strict';
import worker from '../src/index.js';
import { parseBattles, parseBattle, parseTask } from '../src/mathebattle.js';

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
  questionHtml: '<p>Vereinfache: <math><mn>3</mn><mi>a</mi></math></p><p class="comment">(nur verrechnen)</p>',
  answer: {
    action: '/edu_randomtasks/check',
    fields: [{ name: 'term', type: 'text' }, { name: 'rsid', type: 'hidden' }, { name: 'no_wertung', type: 'hidden' }],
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
console.log('selftest ok');
