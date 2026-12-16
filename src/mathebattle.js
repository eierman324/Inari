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

// Read-only: GET a page of the logged-in session. No POST lives here on purpose.
export async function get(cookies, path) {
  if (!/^\/(?!\/)/.test(path)) throw new Error('bad path');
  const res = await fetch(BASE + path, { headers: { 'user-agent': UA, cookie: cookieHeader(cookies) }, redirect: 'manual' });
  mergeCookies(cookies, res);
  return { status: res.status, location: res.headers.get('location'), html: await res.text() };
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

// A task page (training_show, later the battle play page). The question is MathML inside
// div.exercise_question; the answer form posts to `action` with the listed fields.
// shortcut: questionHtml is passed through raw; the frontend must allowlist it before rendering.
export function parseTask(html) {
  // Mathebattle mixes ' and " around attribute values.
  const Q = `['"]`;
  const attr = (tag, name) => tag.match(new RegExp(`${name}=${Q}([^'"]*)${Q}`))?.[1];
  const type = unescape(html.match(new RegExp(`<h3 class=${Q}typ${Q}>Typ: ([\\s\\S]*?)</h3>`))?.[1] ?? '');
  const q = html.match(new RegExp(`<div class=${Q}exercise_question${Q}>([\\s\\S]*?)</div>\\s*<div class=${Q}exercise_form${Q}>`));
  const form = html.match(new RegExp(`<div class=${Q}exercise_form${Q}>\\s*(<form[^>]*>)[\\s\\S]*?</form>`));
  const fields = form ? [...form[0].matchAll(/<input[^>]*>/g)]
    .map(m => ({ name: attr(m[0], 'name'), type: attr(m[0], 'type') ?? 'text' }))
    .filter(f => f.name && f.name !== '_csrfToken' && f.type !== 'submit') : [];
  let question = q ? q[1] : null;
  const figures = [];
  if (question) {
    // Diagrams are <canvas> elements drawn by an inline script. We never run that script:
    // its drawing calls are read as data and replayed by the app.
    for (const c of question.matchAll(/<canvas[^>]*>/g)) {
      const w = Number(attr(c[0], 'width')) || 400, h = Number(attr(c[0], 'height')) || 300;
      const script = question.slice(c.index).match(/<script[^>]*>([\s\S]*?)<\/script>/)?.[1] ?? '';
      figures.push({ w, h, ops: parseCanvasOps(script) });
    }
    question = question.replace(/<div[^>]*>\s*<canvas[\s\S]*?<\/canvas>\s*<\/div>/g, '').replace(/<canvas[\s\S]*?<\/canvas>/g, '').replace(/<script[\s\S]*?<\/script>/g, '').trim();
  }
  return { type, questionHtml: question, figures, answer: form ? { action: attr(form[1], 'action'), fields } : null };
}

const CANVAS_CALLS = new Set(['beginPath', 'closePath', 'moveTo', 'lineTo', 'stroke', 'fill', 'arc', 'rect', 'fillRect', 'strokeRect', 'fillText', 'strokeText', 'save', 'restore', 'translate', 'rotate', 'scale', 'setLineDash', 'quadraticCurveTo', 'bezierCurveTo', 'ellipse']);
const CANVAS_PROPS = new Set(['strokeStyle', 'fillStyle', 'lineWidth', 'font', 'textAlign', 'textBaseline', 'lineCap', 'lineJoin', 'globalAlpha']);

// "ctx.lineTo(4,5);" / 'ctx.font = "13px Arial";' -> [{ call: 'lineTo', args: [4, 5] }, { set: 'font', value: '13px Arial' }]
// Only listed names and literal numbers, strings, number arrays and booleans get through.
export function parseCanvasOps(script) {
  const lit = v => {
    v = v.trim();
    if (/^-?[\d.]+(e-?\d+)?$/i.test(v)) return Number(v);
    if (/^(true|false)$/.test(v)) return v === 'true';
    if (/^"[^"\\]*"$|^'[^'\\]*'$/.test(v)) return v.slice(1, -1);
    if (/^\[[\d.,\s-]*\]$/.test(v)) return v.slice(1, -1).split(',').filter(x => x.trim()).map(Number);
    if (/^Math\.PI(\s*\*\s*[\d.]+)?$/.test(v)) return Math.PI * Number(v.split('*')[1] ?? 1);
    throw new Error('literal');
  };
  const ops = [];
  for (const m of script.matchAll(/ctx\.(\w+)\s*(?:\(([^;]*)\)|=\s*([^;]*))\s*;/g)) {
    try {
      if (m[2] !== undefined && CANVAS_CALLS.has(m[1])) {
        const args = m[1] === 'setLineDash' ? [lit(m[2])] : m[2].trim() ? m[2].match(/"[^"]*"|'[^']*'|[^,]+/g).map(lit) : [];
        ops.push({ call: m[1], args });
      } else if (m[3] !== undefined && CANVAS_PROPS.has(m[1])) ops.push({ set: m[1], value: lit(m[3]) });
    } catch { /* skip anything that is not a plain literal */ }
  }
  return ops;
}
