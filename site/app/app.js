// MathePeace app: a different interface for Mathebattle, talking to our worker (/api/*).
const view = document.getElementById('view');
const who = document.getElementById('who');
const logoutBtn = document.getElementById('logout');

// Credentials stay in this browser only (localStorage, when "merken" is ticked).
const CREDS = 'mp_creds', SESSION = 'mp_session';
const creds = () => JSON.parse(localStorage.getItem(CREDS) || sessionStorage.getItem(CREDS) || 'null');

async function login(username, password, remember) {
  const r = await fetch('/api/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username, password }) });
  const data = await r.json();
  if (!r.ok) throw new Error(r.status === 401 ? 'Benutzername oder Passwort stimmt nicht.' : 'Mathebattle ist gerade nicht erreichbar.');
  (remember ? localStorage : sessionStorage).setItem(CREDS, JSON.stringify({ username, password }));
  sessionStorage.setItem(SESSION, data.session);
}

// GET an /api route; on an expired session log in again once with the stored credentials.
async function api(path, retry = true) {
  const r = await fetch(path, { headers: { 'x-session': sessionStorage.getItem(SESSION) || '' } });
  if ((r.status === 401 || r.status === 502) && retry && creds()) {
    const c = creds();
    await login(c.username, c.password, !!localStorage.getItem(CREDS));
    return api(path, false);
  }
  const data = await r.json();
  if (!r.ok) throw new Error(data.error || 'Fehler');
  if (data.session) sessionStorage.setItem(SESSION, data.session);
  return data;
}

function logout() {
  localStorage.removeItem(CREDS); sessionStorage.removeItem(CREDS); sessionStorage.removeItem(SESSION);
  location.hash = '';
  route();
}
logoutBtn.addEventListener('click', logout);

// Tiny element helper: h('div', {class: 'x'}, child, 'text')
function h(tag, attrs = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) k.startsWith('on') ? el.addEventListener(k.slice(2), v) : el.setAttribute(k, v);
  el.append(...kids.flat().filter(k => k != null && k !== false));
  return el;
}
const show = (...nodes) => view.replaceChildren(...nodes);
const loading = text => show(h('p', { class: 'loading' }, text));
const fail = e => show(h('p', { class: 'error' }, e.message), h('button', { onclick: route }, 'Nochmal versuchen'));

// "18.12.26" -> still playable today?
function isOpen(end) {
  if (!end) return false;
  const [d, m, y] = end.split('.').map(Number);
  return new Date(2000 + y, m - 1, d, 23, 59) >= new Date();
}

// Allowlist for task text from Mathebattle: plain text markup and MathML, no attributes but a few MathML ones.
const TAGS = new Set('p br span em strong b i sub sup div math mrow mi mn mo ms mtext mspace msup msub msubsup mfrac msqrt mroot mstyle mover munder munderover mtable mtr mtd mpadded mphantom menclose semantics'.split(' '));
const ATTRS = new Set(['class', 'mathvariant', 'display', 'stretchy', 'fence', 'separator', 'lspace', 'rspace', 'columnalign', 'linethickness', 'notation', 'accent']);
function clean(html) {
  const doc = new DOMParser().parseFromString(`<div>${html}</div>`, 'text/html');
  const walk = node => {
    for (const el of [...node.children]) {
      const tag = el.localName;
      if (['script', 'style', 'iframe', 'object', 'embed', 'link', 'meta', 'form', 'input'].includes(tag)) { el.remove(); continue; }
      walk(el);
      if (!TAGS.has(tag)) { el.replaceWith(...el.childNodes); continue; }
      for (const a of [...el.attributes]) if (!ATTRS.has(a.name) || (a.name === 'class' && a.value !== 'comment')) el.removeAttribute(a.name);
    }
  };
  const root = doc.body.firstElementChild;
  walk(root);
  return [...root.childNodes];
}

// ---- views ----

function loginView() {
  who.textContent = ''; logoutBtn.hidden = true;
  show(document.getElementById('t-login').content.cloneNode(true));
  const form = document.getElementById('login-form');
  const err = document.getElementById('login-error');
  form.addEventListener('submit', async e => {
    e.preventDefault();
    const f = new FormData(form), btn = form.querySelector('button');
    btn.disabled = true; err.hidden = true;
    try { await login(f.get('username').trim(), f.get('password'), f.get('remember') === 'on'); route(); }
    catch (x) { err.textContent = x.message; err.hidden = false; btn.disabled = false; }
  });
}

async function battlesView() {
  loading('Battles werden geladen …');
  const { battles } = await api('/api/battles');
  const courses = Map.groupBy ? Map.groupBy(battles, b => b.course) : battles.reduce((m, b) => m.set(b.course, [...(m.get(b.course) || []), b]), new Map());
  const open = battles.filter(b => isOpen(b.end)).length;
  show(
    h('h1', {}, 'Deine Battles'),
    h('p', { class: 'muted' }, `${battles.length} Battles, davon ${open} noch offen.`),
    ...[...courses].flatMap(([course, list]) => [
      h('h2', {}, course || 'Ohne Kurs'),
      h('ul', { class: 'list' }, list.map(b => h('li', {},
        h('button', { class: 'row', onclick: () => (location.hash = `#/battle/${b.id}`) },
          h('span', { class: 'name' }, b.name),
          b.group ? h('span', { class: 'tag' }, 'Gruppe') : null,
          isOpen(b.end) ? h('span', { class: 'tag open' }, 'offen') : null,
          h('span', { class: 'meta' }, b.end ? `bis ${b.end}` : ''))))),
    ]),
  );
}

async function battleView(id) {
  loading('Battle wird geladen …');
  const { battle } = await api(`/api/battles/${id}`);
  show(
    h('button', { class: 'back', onclick: () => (location.hash = '#/') }, '← Alle Battles'),
    h('h1', {}, battle.title),
    h('div', { class: 'facts' },
      battle.playable ? h('span', {}, `Spielbar ${battle.playable}`) : null,
      battle.penalty ? h('span', {}, `Abzug bei Fehler: ${battle.penalty}`) : null),
    h('h2', {}, 'Aufgabentypen'),
    h('ul', { class: 'list' }, battle.types.map(t => h('li', {},
      h('button', { class: 'row', onclick: () => (location.hash = `#/training/${t.id}?from=${id}`) },
        h('span', { class: 'name' }, t.name),
        h('span', { class: 'progress', title: `${t.correct} von ${t.goal}` }, h('i', { style: `width:${t.goal ? Math.min(100, 100 * t.correct / t.goal) : 0}%` })),
        h('span', { class: 'meta' }, t.missing ? `noch ${t.missing}` : 'fertig'))))),
    h('p', { class: 'note' }, 'Ein Klick öffnet eine Trainingsaufgabe dieses Typs. Battle-Aufgaben und die Abgabe kommen im nächsten Schritt.'),
  );
}

async function trainingView(type, from) {
  loading('Aufgabe wird geladen …');
  const { task } = await api(`/api/training/${type}`);
  if (!task.questionHtml) throw new Error('Diese Aufgabe konnte nicht gelesen werden.');
  const textField = task.answer?.fields.find(f => f.type === 'text');
  show(
    h('button', { class: 'back', onclick: () => (location.hash = from ? `#/battle/${from}` : '#/') }, '← Zurück'),
    h('p', { class: 'muted' }, 'Training'),
    h('h1', {}, task.type),
    h('div', { class: 'question' }, clean(task.questionHtml)),
    textField
      ? h('form', { onsubmit: e => e.preventDefault() },
          h('label', {}, 'Deine Antwort', h('input', { name: 'answer', autocomplete: 'off', placeholder: 'z. B. -2a+4b, Potenzen mit ^' })),
          h('button', { class: 'primary', type: 'submit', disabled: '' }, 'Abgeben'))
      : h('p', { class: 'note' }, 'Diese Eingabeart unterstützt MathePeace noch nicht.'),
    h('p', { class: 'note' }, 'Abgeben ist noch nicht freigeschaltet.'),
    h('button', { onclick: route }, 'Neue Aufgabe'),
  );
}

async function route() {
  if (!creds() && !sessionStorage.getItem(SESSION)) return loginView();
  who.textContent = creds()?.username || ''; logoutBtn.hidden = false;
  const [path, query] = location.hash.slice(1).split('?');
  const params = new URLSearchParams(query);
  let m;
  try {
    if ((m = path.match(/^\/battle\/(\d+)$/))) await battleView(m[1]);
    else if ((m = path.match(/^\/training\/(\d+)$/))) await trainingView(m[1], params.get('from'));
    else await battlesView();
  } catch (e) { fail(e); }
  view.focus?.();
}
addEventListener('hashchange', route);
route();
