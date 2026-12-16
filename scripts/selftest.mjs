// Offline self-check of the worker against a fake mathebattle.de. Run: node scripts/selftest.mjs
import assert from 'node:assert/strict';
import worker from '../src/index.js';
import { parseBattles, parseBattle, parseTask, parseStats, parseResult } from '../src/mathebattle.js';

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
console.log('selftest ok');
