// MathePeace app: a different interface for Mathebattle, talking to our worker (/api/*).
const view = document.getElementById('view');
const who = document.getElementById('who');
const userBox = document.getElementById('user');
const avatar = document.getElementById('avatar');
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
  history.replaceState(null, '', location.pathname);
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
const show = (...nodes) => { const box = h('div', { class: 'enter' }, ...nodes); view.replaceChildren(box); };
const loading = (one = false) => view.replaceChildren(h('div', { class: 'skeleton' + (one ? ' one' : ''), 'aria-label': 'Lädt' }, ...Array.from({ length: one ? 1 : 6 }, () => h('i'))));
const fail = e => show(h('div', { class: 'oops' }, h('p', { class: 'eyebrow' }, 'Etwas ging schief'), h('h1', {}, e.message), h('button', { class: 'btn', onclick: route }, 'Nochmal versuchen')));
const svg = d => { const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg'); s.setAttribute('viewBox', '0 0 24 24'); s.setAttribute('aria-hidden', 'true'); s.innerHTML = d; return s; };
const ARROW = '<path d="M5 12h14M13 6l6 6-6 6" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>';
const BACK = '<path d="M19 12H5M11 18l-6-6 6-6" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>';
const SEARCH = '<circle cx="11" cy="11" r="7" fill="none" stroke="currentColor" stroke-width="2"/><path d="m20 20-3.5-3.5" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>';
const back = (label, hash) => h('button', { class: 'back', onclick: () => (location.hash = hash) }, svg(BACK), label);
const ring = (p, label, cls = '') => h('div', { class: `ring ${cls}`, style: `--p:${Math.round(p)}` }, h('div', {}, h('b', {}, `${Math.round(p)}%`), label ? h('span', {}, label) : null));

// "18.12.26" -> days left (negative when over), null without a date
function daysLeft(end) {
  if (!end) return null;
  const [d, m, y] = end.split('.').map(Number);
  const today = new Date(); today.setHours(0, 0, 0, 0);
  return Math.round((new Date(2000 + y, m - 1, d) - today) / 864e5);
}
const isOpen = end => (daysLeft(end) ?? -1) >= 0;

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
  userBox.hidden = true;
  view.replaceChildren(document.getElementById('t-login').content.cloneNode(true));
  const form = document.getElementById('login-form');
  const err = document.getElementById('login-error');
  const peek = form.querySelector('.peek');
  peek.addEventListener('click', () => {
    const on = form.password.type === 'password';
    form.password.type = on ? 'text' : 'password';
    peek.textContent = on ? 'Verbergen' : 'Zeigen';
    peek.setAttribute('aria-pressed', on);
  });
  form.addEventListener('submit', async e => {
    e.preventDefault();
    const f = new FormData(form), btn = form.querySelector('[type=submit]');
    btn.disabled = true; btn.textContent = 'Melde an …'; err.hidden = true;
    try { await login(f.get('username').trim(), f.get('password'), f.get('remember') === 'on'); route(); }
    catch (x) { err.textContent = x.message; err.hidden = false; btn.disabled = false; btn.textContent = 'Anmelden'; }
  });
  form.username.focus();
}

let filter = 'open', query = '';
async function battlesView() {
  loading();
  const { battles } = await api('/api/battles');
  const open = battles.filter(b => isOpen(b.end));
  const soon = open.filter(b => daysLeft(b.end) <= 3);
  const name = creds()?.username || '';

  const list = h('div');
  const draw = () => {
    const q = query.toLowerCase();
    const shown = battles.filter(b => (filter === 'all' || (filter === 'open' ? isOpen(b.end) : !isOpen(b.end))) && b.name.toLowerCase().includes(q));
    const courses = new Map();
    for (const b of shown) courses.set(b.course, [...(courses.get(b.course) || []), b]);
    list.replaceChildren(...(shown.length ? [...courses].map(([course, items]) => h('section', { class: 'course' },
      h('h2', {}, course || 'Ohne Kurs', h('span', { class: 'count' }, String(items.length))),
      h('ul', { class: 'grid' }, items.map(card)))) : [h('p', { class: 'empty' }, filter === 'open' ? 'Gerade ist kein Battle offen. Frieden.' : 'Nichts gefunden.')]));
  };
  const chip = (id, label) => h('button', { class: 'chip', 'aria-pressed': String(filter === id), onclick: e => { filter = id; e.currentTarget.parentNode.querySelectorAll('.chip').forEach(c => c.setAttribute('aria-pressed', String(c === e.currentTarget))); draw(); } }, label);

  show(
    h('div', { class: 'hero' },
      h('div', {}, h('p', { class: 'eyebrow' }, 'Deine Battles'), h('h1', {}, name ? `Hallo ${name.split(/[-_ ]/)[0]}.` : 'Hallo.'),
        h('p', { class: 'lead' }, open.length ? `${open.length} ${open.length === 1 ? 'Battle ist' : 'Battles sind'} gerade offen${soon.length ? `, ${soon.length} davon enden in den nächsten drei Tagen` : ''}.` : 'Gerade ist kein Battle offen.')),
      h('div', { class: 'stats' },
        h('div', { class: 'stat hot' }, h('b', {}, String(open.length)), h('span', {}, 'offen')),
        h('div', { class: 'stat' }, h('b', {}, String(battles.length)), h('span', {}, 'insgesamt')))),
    h('div', { class: 'toolbar' },
      h('div', { class: 'chips', role: 'group', 'aria-label': 'Filter' }, chip('open', 'Offen'), chip('all', 'Alle'), chip('past', 'Vorbei')),
      h('label', { class: 'search' }, h('span', { class: 'sr' }, 'Battle suchen'), svg(SEARCH),
        h('input', { type: 'search', placeholder: 'Battle suchen', value: query, oninput: e => { query = e.target.value; draw(); } }))),
    list,
  );
  draw();
}

function card(b) {
  const days = daysLeft(b.end), open = isOpen(b.end);
  const pill = days == null ? h('span', { class: 'pill' }, 'Gruppe')
    : !open ? h('span', { class: 'pill' }, 'vorbei')
    : days <= 3 ? h('span', { class: 'pill soon' }, days === 0 ? 'endet heute' : days === 1 ? 'noch 1 Tag' : `noch ${days} Tage`)
    : h('span', { class: 'pill open' }, 'offen');
  return h('li', {}, h('button', { class: `card ${open ? 'is-open' : days == null ? '' : 'is-past'}`, onclick: () => (location.hash = `#/battle/${b.id}`) },
    h('div', {}, pill),
    h('span', { class: 'card__name' }, b.name),
    h('span', { class: 'card__foot' }, h('span', {}, b.end ? `bis ${b.end}` : 'ohne Enddatum'), h('span', { class: 'arrow' }, svg(ARROW)))));
}

async function battleView(id) {
  loading(true);
  const { battle } = await api(`/api/battles/${id}`);
  const goal = battle.types.reduce((s, t) => s + t.goal, 0), done = battle.types.reduce((s, t) => s + Math.min(t.correct, t.goal), 0);
  const pct = goal ? (100 * done) / goal : 0;
  show(
    back('Alle Battles', '#/'),
    h('section', { class: 'battle-head' },
      h('div', {},
        h('p', { class: 'eyebrow' }, 'Battle'),
        h('h1', {}, battle.title),
        h('div', { class: 'facts' },
          battle.playable ? h('span', { class: 'fact' }, 'Spielbar', h('b', {}, battle.playable.replace(/^von /, ''))) : null,
          battle.penalty ? h('span', { class: 'fact' }, 'Abzug bei Fehler', h('b', {}, battle.penalty)) : null,
          h('span', { class: 'fact' }, 'Aufgaben', h('b', {}, `${done} von ${goal}`)))),
      ring(pct, 'geschafft', pct >= 100 ? 'done' : '')),
    h('h2', {}, 'Aufgabentypen', h('span', { class: 'count' }, String(battle.types.length))),
    h('ul', { class: 'types' }, battle.types.map(t => {
      const p = t.goal ? (100 * Math.min(t.correct, t.goal)) / t.goal : 0;
      const [, num, name] = t.name.match(/^(\d+)\s+(.*)$/) || [, '', t.name];
      return h('li', {}, h('button', { class: 'type', onclick: () => (location.hash = `#/training/${t.id}?from=${id}`) },
        h('span', { class: 'type__num' }, num),
        ring(p, '', `sm ${p >= 100 ? 'done' : ''}`),
        h('span', { class: 'type__body' }, h('span', { class: 'type__name' }, name),
          h('span', { class: 'type__meta', style: 'display:block' }, t.missing ? `${t.correct} von ${t.goal} richtig, noch ${t.missing}` : `alle ${t.goal} richtig`)),
        h('span', { class: 'type__cta' }, 'Üben'),
        h('span', { class: 'arrow' }, svg(ARROW))));
    })),
  );
}

async function trainingView(type, from) {
  loading(true);
  const { task } = await api(`/api/training/${type}`);
  if (!task.questionHtml) throw new Error('Diese Aufgabe konnte nicht gelesen werden.');
  const textField = task.answer?.fields.find(f => f.type === 'text');
  const input = h('input', { name: 'answer', autocomplete: 'off', spellcheck: 'false', placeholder: 'Deine Antwort', 'aria-label': 'Deine Antwort' });
  show(h('div', { class: 'task' },
    back('Zurück', from ? `#/battle/${from}` : '#/'),
    h('div', { class: 'task__head' }, h('div', {}, h('p', { class: 'eyebrow' }, 'Training'), h('h1', {}, task.type))),
    h('section', { class: 'stage' },
      h('div', { class: 'question' }, clean(task.questionHtml)),
      textField
        ? h('form', { class: 'answer', onsubmit: e => e.preventDefault() }, h('span', { class: 'eq' }, '='), input,
            h('button', { class: 'btn primary', type: 'submit', disabled: '' }, 'Abgeben'))
        : h('p', { class: 'notice' }, 'Diese Eingabeart unterstützt MathePeace noch nicht.'),
      textField ? h('p', { class: 'hint' }, h('span', {}, 'Potenzen mit ', h('kbd', {}, '^'), ', z. B. ', h('kbd', {}, 'x^2')), h('span', {}, 'Mal mit ', h('kbd', {}, '*'))) : null),
    h('p', { class: 'notice' }, 'Abgeben ist noch nicht freigeschaltet. Das kommt im nächsten Schritt.'),
    h('div', { class: 'task__actions' }, h('button', { class: 'btn', onclick: route }, 'Neue Aufgabe'))));
  if (textField) input.focus();
}

async function route() {
  if (!creds() && !sessionStorage.getItem(SESSION)) return loginView();
  const name = creds()?.username || '';
  who.textContent = name; avatar.textContent = name.slice(0, 1).toUpperCase(); userBox.hidden = false;
  const [path, q] = location.hash.slice(1).split('?');
  const params = new URLSearchParams(q);
  let m;
  try {
    if ((m = path.match(/^\/battle\/(\d+)$/))) await battleView(m[1]);
    else if ((m = path.match(/^\/training\/(\d+)$/))) await trainingView(m[1], params.get('from'));
    else await battlesView();
  } catch (e) { fail(e); }
  scrollTo(0, 0);
}
addEventListener('hashchange', route);
route();
