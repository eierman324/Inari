// Talks to mathebattle.de like its own login form does. Never stores or logs the password.
const BASE = 'https://mathebattle.de';
const UA = 'Mozilla/5.0 (MathePeace)';

// Collect "name=value" pairs from Set-Cookie headers into one Cookie header.
function mergeCookies(jar, res) {
  for (const c of res.headers.getSetCookie()) {
    const [pair] = c.split(';');
    const i = pair.indexOf('=');
    jar[pair.slice(0, i).trim()] = pair.slice(i + 1).trim();
  }
  return jar;
}
const cookieHeader = jar => Object.entries(jar).map(([k, v]) => `${k}=${v}`).join('; ');

// Returns the session cookies on success, throws on wrong credentials.
export async function login(username, password) {
  const jar = {};
  const page = await fetch(`${BASE}/users/login`, { headers: { 'user-agent': UA }, redirect: 'manual' });
  mergeCookies(jar, page);
  const token = (await page.text()).match(/name="_csrfToken"[^>]*value="([^"]+)"/)?.[1];
  if (!token) throw new Error('login page changed: no CSRF token');

  const body = new URLSearchParams({ _csrfToken: token, username, password, visible: '0' });
  const res = await fetch(`${BASE}/users/login`, {
    method: 'POST',
    headers: { 'user-agent': UA, 'content-type': 'application/x-www-form-urlencoded', cookie: cookieHeader(jar), referer: `${BASE}/users/login` },
    body, redirect: 'manual',
  });
  mergeCookies(jar, res);
  const to = res.headers.get('location') || '';
  // CakePHP answers a good login with a redirect away from the login page.
  if (res.status !== 302 || to.includes('/users/login')) throw new Error('login failed');
  return { cookies: jar, landing: to };
}

// GET a page of the logged-in session.
export async function get(cookies, path) {
  if (!/^\/(?!\/)/.test(path)) throw new Error('bad path');
  const res = await fetch(BASE + path, { headers: { 'user-agent': UA, cookie: cookieHeader(cookies) }, redirect: 'manual', signal: AbortSignal.timeout(20_000) });
  mergeCookies(cookies, res);
  return { status: res.status, location: res.headers.get('location'), html: await res.text() };
}

// The only POSTs MathePeace sends, each started by the user: start a battle round, check one answer, preview a term.
const POSTS = /^\/(edu_battles\/play\/\d+|edu_battles\/check\/\d+|edu_randomtasks\/check|edu_randomtasks\/show_term)$/;
export async function post(cookies, path, form, headers = {}) {
  if (!POSTS.test(path)) throw new Error('bad path');
  const res = await fetch(BASE + path, {
    method: 'POST', redirect: 'manual', body: new URLSearchParams(form), signal: AbortSignal.timeout(20_000),
    headers: { 'user-agent': UA, cookie: cookieHeader(cookies), 'content-type': 'application/x-www-form-urlencoded', referer: BASE + '/', ...headers },
  });
  mergeCookies(cookies, res);
  const loc = res.headers.get('location');
  // Mathebattle answers a form with a redirect to the result page
  if (res.status >= 300 && res.status < 400 && loc) return get(cookies, loc.replace(BASE, ''));
  return { status: res.status, location: loc, html: await res.text() };
}

const unescape1 = s => s.replace(/&quot;/g, '"').replace(/&#039;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
// Some names come escaped twice (&amp;quot;).
const unescape = s => unescape1(unescape1(s)).replace(/\s+/g, ' ').trim();

// The battle list on "/": one link per battle under a course heading; group battles
// (battle_box_sub) have no end date. The teacher's name in the heading is left out on purpose.
export function parseBattles(html) {
  const out = [];
  let course = '';
  const parts = html.split(/(?=<h3 class='hl_kurs'>|<a href="\/edu_battles\/start\/)/);
  for (const part of parts) {
    const c = part.match(/^<h3 class='hl_kurs'><em>Kurs: <\/em>([^(<]*)/);
    if (c) { course = unescape(c[1]); continue; }
    const b = part.match(/^<a href="\/edu_battles\/start\/(\d+)">([^<]*)<\/a>/);
    if (!b) continue;
    const end = part.match(/<div class='end_date'>Ende: ([^<]*)<\/div>/)?.[1].trim() ?? null;
    out.push({ id: Number(b[1]), name: unescape(b[2]), end, course, group: !end });
  }
  // Mathebattle cuts long names ("Training: 9.3 Check-in "Potenz- + Ex..."); a training made from a
  // diagnosis test has the test's whole name further down the page, so take it from there
  const diags = [...html.matchAll(/<a href="\/edu_diagnoses\/start\/\d+">([^<]*)<\/a>/g)].map(m => unescape(m[1]));
  for (const b of out) {
    const cut = b.name.match(/^(.*?)\.\.\.$/)?.[1];
    if (!cut) continue;
    const [, pre = '', rest] = cut.match(/^((?:Training: )?)([\s\S]*)$/);
    const full = diags.find(d => d.startsWith(rest));
    if (full) b.name = pre + full;
  }
  return out;
}

// A battle's start page (/edu_battles/start/:id): settings and task types with progress.
// "Erstellt von" (the teacher's name) is left out on purpose.
export function parseBattle(html) {
  const title = unescape(html.match(/<h2>Mathebattle "([\s\S]*?)" starten<\/h2>/)?.[1] ?? '');
  const answers = {};
  for (const m of html.matchAll(/<p>([^<]+)<\/p>\s*<p class='answer'>\s*([\s\S]*?)\s*<\/p>/g)) answers[unescape(m[1])] = unescape(m[2]);
  const types = [...html.matchAll(/name="content_type" value="(\d+)"[\s\S]*?<span[^>]*>\s*([\s\S]*?)\s*<\/span>[\s\S]*?richtig: (\d+)[\s\S]*?Ziel: (\d+)[\s\S]*?fehlend: (\d+)/g)]
    .map(m => ({
      id: Number(m[1]),
      // the name may carry an icon: no_p16 = "not counted, goal already met while other types still miss answers"
      name: unescape(m[2].replace(/<[^>]*>/g, ' ')),
      counted: !m[2].includes('no_p16'),
      correct: Number(m[3]), goal: Number(m[4]), missing: Number(m[5]),
    }));
  return {
    title,
    penalty: answers['Abzug bei falschem Ergebnis?'] ?? null,
    playable: answers['Spielbar'] ?? null,
    types,
  };
}

// A task page (training_show, later the battle play page).
// questionHtml: the raw task (text with MathML, and for diagram tasks canvas + scripts).
// answer.html: the raw answer form; fields: its named inputs and selects.
// shortcut: both are passed through raw; the app sanitizes the text and runs diagrams only in a sandboxed iframe.
export function parseTask(html) {
  // Mathebattle mixes ' and " around attribute values.
  const Q = `['"]`;
  const attr = (tag, name) => tag.match(new RegExp(`\\b${name}=${Q}([^'"]*)${Q}`))?.[1];
  const type = unescape(html.match(new RegExp(`<h3 class=${Q}typ${Q}>Typ: ([\\s\\S]*?)</h3>`))?.[1] ?? '');
  const q = html.match(new RegExp(`<div class=${Q}exercise_question${Q}>([\\s\\S]*?)</div>\\s*<div class=${Q}exercise_form${Q}>`));
  const form = html.match(new RegExp(`<div class=${Q}exercise_form${Q}>\\s*(<form[^>]*>)([\\s\\S]*?)</form>`));
  const fields = form ? [...form[2].matchAll(/<(input|select)\b[^>]*>/g)]
    .map(m => ({ name: attr(m[0], 'name'), type: m[1] === 'select' ? 'select' : attr(m[0], 'type') ?? 'text' }))
    .filter(f => f.name && f.name !== '_csrfToken' && f.type !== 'submit') : [];
  const hidden = {};
  if (form) for (const m of form[2].matchAll(/<input\b[^>]*type=['"]hidden['"][^>]*>/g)) {
    const n = attr(m[0], 'name');
    if (n) hidden[n] = attr(m[0], 'value') ?? '';
  }
  const points = html.match(/<h2>Aufgabe: \((\d+) Punkte?\)<\/h2>/)?.[1];
  return {
    type,
    points: points ? Number(points) : null,
    questionHtml: q ? q[1].trim() : null,
    // hidden fields (rsid, CSRF token) and the submit button stay out of the html sent to the browser;
    // the worker seals `hidden` into a ticket that comes back with the answer
    answer: form ? { action: attr(form[1], 'action'), fields, hidden, html: form[2].replace(/<input\b[^>]*type=['"](hidden|submit)['"][^>]*>/g, '').trim() } : null,
  };
}

// The user's own battle statistics on a play page. The highscore next to it (other students' names) is left out on purpose.
export function parseStats(html) {
  const box = html.match(/<div id='EduBattleStat'>([\s\S]*?)<a href/)?.[1];
  if (!box) return null;
  const n = label => Number(box.match(new RegExp(label + `:(?:</strong>)?</div><div class='fright'>\\s*(?:<strong>)?\\s*(\\d+)`))?.[1] ?? NaN);
  return { tries: n('Versuche'), right: n('davon richtig'), wrong: n('davon falsch'), points: n('<strong>Punkte') };
}

// The page after an answer: "<h2>Leider falsch !</h2>" (or a right one) and #response with the task,
// Mathebattle's own solution and what was typed. The buttons and the rest of the page stay out.
export function parseResult(html) {
  const head = html.match(/<h2>([^<]*?)\s*!?\s*<\/h2>\s*<div id=['"]response['"]>/)?.[1]?.trim()
    ?? html.match(/<h2>((?:Richtig|Leider|Falsch|Super|Korrekt)[^<]*?)\s*!?\s*<\/h2>/i)?.[1]?.trim() ?? '';
  // the buttons row may be missing (e.g. after a right answer): then #response ends where the page footer starts
  const body = (html.match(/<div id=['"]response['"]>([\s\S]*?)<div class=["']right buttons["']>/)?.[1]
    ?? html.match(/<div id=['"]response['"]>([\s\S]*?)<div id=["']footer["']>/)?.[1]?.replace(/(\s*<\/div>)+\s*$/, ''))?.trim() || null;
  const verdict = /falsch|leider/i.test(head) ? 'wrong' : /richtig|korrekt/i.test(head) ? 'right' : null;
  const again = html.match(/<div class=["']right buttons["']>[\s\S]*?href="([^"]+)"/)?.[1] ?? null;
  return { verdict, title: head || null, messageHtml: body, again };
}
