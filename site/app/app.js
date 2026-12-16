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
async function api(path, body, retry = true) {
  const r = await fetch(path, body === undefined
    ? { headers: { 'x-session': sessionStorage.getItem(SESSION) || '' } }
    : { method: 'POST', headers: { 'x-session': sessionStorage.getItem(SESSION) || '', 'content-type': 'application/json' }, body: JSON.stringify(body) });
  if ((r.status === 401 || r.status === 502) && retry && creds()) {
    const c = creds();
    await login(c.username, c.password, !!localStorage.getItem(CREDS));
    return api(path, body, false);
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

// Allowlist for task text and answer forms from Mathebattle: text markup, MathML, form fields; no scripts or links.
const TAGS = new Set('p br span em strong b i sub sup div label h3 h4 table tbody tr td img math mrow mi mn mo ms mtext mspace msup msub msubsup mfrac msqrt mroot mstyle mover munder munderover mtable mtr mtd mpadded mphantom menclose semantics'.split(' '));
const FORM_TAGS = new Set([...TAGS, 'input', 'select', 'option']);
const ATTRS = new Set(['mathvariant', 'display', 'stretchy', 'fence', 'separator', 'lspace', 'rspace', 'columnalign', 'linethickness', 'notation', 'accent', 'colspan', 'rowspan']);
const CLASSES = new Set(['comment', 'bigger', 'flexed', 'bruch_form']);
// layout from inline styles that the forms need (fraction bars, side-by-side fields)
const STYLES = /^(display|flex-direction|flex-wrap|justify-content|align-items|text-align|border-bottom|border-top|padding-top|padding-bottom|margin-right|margin-left|vertical-align)$/;
function clean(html, form = false) {
  const root = new DOMParser().parseFromString(`<div>${html}</div>`, 'text/html').body.firstElementChild;
  const allowed = form ? FORM_TAGS : TAGS;
  const walk = node => {
    for (const el of [...node.children]) {
      const tag = el.localName;
      const drop = ['script', 'style', 'iframe', 'object', 'embed', 'link', 'meta', 'form', 'button', 'canvas', 'svg'].includes(tag)
        || el.id === 'control' || el.classList.contains('submit')
        || (tag === 'input' && !/^(text|number|)$/.test(el.getAttribute('type') ?? ''))
        || (tag === 'img' && !/^\/img\//.test(el.getAttribute('src') ?? ''));
      if (drop) { el.remove(); continue; }
      walk(el);
      if (!allowed.has(tag)) { el.replaceWith(...el.childNodes); continue; }
      const keep = {
        colour: el.getAttribute('style')?.match(/(?:^|;)\s*color\s*:\s*(#[0-9a-f]{3,6})\s*(;|$)/i)?.[1],
        style: (el.getAttribute('style') ?? '').split(';').map(d => d.split(':').map(x => x.trim())).filter(([k, v]) => STYLES.test(k) && v && !/url|expression|[<>\\]/i.test(v)),
        cls: [...el.classList].filter(c => CLASSES.has(c)),
        name: el.getAttribute('name'), value: el.getAttribute('value'), src: el.getAttribute('src'),
        opt: /^opt_\d+$/.test(el.id) ? el.id : null, selected: el.hasAttribute('selected'),
      };
      for (const a of [...el.attributes]) if (!ATTRS.has(a.name)) el.removeAttribute(a.name);
      for (const [k, v] of keep.style) el.style.setProperty(k, v);
      if (keep.cls.length) el.className = keep.cls.join(' ');
      if (keep.colour) el.style.color = `color-mix(in oklab, ${keep.colour} 55%, white)`; // brightened for the dark page
      if (tag === 'img') { el.src = `https://mathebattle.de${keep.src}`; el.alt = ''; el.loading = 'lazy'; }
      if (tag === 'input' || tag === 'select') { el.name = keep.name ?? ''; el.setAttribute('aria-label', keep.name ?? 'Antwort'); }
      if (tag === 'input') Object.assign(el, { type: 'text', autocomplete: 'off', spellcheck: false });
      if (tag === 'option') { el.value = keep.value ?? el.textContent; el.selected = keep.selected; }
      if (keep.opt) el.dataset.opt = keep.opt.slice(4); // answer rows that 'anzahl' shows or hides
    }
  };
  walk(root);
  return [...root.childNodes];
}

// A task's diagram is Mathebattle's own canvas + script. It runs only inside a sandboxed iframe:
// opaque origin (no access to this page, its storage or cookies), scripts only from mathebattle.de, no network.
function splitTask(html) {
  const root = new DOMParser().parseFromString(`<div>${html}</div>`, 'text/html').body.firstElementChild;
  const fig = [];
  for (const n of [...root.children]) if (n.matches('script, canvas, input[type=hidden], img[id]') || n.querySelector('canvas, script')) { fig.push(n.outerHTML); n.remove(); }
  return { figure: fig.some(f => f.includes('<canvas')) ? fig.join('\n') : null, text: root.innerHTML };
}
let figSeq = 0;
function sandbox(figHtml) {
  const id = ++figSeq;
  const frame = h('iframe', { sandbox: 'allow-scripts', title: 'Schaubild zur Aufgabe', scrolling: 'no', tabindex: '-1' });
  frame.srcdoc = `<!doctype html><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src https://mathebattle.de 'unsafe-inline'; style-src 'unsafe-inline'; img-src https://mathebattle.de data:">
<base href="https://mathebattle.de/">
<style>html,body{margin:0;background:#f3f5f9;overflow:hidden}#mp{display:inline-block;padding:8px}#mp>*{float:none!important;margin:0!important}canvas{display:block}</style>
<script src="/js/jquery.min.js"></script><script src="/js/mathebattle/kosy_2d.js"></script>
<div id="mp">${figHtml}</div>
<script>addEventListener('load',()=>setTimeout(()=>{const m=document.getElementById('mp');let snap=null;try{snap=document.querySelector('canvas').toDataURL('image/png')}catch(e){}parent.postMessage({mpFig:${id},w:m.offsetWidth,h:m.offsetHeight,snap},'*')},50))</script>`;
  frame.dataset.fig = id;
  return frame;
}
// The iframe reports its natural size; scale it to fit its box, keeping its shape.
const figSizes = new Map(), snaps = new WeakMap();
addEventListener('message', e => {
  const frame = [...document.querySelectorAll('iframe[data-fig]')].find(f => f.contentWindow === e.source);
  if (!frame || e.data?.mpFig !== Number(frame.dataset.fig)) return;
  figSizes.set(frame, { w: +e.data.w || 300, h: +e.data.h || 300 });
  if (typeof e.data.snap === 'string') frame.dataset.snap = '1', snaps.set(frame, e.data.snap);
  fit(frame);
});
function fit(frame) {
  const size = figSizes.get(frame), box = frame.parentElement;
  if (!size || !box) return;
  const s = Math.min(box.clientWidth / size.w, box.clientHeight / size.h);
  Object.assign(frame.style, { width: `${size.w}px`, height: `${size.h}px`, transform: `scale(${s})`, left: `${(box.clientWidth - size.w * s) / 2}px`, top: `${(box.clientHeight - size.h * s) / 2}px`, opacity: 1 });
  // the zoom button sits on the drawing's corner, not on the corner of the (larger) box
  const zoomBtn = box.parentElement?.querySelector('.figure__zoom');
  if (zoomBtn) Object.assign(zoomBtn.style, { left: `${(box.clientWidth + size.w * s) / 2 - 48}px`, top: `${(box.clientHeight + size.h * s) / 2 - 48}px`, right: 'auto', bottom: 'auto' });
}
const fitObserver = new ResizeObserver(entries => entries.forEach(e => e.target.querySelector('iframe') && fit(e.target.querySelector('iframe'))));
function figure(figHtml) {
  const box = h('div', { class: 'figure__box' }, sandbox(figHtml));
  fitObserver.observe(box);
  return h('div', { class: 'figure' }, box,
    h('button', { class: 'figure__zoom', type: 'button', 'aria-label': 'Schaubild vergrößern', onclick: () => zoom(figHtml) }, svg('<path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>')));
}
// The AI explanation: DeepSeek reads the task (from the server) and the drawn diagram, and explains the way to the result.
async function explainTask(task) {
  const text = h('div', { class: 'explain__text' }, h('div', { class: 'thinking' }, h('i'), h('i'), h('i'), h('span', {}, 'Die KI rechnet nach. Das dauert bis zu einer Minute.')));
  const dlg = h('dialog', { class: 'explain', 'aria-label': 'Lösungsweg' },
    h('div', { class: 'explain__card' },
      h('div', { class: 'explain__head' }, h('p', { class: 'eyebrow' }, 'Lösungsweg mit KI'), h('button', { class: 'btn ghost', type: 'button', onclick: () => dlg.close() }, 'Schließen')),
      text,
      h('p', { class: 'explain__note' }, 'Die KI kann sich verrechnen. Prüf die Schritte, bevor du abgibst.')));
  dlg.addEventListener('click', e => { if (e.target === dlg) dlg.close(); });
  dlg.addEventListener('close', () => dlg.remove());
  document.body.append(dlg);
  dlg.showModal();
  const frame = view.querySelector('.figure iframe');
  try {
    const r = await api('/api/explain', { ticket: task.answer.ticket, image: frame ? snaps.get(frame) : undefined });
    text.replaceChildren(...r.text.split(/\n+/).filter(l => l.trim()).map(l => h('p', { class: /^Ergebnis:/.test(l) ? 'result' : '' }, l)));
  } catch (e) { text.replaceChildren(h('p', { class: 'muted' }, e.message)); }
}
function zoom(figHtml) {
  const box = h('div', { class: 'figure__box' }, sandbox(figHtml));
  const dlg = h('dialog', { class: 'zoom', 'aria-label': 'Schaubild' }, h('div', { class: 'zoom__pic' }, box),
    h('button', { class: 'btn ghost zoom__close', type: 'button', onclick: () => dlg.close() }, 'Schließen'));
  dlg.addEventListener('click', e => { if (e.target === dlg) dlg.close(); });
  dlg.addEventListener('close', () => dlg.remove());
  document.body.append(dlg);
  dlg.showModal();
  fitObserver.observe(box);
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
let battleNames = null; // Mathebattle cuts long titles on the battle page ("…Ex..."); the list has them whole
async function battlesView() {
  loading();
  const { battles } = await api('/api/battles');
  battleNames = new Map(battles.map(b => [b.id, b.name]));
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
  if (/(\.\.\.|…)$/.test(battle.title)) {
    battleNames ??= new Map((await api('/api/battles')).battles.map(b => [b.id, b.name]));
    battle.title = battleNames.get(Number(id)) ?? battle.title;
  }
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
    h('div', { class: 'battle-cta' },
      h('button', { class: 'btn primary', onclick: () => (location.hash = `#/play/${id}`) }, 'Battle spielen', svg(ARROW)),
      h('span', {}, 'Zufällige Aufgabe aus diesem Battle. Zählt wie bei Mathebattle.')),
    h('h2', {}, 'Aufgabentypen', h('span', { class: 'count' }, String(battle.types.length))),
    h('ul', { class: 'types' }, battle.types.map((t, i) => {
      const p = t.goal ? (100 * Math.min(t.correct, t.goal)) / t.goal : 0;
      const [, num, name] = t.name.match(/^(\d+)\s+(.*)$/) || [, '', t.name];
      return stagger(h('li', { class: 'type-row' }, h('button', { class: 'type', onclick: () => (location.hash = `#/play/${id}?type=${t.id}`) },
        h('span', { class: 'type__num' }, num),
        ring(p, '', `sm ${p >= 100 ? 'done' : ''}`),
        h('span', { class: 'type__body' }, h('span', { class: 'type__name' }, name,
            t.counted === false ? h('span', { class: 'pill', title: 'Zählt gerade nicht: Hier ist das Ziel schon erreicht, bei anderen Typen fehlen noch richtige Lösungen.' }, 'zählt gerade nicht') : null),
          h('span', { class: 'type__meta', style: 'display:block' }, t.missing ? `${t.correct} von ${t.goal} richtig, noch ${t.missing}` : `alle ${t.goal} richtig`)),
        h('span', { class: 'type__cta' }, 'Spielen'),
        h('span', { class: 'arrow' }, svg(ARROW))),
        h('button', { class: 'train', title: 'Übungsaufgabe dieses Typs, zählt nicht fürs Battle', onclick: () => (location.hash = `#/training/${t.id}?from=${id}`) }, 'Üben')), i);
    })),
  );
}

// A formula is centred on its own line only when nothing else stands in its paragraph.
function question(html) {
  const q = h('div', { class: 'question' }, clean(html));
  q.querySelectorAll('math').forEach(m => {
    const rest = [...m.parentNode.childNodes].filter(n => n !== m && n.localName !== 'br' && n.textContent.trim());
    if (!rest.length) m.classList.add('solo');
  });
  return q;
}

async function trainingView(type, from) {
  loading(true);
  const { task } = await api(`/api/training/${type}`);
  taskView(task, { label: 'Training', backTo: from ? `#/battle/${from}` : '#/', again: route });
}

async function playView(battle, type) {
  loading(true);
  const { task, stats } = await api(`/api/battles/${battle}/play`, { type: type || '' });
  taskView(task, { label: 'Battle', backTo: `#/battle/${battle}`, stats, again: route });
}

const statsBar = st => st && h('div', { class: 'tstats' },
  h('span', {}, 'Punkte ', h('b', {}, String(st.points))),
  h('span', { class: 'ok' }, 'richtig ', h('b', {}, String(st.right))),
  h('span', { class: 'bad' }, 'falsch ', h('b', {}, String(st.wrong))));

// One task, training or battle. Abgeben sends exactly what the user typed, nothing else.
function taskView(task, { label, backTo, stats, again, result }) {
  if (!task.questionHtml) throw new Error('Diese Aufgabe konnte nicht gelesen werden.');
  const { figure: fig, text } = splitTask(task.questionHtml);
  const fieldsBox = task.answer ? h('div', { class: 'answer__fields' }, clean(task.answer.html, true)) : null;
  const visible = fieldsBox ? [...fieldsBox.querySelectorAll('input, select')] : [];
  // answers drawn into a diagram (hidden fields other than Mathebattle's own) are not supported yet
  const drawn = task.answer?.fields.some(f => f.type === 'hidden' && !['rsid', 'no_wertung'].includes(f.name));
  const ok = visible.length > 0 && !drawn;
  const term = fieldsBox?.querySelector('input[name="term"]');
  // Mathebattle's ep_actualize: 'anzahl' shows answer rows opt_0 … opt_(n-1)
  const count = fieldsBox?.querySelector('select[name="anzahl"]');
  const rows = () => fieldsBox.querySelectorAll('[data-opt]').forEach(r => { r.style.display = +r.dataset.opt < +count.value ? '' : 'none'; });
  if (count) { count.addEventListener('change', rows); rows(); }

  // live preview of the typed term, rendered by Mathebattle's own show_term
  const preview = h('div', { class: 'preview', 'aria-live': 'polite' });
  let timer, asked = 0;
  term?.addEventListener('input', () => {
    clearTimeout(timer);
    const v = term.value.trim();
    if (!v) return preview.replaceChildren();
    timer = setTimeout(async () => {
      const n = ++asked;
      try {
        const { math } = await api('/api/preview', { ticket: task.answer.ticket, term: v });
        if (n === asked) preview.replaceChildren(...(math ? clean(math) : [h('span', { class: 'muted' }, 'Eingabe enthält Fehler')]));
      } catch { /* a missing preview is fine */ }
    }, 300);
  });

  let side;
  const submit = h('button', { class: 'btn primary', type: 'submit' }, 'Abgeben');
  async function send(e) {
    e.preventDefault();
    if (term && !term.value.trim() && !confirm('Du hast noch nichts eingegeben. Trotzdem abgeben?')) return;
    const fields = {};
    for (const el of visible) if (el.name && el.offsetParent !== null) fields[el.name] = el.value;
    submit.disabled = true; submit.textContent = 'Wird geprüft …';
    try {
      const r = await api('/api/check', { ticket: task.answer.ticket, fields });
      if (r.next) taskView(r.next, { label, backTo, stats: r.stats || stats, again, result: r.result });
      else showResult(r.result);
    } catch (err) { submit.disabled = false; submit.textContent = 'Abgeben'; alert(err.message); }
  }
  const resultBanner = res => res && (res.verdict || res.messageHtml)
    ? h('div', { class: `verdict ${res.verdict || ''}`, role: 'status' },
        h('b', {}, res.verdict === 'right' ? 'Richtig!' : res.verdict === 'wrong' ? 'Leider falsch.' : 'Abgegeben.'),
        res.messageHtml ? h('div', {}, clean(res.messageHtml)) : null)
    : h('span');
  const banner = resultBanner(result);
  // Mathebattle answers with its own solution: shown in place of the task, with the next task one click away
  function showResult(res) {
    const next = h('button', { class: 'btn primary', type: 'button', onclick: again }, 'Nächste Aufgabe', svg(ARROW));
    side.replaceChildren(
      h('div', { class: `verdict big ${res.verdict || ''}`, role: 'status' }, h('b', {}, res.verdict === 'right' ? 'Richtig!' : res.verdict === 'wrong' ? 'Leider falsch.' : 'Abgegeben.')),
      ...(res.messageHtml ? [h('div', { class: 'question solution' }, clean(res.messageHtml))] : []),
      next);
    side.scrollTop = 0;
    next.focus();
  }

  // The whole task fits on one screen: no scrolling (body.fit, see route).
  show(h('div', { class: 'task' },
    h('div', { class: 'task__top' },
      back('Zurück', backTo),
      h('div', { class: 'task__title' }, h('p', { class: 'eyebrow' }, label + (task.points ? ` · ${task.points} Punkte` : '')), h('h1', {}, task.type || 'Aufgabe')),
      statsBar(stats),
      h('button', { class: 'btn ghost', onclick: again }, label === 'Battle' ? 'Andere Aufgabe' : 'Neue Aufgabe')),
    h('section', { class: `stage ${fig ? 'has-fig' : ''}` },
      fig ? h('div', { class: 'figures' }, figure(fig)) : null,
      side = h('div', { class: 'side' },
        banner,
        question(text),
        ok
          ? h('form', { class: 'answer', onsubmit: send }, fieldsBox, term ? preview : null, submit,
              h('button', { class: 'btn ghost explain-btn', type: 'button', onclick: () => explainTask(task) }, 'Lösungsweg erklären'))
          : h('p', { class: 'notice' }, drawn ? 'Bei dieser Aufgabe zeichnest du die Antwort ins Schaubild. Das kann MathePeace noch nicht.' : 'Diese Eingabeart unterstützt MathePeace noch nicht.'),
        // Mathebattle often prints its own input hint under the field; ours only when it does not
        term && !fieldsBox.querySelector('.comment') ? h('p', { class: 'hint' }, h('span', {}, 'Potenzen mit ', h('kbd', {}, '^'), ', mal mit ', h('kbd', {}, '*'))) : null))));
  // on phones the keyboard would cover half the task, so only focus with a mouse
  if (ok && matchMedia('(pointer: fine)').matches) visible[0].focus();
}

// Deeper pages slide in from the right, going back slides from the left.
const depth = hash => (hash.startsWith('#/training') || hash.startsWith('#/play') ? 2 : hash.startsWith('#/battle') ? 1 : 0);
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
    else if ((m = path.match(/^\/play\/(\d+)$/))) await playView(m[1], params.get('type'));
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
// "Zurück" sits at the far left of the window, in line with the logo, on screens wide enough for it
function pinBack() {
  const b = view.querySelector('.back');
  if (!b) return;
  b.classList.remove('pinned'); b.style.translate = '';
  if (innerWidth < 1000) return;
  const pad = parseFloat(getComputedStyle(document.querySelector('.bar')).paddingLeft) || 0;
  if (b.parentElement.classList.contains('task__top')) b.classList.add('pinned'); // out of the row, so the title keeps its place
  const x = b.getBoundingClientRect().left - pad;
  if (x > 0) b.style.translate = `${-x}px ${b.classList.contains('pinned') ? '-50%' : '0'}`;
}
addEventListener('resize', pinBack);
new MutationObserver(() => requestAnimationFrame(pinBack)).observe(view, { childList: true });
addEventListener('hashchange', route);
route();
