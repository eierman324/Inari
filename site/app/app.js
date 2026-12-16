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
const calm = matchMedia('(prefers-reduced-motion: reduce)');
let skeletonTimer;
// Swap the view; with View Transitions the old page slides out while the new one slides in.
function swap(nodes, animate = true) {
  clearTimeout(skeletonTimer);
  let done = false;
  const go = () => { if (!done) { done = true; view.replaceChildren(...nodes); } };
  if (animate && document.startViewTransition && !calm.matches) {
    const vt = document.startViewTransition(go);
    // a browser that renders no frames (throttled tab) never starts the transition: swap anyway
    setTimeout(() => { if (!done) { vt.skipTransition(); go(); } }, 400);
  } else { go(); if (animate) view.firstElementChild?.classList.add('enter'); }
}
const show = (...nodes) => swap([h('div', {}, ...nodes)]);
// The skeleton only appears when loading takes a moment, so quick pages never flash it.
const loading = (one = false) => { clearTimeout(skeletonTimer); skeletonTimer = setTimeout(() => swap([h('div', { class: 'skeleton' + (one ? ' one' : ''), 'aria-label': 'Lädt' }, ...Array.from({ length: one ? 1 : 6 }, () => h('i')))]), 160); };
const stagger = (el, i) => (el.style.setProperty('--i', Math.min(i, 14)), el);
// Count a number up from 0
function countUp(el, to) {
  if (calm.matches || !to) return (el.textContent = to);
  setTimeout(() => (el.textContent = to), 900); // in case no frames are rendered
  const t0 = performance.now(), dur = 700;
  const step = t => { const k = Math.min(1, (t - t0) / dur); el.textContent = Math.round(to * (1 - (1 - k) ** 3)); if (k < 1) requestAnimationFrame(step); };
  requestAnimationFrame(step);
}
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
      const colour = el.getAttribute('style')?.match(/^\s*color\s*:\s*(#[0-9a-f]{3,6})\s*;?\s*$/i)?.[1];
      for (const a of [...el.attributes]) if (!ATTRS.has(a.name) || (a.name === 'class' && a.value !== 'comment')) el.removeAttribute(a.name);
      if (colour) el.style.color = `color-mix(in oklab, ${colour} 55%, white)`; // brightened for the dark page
    }
  };
  const root = doc.body.firstElementChild;
  walk(root);
  return [...root.childNodes];
}

// Diagrams: replay the drawing calls the worker read out of Mathebattle's canvas script.
const CALLS = new Set(['beginPath', 'closePath', 'moveTo', 'lineTo', 'stroke', 'fill', 'arc', 'rect', 'fillRect', 'strokeRect', 'fillText', 'strokeText', 'save', 'restore', 'translate', 'rotate', 'scale', 'setLineDash', 'quadraticCurveTo', 'bezierCurveTo', 'ellipse']);
const PROPS = new Set(['strokeStyle', 'fillStyle', 'lineWidth', 'font', 'textAlign', 'textBaseline', 'lineCap', 'lineJoin', 'globalAlpha']);
// scale: drawn this many times larger than Mathebattle's size, so it stays sharp when shown bigger
function drawing({ w, h: ht, ops }, scale) {
  const k = devicePixelRatio * scale;
  const canvas = h('canvas', { width: Math.round(w * k), height: Math.round(ht * k), style: `aspect-ratio:${w}/${ht}`, role: 'img', 'aria-label': 'Schaubild zur Aufgabe' });
  const ctx = canvas.getContext('2d');
  const draw = n => {
    ctx.setTransform(k, 0, 0, k, 0, 0);
    ctx.clearRect(0, 0, w, ht); ctx.setLineDash([]);
    ctx.lineCap = 'round';
    for (const o of ops.slice(0, n)) {
      if (o.call && CALLS.has(o.call)) ctx[o.call](...o.args);
      else if (o.set && PROPS.has(o.set)) ctx[o.set] = o.value;
    }
    if (n < ops.length) ctx.stroke(); // show the line that is being drawn
  };
  // The diagram draws itself once, line by line.
  if (calm.matches) draw(ops.length);
  else {
    const t0 = performance.now(), dur = 900;
    const step = t => { const k = Math.min(1, (t - t0) / dur); draw(Math.ceil(ops.length * k)); if (k < 1) requestAnimationFrame(step); };
    requestAnimationFrame(step);
    setTimeout(() => draw(ops.length), dur + 300); // in case no frames are rendered
  }
  return canvas;
}
// In the task: fits the free space; a click opens it full screen.
const figure = fig => h('button', { class: 'figure', type: 'button', 'aria-label': 'Schaubild vergrößern', onclick: () => zoom(fig) }, drawing(fig, 2));
function zoom(fig) {
  const dlg = h('dialog', { class: 'zoom', 'aria-label': 'Schaubild' },
    h('div', { class: 'zoom__pic' }, drawing(fig, 4)),
    h('button', { class: 'btn ghost zoom__close', type: 'button', onclick: () => dlg.close() }, 'Schließen'));
  dlg.addEventListener('click', e => { if (e.target === dlg || e.target.closest('.zoom__pic')) dlg.close(); });
  dlg.addEventListener('close', () => dlg.remove());
  document.body.append(dlg);
  dlg.showModal();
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
    let i = 0;
    list.replaceChildren(...(shown.length ? [...courses].map(([course, items]) => h('section', { class: 'course' },
      h('h2', {}, course || 'Ohne Kurs', h('span', { class: 'count' }, String(items.length))),
      h('ul', { class: 'grid' }, items.map(b => stagger(card(b), i++))))) : [h('p', { class: 'empty' }, filter === 'open' ? 'Gerade ist kein Battle offen. Frieden.' : 'Nichts gefunden.')]));
  };
  const TABS = ['open', 'all', 'past'];
  const ind = h('span', { class: 'chip-ind', 'aria-hidden': 'true' });
  const chips = h('div', { class: 'chips', role: 'group', 'aria-label': 'Filter' }, ind);
  const moveInd = () => { const on = chips.querySelector('[aria-pressed=true]'); if (on) { ind.style.width = `${on.offsetWidth}px`; ind.style.transform = `translateX(${on.offsetLeft - 4}px)`; } };
  const pick = (id, dir = 0) => {
    filter = id;
    chips.querySelectorAll('.chip').forEach(c => c.setAttribute('aria-pressed', String(c.dataset.id === id)));
    moveInd();
    list.dataset.dir = dir; list.classList.remove('slide'); void list.offsetWidth; list.classList.add('slide');
    draw();
  };
  const chip = (id, label) => h('button', { class: 'chip', 'data-id': id, 'aria-pressed': String(filter === id), onclick: () => pick(id, Math.sign(TABS.indexOf(id) - TABS.indexOf(filter))) }, label);
  chips.append(chip('open', 'Offen'), chip('all', 'Alle'), chip('past', 'Vorbei'));
  // swipe left / right switches the tab
  swipe = { left: () => TABS.indexOf(filter) < 2 && pick(TABS[TABS.indexOf(filter) + 1], 1), right: () => TABS.indexOf(filter) > 0 && pick(TABS[TABS.indexOf(filter) - 1], -1) };
  const nOpen = h('b', {}, '0'), nAll = h('b', {}, '0');

  show(
    h('div', { class: 'hero' },
      h('div', {}, h('p', { class: 'eyebrow' }, 'Deine Battles'), h('h1', {}, name ? `Hallo ${name.split(/[-_ ]/)[0]}.` : 'Hallo.'),
        h('p', { class: 'lead' }, open.length ? `${open.length} ${open.length === 1 ? 'Battle ist' : 'Battles sind'} gerade offen${soon.length ? `, ${soon.length} davon enden in den nächsten drei Tagen` : ''}.` : 'Gerade ist kein Battle offen.')),
      h('div', { class: 'stats' },
        h('div', { class: 'stat hot' }, nOpen, h('span', {}, 'offen')),
        h('div', { class: 'stat' }, nAll, h('span', {}, 'insgesamt')))),
    h('div', { class: 'toolbar' },
      chips,
      h('label', { class: 'search' }, h('span', { class: 'sr' }, 'Battle suchen'), svg(SEARCH),
        h('input', { type: 'search', placeholder: 'Battle suchen', value: query, oninput: e => { query = e.target.value; draw(); } }))),
    list,
  );
  draw();
  // measure once the chips are on the page (after the transition swap) and on every resize
  new ResizeObserver(() => { moveInd(); requestAnimationFrame(() => chips.classList.add('ready')); }).observe(chips);
  countUp(nOpen, open.length); countUp(nAll, battles.length);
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
    h('ul', { class: 'types' }, battle.types.map((t, i) => {
      const p = t.goal ? (100 * Math.min(t.correct, t.goal)) / t.goal : 0;
      const [, num, name] = t.name.match(/^(\d+)\s+(.*)$/) || [, '', t.name];
      return stagger(h('li', {}, h('button', { class: 'type', onclick: () => (location.hash = `#/training/${t.id}?from=${id}`) },
        h('span', { class: 'type__num' }, num),
        ring(p, '', `sm ${p >= 100 ? 'done' : ''}`),
        h('span', { class: 'type__body' }, h('span', { class: 'type__name' }, name,
            t.counted === false ? h('span', { class: 'pill', title: 'Zählt gerade nicht: Hier ist das Ziel schon erreicht, bei anderen Typen fehlen noch richtige Lösungen.' }, 'zählt gerade nicht') : null),
          h('span', { class: 'type__meta', style: 'display:block' }, t.missing ? `${t.correct} von ${t.goal} richtig, noch ${t.missing}` : `alle ${t.goal} richtig`)),
        h('span', { class: 'type__cta' }, 'Üben'),
        h('span', { class: 'arrow' }, svg(ARROW)))), i);
    })),
  );
}

async function trainingView(type, from) {
  loading(true);
  const { task } = await api(`/api/training/${type}`);
  if (!task.questionHtml) throw new Error('Diese Aufgabe konnte nicht gelesen werden.');
  const textField = task.answer?.fields.find(f => f.type === 'text');
  const input = h('input', { name: 'answer', autocomplete: 'off', spellcheck: 'false', placeholder: 'Deine Antwort', 'aria-label': 'Deine Antwort' });
  const hasFig = task.figures?.length > 0;
  // The whole task fits on one screen: no scrolling (body.fit, see route).
  show(h('div', { class: 'task' },
    h('div', { class: 'task__top' },
      back('Zurück', from ? `#/battle/${from}` : '#/'),
      h('div', { class: 'task__title' }, h('p', { class: 'eyebrow' }, 'Training'), h('h1', {}, task.type)),
      h('button', { class: 'btn ghost', onclick: route }, 'Neue Aufgabe')),
    h('section', { class: `stage ${hasFig ? 'has-fig' : ''}` },
      hasFig ? h('div', { class: 'figures' }, task.figures.map(figure)) : null,
      h('div', { class: 'side' },
        h('div', { class: 'question' }, clean(task.questionHtml)),
        textField
          ? h('form', { class: 'answer', onsubmit: e => e.preventDefault() }, h('span', { class: 'eq' }, '='), input,
              h('button', { class: 'btn primary', type: 'submit', disabled: '', title: 'Abgeben ist noch nicht freigeschaltet' }, 'Abgeben'))
          : h('p', { class: 'notice' }, 'Diese Eingabeart unterstützt MathePeace noch nicht.'),
        h('p', { class: 'hint' },
          textField ? h('span', {}, 'Potenzen mit ', h('kbd', {}, '^'), ', mal mit ', h('kbd', {}, '*')) : null,
          h('span', { class: 'soon' }, 'Abgeben kommt im nächsten Schritt'))))));
  // on phones the keyboard would cover half the task, so only focus with a mouse
  if (textField && matchMedia('(pointer: fine)').matches) input.focus();
}

// Deeper pages slide in from the right, going back slides from the left.
const depth = hash => (hash.startsWith('#/training') ? 2 : hash.startsWith('#/battle') ? 1 : 0);
let lastDepth = depth(location.hash);
let swipe = null;
async function route() {
  const d = depth(location.hash);
  document.documentElement.dataset.dir = d < lastDepth ? 'back' : 'forward';
  lastDepth = d;
  swipe = null;
  document.body.classList.toggle('fit', d === 2 && !!(creds() || sessionStorage.getItem(SESSION)));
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

// Swipe: right goes back, left/right on the list switches tabs. The page follows the finger.
let touch = null;
view.addEventListener('touchstart', e => { if (e.touches.length === 1) touch = { x: e.touches[0].clientX, y: e.touches[0].clientY, drag: null }; }, { passive: true });
view.addEventListener('touchmove', e => {
  if (!touch) return;
  const dx = e.touches[0].clientX - touch.x, dy = e.touches[0].clientY - touch.y;
  if (touch.drag === null && Math.hypot(dx, dy) > 12) touch.drag = Math.abs(dx) > Math.abs(dy) * 1.5;
  if (touch.drag) { touch.dx = dx; view.style.transition = 'none'; view.style.transform = `translateX(${dx * 0.35}px)`; view.style.opacity = 1 - Math.min(Math.abs(dx) / 900, 0.3); }
}, { passive: true });
view.addEventListener('touchend', () => {
  if (!touch?.drag) return (touch = null);
  const dx = touch.dx || 0; touch = null;
  view.style.transition = ''; view.style.transform = ''; view.style.opacity = '';
  if (Math.abs(dx) < 80) return;
  if (dx > 0) (swipe?.right || (() => view.querySelector('.back')?.click()))();
  else swipe?.left?.();
});

// Ripple from the point you pressed, on every button and card
document.addEventListener('pointerdown', e => {
  const el = e.target.closest('.btn, .card, .type, .chip, .back');
  if (!el || el.disabled || calm.matches) return;
  const r = el.getBoundingClientRect(), size = Math.max(r.width, r.height) * 2.2;
  const dot = h('span', { class: 'ripple', style: `width:${size}px;height:${size}px;left:${e.clientX - r.left - size / 2}px;top:${e.clientY - r.top - size / 2}px` });
  el.append(dot); dot.addEventListener('animationend', () => dot.remove());
});
// Cards light up where the pointer is
document.addEventListener('pointermove', e => {
  const el = e.target.closest?.('.card, .type');
  if (!el) return;
  const r = el.getBoundingClientRect();
  el.style.setProperty('--mx', `${e.clientX - r.left}px`); el.style.setProperty('--my', `${e.clientY - r.top}px`);
});
addEventListener('hashchange', route);
route();
