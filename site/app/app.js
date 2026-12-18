// Inari app: a different interface for Mathebattle, talking to our worker (/api/*).
import { guard } from '/turnstile.js?v=2';
const view = document.getElementById('view');
const who = document.getElementById('who');
const userBox = document.getElementById('user');
const avatar = document.getElementById('avatar');
const logoutBtn = document.getElementById('logout');

const SESSION = 'mp_session';
const MAIL_FOR = 'mp_mail_for'; // the address a login link went to, while this tab waits for it
// the old login without an account kept the password in the browser; drop what is left of it
localStorage.removeItem('mp_creds'); sessionStorage.removeItem('mp_creds');

// The Mathebattle logins live on the server (sealed) in the Inari account; this tab only keeps which one is in use.
const ACC = 'mp_acc';
const acc = () => JSON.parse(sessionStorage.getItem(ACC) || 'null');
// fetch JSON from the account routes (they use the HttpOnly cookie, not x-session)
async function call(path, method = 'GET', body) {
  const r = await fetch(path, { method, headers: body ? { 'content-type': 'application/json' } : {}, body: body && JSON.stringify(body) });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Error(data.error === 'login failed' ? 'MatheBattle lehnt Benutzername oder Passwort ab.' : data.error === 'signed out' ? 'Du bist nicht mehr angemeldet.' : data.error || 'MatheBattle ist gerade nicht erreichbar.'), { status: r.status });
  return data;
}
function useAccount(a) {
  sessionStorage.setItem(ACC, JSON.stringify({ id: a.id, username: a.username }));
  sessionStorage.setItem(SESSION, a.session);
}

// The tab's own Mathebattle session; "Battle lösen" opens more of these slots ({ session }).
const mainSlot = { get session() { return sessionStorage.getItem(SESSION) || ''; }, set session(v) { sessionStorage.setItem(SESSION, v); } };
// GET an /api route; on an expired session log in again once with the stored credentials.
async function api(path, body, retry = true, slot = mainSlot) {
  const r = await fetch(path, body === undefined
    ? { headers: { 'x-session': slot.session } }
    : { method: 'POST', headers: { 'x-session': slot.session, 'content-type': 'application/json' }, body: JSON.stringify(body) });
  if ((r.status === 401 || r.status === 502) && retry && acc()) {
    const a = await call(`/api/accounts/${acc().id}/login`, 'POST');
    if (slot === mainSlot) useAccount(a); else slot.session = a.session;
    return api(path, body, false, slot);
  }
  const data = await r.json();
  if (!r.ok) throw new Error(data.error || 'Fehler');
  if (data.session) slot.session = data.session;
  return data;
}

function logout() {
  // leaves the Mathebattle login only and goes back to the tool picker
  sessionStorage.removeItem(SESSION); sessionStorage.removeItem(ACC);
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
// with the time from "Spielbar" (b.time, when the server read it) a battle is over at that minute, otherwise at the end of the day
function isOpen(b) {
  if (!b.time) return (daysLeft(b.end) ?? -1) >= 0;
  const [d, m, y] = b.end.split('.').map(Number), [hh, mm] = b.time.split(':').map(Number);
  return new Date(2000 + y, m - 1, d, hh, mm) > Date.now();
}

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
<style>html,body{margin:0;background:#f6efe4;overflow:hidden}#mp{display:inline-block;padding:8px}#mp>*{float:none!important;margin:0!important}canvas{display:block}</style>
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
// Puts the AI's "Ergebnis: …" into the answer fields: one field takes the whole value, several take "Label: value; …" in order.
// shortcut: matches parts to fields by order, not by label; upgrade if the AI often lists them out of order.
function fillResult(line, fields) {
  const rest = line.replace(/^Ergebnis:\s*/, '').trim();
  const parts = fields.length > 1 ? rest.split(';').map(p => p.replace(/^[^:=]*[:=]\s*/, '').trim()) : [rest];
  const done = new Set();
  for (const v of parts) {
    // fields shown or hidden by 'anzahl' change as we go, so look for the next visible one each time
    const el = fields.find(f => !done.has(f) && f.offsetParent !== null);
    if (!el) break;
    done.add(el);
    if (el.tagName === 'SELECT') {
      const opt = [...el.options].find(o => o.text.trim().toLowerCase() === v.toLowerCase() || o.value === v);
      if (opt) el.value = opt.value;
    } else el.value = v;
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
  }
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
  // e-mail link (the field opens with its button), and what went wrong on the way back from Google, Discord or a link
  const open = document.getElementById('mail-open'), mail = document.getElementById('mail-form'), sent = document.getElementById('mail-sent'), ssoErr = document.getElementById('sso-error');
  let bot;
  // after the mail: the link signs this browser in; opened elsewhere it shows a code, typed in here
  const codeForm = document.getElementById('code-form');
  const waitForLink = to => {
    sent.textContent = `Wir haben dir einen Link an ${to} geschickt. Öffne ihn auf diesem Gerät, oder gib hier den Code ein, den er dir auf einem anderen Gerät zeigt. Er gilt 15 Minuten.`;
    sent.hidden = false; codeForm.hidden = false; sessionStorage.setItem(MAIL_FOR, to);
  };
  document.getElementById('mail-again').addEventListener('click', () => {
    sessionStorage.removeItem(MAIL_FOR); codeForm.hidden = true; sent.hidden = true; ssoErr.hidden = true; mail.hidden = false; mail.email.focus();
    bot ??= guard(mail.querySelector('.ts'), 'login');
  });
  if (sessionStorage.getItem(MAIL_FOR)) { open.hidden = true; waitForLink(sessionStorage.getItem(MAIL_FOR)); }
  codeForm.addEventListener('submit', async e => {
    e.preventDefault();
    const btn = codeForm.querySelector('[type=submit]');
    btn.disabled = true; ssoErr.hidden = true;
    try { await call('/api/mail/code', 'POST', { code: codeForm.code.value }); sessionStorage.removeItem(MAIL_FOR); location.replace('/app/'); }
    catch (x) {
      ssoErr.textContent = x.message; ssoErr.hidden = false;
      if (x.status === 410) { sessionStorage.removeItem(MAIL_FOR); codeForm.hidden = true; sent.hidden = true; open.hidden = false; }
    }
    btn.disabled = false;
  });
  open.addEventListener('click', () => { open.hidden = true; mail.hidden = false; mail.email.focus(); bot ??= guard(mail.querySelector('.ts'), 'login'); });
  mail.addEventListener('submit', async e => {
    e.preventDefault();
    const btn = mail.querySelector('[type=submit]');
    btn.disabled = true; ssoErr.hidden = true; sent.hidden = true;
    try { await call('/api/mail', 'POST', { email: mail.email.value, turnstile: await bot.token() }); mail.hidden = true; waitForLink(mail.email.value.trim()); codeForm.code.focus(); }
    catch (x) { ssoErr.textContent = x.message; ssoErr.hidden = false; }
    bot.reset();
    btn.disabled = false;
  });
  const code = new URLSearchParams(location.search).get('fehler');
  if (code) {
    ssoErr.textContent = code.startsWith('unbestaetigt-')
      ? `Deine E-Mail-Adresse bei ${code.endsWith('discord') ? 'Discord' : 'Google'} ist nicht bestätigt. Bestätige sie dort und versuch es noch einmal, oder melde dich per E-Mail-Link an.`
      : { abgebrochen: 'Anmeldung abgebrochen.', aus: 'Diese Anmeldung ist noch nicht eingerichtet.', link: 'Der Link ist abgelaufen oder ungültig. Lass dir einen neuen schicken.' }[code] || 'Die Anmeldung hat nicht geklappt. Versuch es noch einmal.';
    ssoErr.hidden = false;
    history.replaceState(null, '', location.pathname + location.hash);
  }
}

// Every Mathebattle account gets its own colour, always the same for the same name.
const hue = s => [...s].reduce((a, c) => (a * 31 + c.charCodeAt(0)) % 360, 7);
const face = (name, big, label = name.slice(0, 1).toUpperCase()) => h('span', { class: 'face' + (big ? ' big' : ''), style: `--h:${hue(name)}`, 'aria-hidden': 'true' }, label);
const home = () => (location.hash && location.hash !== '#/' ? (location.hash = '#/') : route());

// The user at the top right: the Mathebattle account in use, otherwise the e-mail. Leads to the account page.
function header(email) {
  const name = acc()?.username || email || '';
  who.textContent = name;
  avatar.textContent = name.slice(0, 1).toUpperCase();
  avatar.style.setProperty('--h', hue(name));
  logoutBtn.hidden = !acc();
  userBox.hidden = false;
}

// Link the Mathebattle account; on success Inari plays with it right away.
function addAccount() {
  const err = h('p', { class: 'error', role: 'alert', hidden: '' });
  const form = h('form', { class: 'stack', onsubmit: async e => {
    e.preventDefault();
    const btn = form.querySelector('[type=submit]');
    btn.disabled = true; err.hidden = true;
    try { useAccount(await call('/api/accounts', 'POST', { username: form.username.value.trim(), password: form.password.value })); dlg.close(); home(); }
    catch (x) { err.textContent = x.message; err.hidden = false; btn.disabled = false; }
  } },
    h('label', { class: 'field' }, 'Benutzername', h('span', { class: 'input' }, h('input', { name: 'username', autocomplete: 'username', required: '' }))),
    h('label', { class: 'field' }, 'Passwort', h('span', { class: 'input' }, h('input', { name: 'password', type: 'password', autocomplete: 'current-password', required: '' }))),
    err,
    h('div', { class: 'sheet__actions' },
      h('button', { class: 'btn ghost', type: 'button', onclick: () => dlg.close() }, 'Abbrechen'),
      h('button', { class: 'btn primary', type: 'submit' }, 'Hinzufügen')));
  const dlg = h('dialog', { class: 'sheet', 'aria-label': 'MatheBattle-Konto verknüpfen' },
    h('h2', {}, 'MatheBattle-Konto verknüpfen'), form,
    h('p', { class: 'fine' }, 'Benutzername und Passwort speichern wir verschlüsselt. Der Schlüssel liegt nicht in der Datenbank.'));
  dlg.addEventListener('close', () => dlg.remove());
  document.body.append(dlg);
  dlg.showModal();
  form.username.focus();
}

// Which tool? One tile per tool; for now only MatheBattle, with the one linked account (or adding it).
function pickerView(me) {
  const err = h('p', { class: 'error', role: 'alert', hidden: '' });
  const a = me.accounts[0];
  const open = async btn => {
    if (!a) return addAccount();
    btn.disabled = true; err.hidden = true;
    try { useAccount(await call(`/api/accounts/${a.id}/login`, 'POST')); route(); }
    catch (x) { err.textContent = x.message; err.hidden = false; btn.disabled = false; }
  };
  show(h('section', { class: 'picker' },
    h('h1', {}, 'Was machst du heute?'),
    h('ul', { class: 'profiles' },
      h('li', {}, h('button', { class: 'profile', type: 'button', onclick: e => open(e.currentTarget) },
        face('MatheBattle', true, 'MB'), h('span', { class: 'profile__name' }, 'MatheBattle'),
        h('small', {}, a ? a.username : 'Konto verknüpfen'))),
      h('li', {}, h('button', { class: 'profile', type: 'button', onclick: () => (location.hash = '#/kahoot') },
        face('Kahoot', true, 'K!'), h('span', { class: 'profile__name' }, 'Kahoot'),
        h('small', {}, 'Mit PIN beitreten')))),
    err,
    h('a', { class: 'btn', href: '#/konto' }, 'Konto verwalten')));
}

// Right and wrong answers of the AI ("Battle lösen") and of the user, side by side.
function scoreboard(c) {
  const side = (label, r, w) => {
    const n = r + w, pct = n ? Math.round((100 * r) / n) : null;
    return h('div', { class: 'score' },
      h('p', { class: 'eyebrow' }, label),
      h('b', { class: 'score__pct' }, `${pct ?? 0} %`),
      h('span', { class: 'score__sub' }, 'richtig'),
      h('div', { class: 'score__bar', 'aria-hidden': 'true' }, h('i', { style: `width:${pct ?? 0}%` })),
      h('dl', {}, h('dt', {}, 'Richtig'), h('dd', {}, r), h('dt', {}, 'Falsch'), h('dd', {}, w), h('dt', {}, 'Gesamt'), h('dd', {}, n)));
  };
  const all = c.ai_right + c.ai_wrong + c.human_right + c.human_wrong;
  return h('div', {},
    h('div', { class: 'scores' }, side('KI', c.ai_right, c.ai_wrong), side('Du selbst', c.human_right, c.human_wrong)),
    h('p', { class: 'fine' }, all ? `${all} Aufgaben über Inari abgegeben, davon ${c.ai_right + c.human_right} richtig.` : 'Noch keine Aufgabe über Inari abgegeben.'));
}

// The account page, always reachable from the user at the top right.
const WAYS = { google: 'Google', discord: 'Discord', email: 'E-Mail-Link' };
const wayIcon = k => document.getElementById('t-login').content.querySelector(k === 'email' ? '#mail-open svg' : `a[href="/auth/${k}"] svg`).cloneNode(true);
function settingsView(me) {
  const err = h('p', { class: 'error', role: 'alert', hidden: '' });
  const oops = x => { err.textContent = x.message; err.hidden = false; };
  const leave = () => { sessionStorage.removeItem(ACC); sessionStorage.removeItem(SESSION); };
  const remove = async a => {
    if (!confirm(`${a.username} aus deinem Konto entfernen? Das Passwort wird bei uns gelöscht.`)) return;
    try { await call(`/api/accounts/${a.id}`, 'DELETE'); if (acc()?.id === a.id) leave(); route(); } catch (x) { oops(x); }
  };
  const signOut = async () => { await call('/api/logout', 'POST').catch(() => {}); leave(); home(); };
  const erase = async () => {
    if (!confirm('Dein Inari-Konto mit dem gespeicherten MatheBattle-Zugang löschen? Das lässt sich nicht rückgängig machen.')) return;
    try { await call('/api/me', 'DELETE'); leave(); home(); } catch (x) { oops(x); }
  };
  show(h('section', { class: 'settings' },
    back('Zurück', '#/'),
    h('div', { class: 'settings__head' }, face(me.email, true),
      h('div', {}, h('p', { class: 'eyebrow' }, 'Dein Inari-Konto'), h('h1', {}, me.email))),
    h('h2', {}, 'MatheBattle-Konto'),
    h('ul', { class: 'rows' },
      me.accounts.map(a => h('li', {}, face(a.username),
        h('span', { class: 'row__main' }, a.username, acc()?.id === a.id ? h('small', {}, 'Gerade aktiv') : null),
        h('button', { class: 'btn ghost danger', type: 'button', 'aria-label': `${a.username} entfernen`, onclick: () => remove(a) }, 'Entfernen'))),
      me.accounts.length ? null : h('li', {}, h('button', { class: 'btn', type: 'button', onclick: addAccount }, '+ Konto verknüpfen'))),
    h('h2', {}, 'Anmelden mit'),
    h('ul', { class: 'rows' }, Object.entries(WAYS).map(([k, label]) => h('li', {}, wayIcon(k),
      h('span', { class: 'row__main' }, label),
      h('span', { class: 'tag' + (me.providers.includes(k) ? ' on' : '') }, me.providers.includes(k) ? 'Verbunden' : 'Nicht genutzt')))),
    h('p', { class: 'fine' }, 'Google, Discord und E-Mail-Link mit derselben bestätigten Adresse landen automatisch in diesem Konto.'),
    h('h2', {}, 'Deine Statistik'),
    scoreboard(me.stats),
    err,
    h('div', { class: 'acc-foot' },
      h('button', { class: 'btn', type: 'button', onclick: signOut }, 'Abmelden'),
      h('button', { class: 'btn danger', type: 'button', onclick: erase }, 'Konto löschen'))));
}

let filter = 'open', query = '';
let battleNames = null; // Mathebattle cuts long titles on the battle page ("…Ex..."); the list has them whole
async function battlesView() {
  loading();
  const { battles } = await api('/api/battles');
  battleNames = new Map(battles.map(b => [b.id, b.name]));
  loadProgress();
  const open = battles.filter(b => isOpen(b));
  const soon = open.filter(b => daysLeft(b.end) <= 3);
  const name = acc()?.username || '';

  const list = h('div');
  const draw = () => {
    const q = query.toLowerCase();
    const shown = battles.filter(b => (filter === 'open' ? isOpen(b) : !isOpen(b)) && b.name.toLowerCase().includes(q));
    const courses = new Map();
    for (const b of shown) courses.set(b.course, [...(courses.get(b.course) || []), b]);
    let i = 0;
    list.replaceChildren(...(shown.length ? [...courses].map(([course, items]) => h('section', { class: 'course' },
      h('h2', {}, course || 'Ohne Kurs', h('span', { class: 'count' }, String(items.length))),
      h('ul', { class: 'grid' }, items.map(b => stagger(card(b), i++))))) : [h('p', { class: 'empty' }, filter === 'open' ? 'Gerade ist kein Battle offen. Frieden.' : 'Nichts gefunden.')]));
  };
  const TABS = ['open', 'past'];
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
  chips.append(chip('open', 'Offen'), chip('past', 'Vorbei'));
  // swipe left / right switches the tab
  swipe = { left: () => TABS.indexOf(filter) < TABS.length - 1 && pick(TABS[TABS.indexOf(filter) + 1], 1), right: () => TABS.indexOf(filter) > 0 && pick(TABS[TABS.indexOf(filter) - 1], -1) };
  const nOpen = h('b', {}, '0'), nAll = h('b', {}, '0');
  const total = h('p', { class: 'lead' }); // filled in once progress comes in (below)

  show(
    h('div', { class: 'hero' },
      h('div', {}, h('p', { class: 'eyebrow' }, 'Deine Battles'), h('h1', {}, name ? `Hallo ${name.split(/[-_ ]/)[0]}.` : 'Hallo.'),
        h('p', { class: 'lead' }, open.length ? `${open.length} ${open.length === 1 ? 'Battle ist' : 'Battles sind'} gerade offen${soon.length ? `, ${soon.length} davon enden in den nächsten drei Tagen` : ''}.` : 'Gerade ist kein Battle offen.'), total),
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

  // Progress per battle: only a battle's own page has it, so it is fetched after the list shows, a few at a time.
  // A battle that is over no longer changes: its progress is kept in this browser and never fetched again.
  const sum = () => {
    const known = battles.filter(b => progress.has(b.id)).map(b => progress.get(b.id));
    if (!known.length) return;
    const done = known.reduce((s, p) => s + p.done, 0), goal = known.reduce((s, p) => s + p.goal, 0);
    total.textContent = `${known.filter(p => p.done >= p.goal).length} von ${known.length} Battles erledigt, ${goal ? Math.round((100 * done) / goal) : 100} % aller Aufgaben.`;
  };
  sum();
  const queue = [...open, ...battles.filter(b => !isOpen(b) && !progress.has(b.id))];
  // the page swap is animated, so the list is not on the page yet: stop on leaving, not on "not shown"
  const here = location.hash;
  const worker = async () => {
    for (let b; location.hash === here && (b = queue.shift());) {
      const { battle } = await api(`/api/battles/${b.id}`).catch(() => ({}));
      if (!battle?.types.length) continue;
      progress.set(b.id, { done: battle.types.reduce((s, t) => s + Math.min(t.correct, t.goal), 0), goal: battle.types.reduce((s, t) => s + t.goal, 0) });
      if (!isOpen(b)) saveProgress();
      list.querySelector(`[data-prog="${b.id}"]`)?.replaceChildren(progRing(b.id));
      sum();
    }
  };
  [1, 2, 3, 4].forEach(worker);
}

// battle id -> { done, goal } right answers, for the account in use; past battles are kept in localStorage
const PROG = () => `mp_prog_${acc()?.id}`;
let progress = new Map(), progressFor = null;
function loadProgress() {
  if (progressFor === PROG()) return;
  progressFor = PROG();
  progress = new Map(Object.entries(JSON.parse(localStorage.getItem(progressFor) || '{}')).map(([k, v]) => [Number(k), v]));
}
const saveProgress = () => localStorage.setItem(progressFor, JSON.stringify(Object.fromEntries(progress)));
function progRing(id) {
  const p = progress.get(id);
  if (!p) return '';
  const pct = p.goal ? (100 * Math.min(p.done, p.goal)) / p.goal : 100;
  return ring(pct, '', `sm${pct >= 100 ? ' done' : ''}`);
}

function card(b) {
  loadProgress();
  const days = daysLeft(b.end), open = isOpen(b);
  const pill = days == null ? h('span', { class: 'pill' }, 'Gruppe')
    : !open ? h('span', { class: 'pill' }, 'vorbei')
    : days <= 3 ? h('span', { class: 'pill soon' }, days === 0 ? `endet heute${b.time ? ` um ${b.time}` : ''}` : days === 1 ? 'noch 1 Tag' : `noch ${days} Tage`)
    : h('span', { class: 'pill open' }, 'offen');
  return h('li', {}, h('button', { class: `card ${open ? 'is-open' : days == null ? '' : 'is-past'}`, onclick: () => (location.hash = `#/battle/${b.id}`) },
    h('div', { class: 'card__top' }, pill, h('span', { 'data-prog': b.id }, progRing(b.id))),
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
  // which task types "Battle lösen" works through; only those that still miss right answers can be picked
  const sel = new Set(), open = battle.types.filter(t => t.missing > 0);
  const solveBtn = h('button', { class: 'btn primary', disabled: '', onclick: () => (location.hash = `#/solve/${id}?types=${[...sel].join(',')}`) }, 'Battle lösen', svg(ARROW));
  const allBtn = h('button', { class: 'btn ghost', type: 'button', onclick: () => {
    const on = sel.size < open.length;
    view.querySelectorAll('.pick input:not(:disabled)').forEach(c => { c.checked = on; c.dispatchEvent(new Event('change')); });
  } }, 'Alle auswählen');
  if (!open.length) allBtn.disabled = true;
  const pickChanged = (t, c) => {
    c.checked ? sel.add(t.id) : sel.delete(t.id);
    solveBtn.disabled = !sel.size;
    allBtn.textContent = sel.size === open.length && open.length ? 'Alle abwählen' : 'Alle auswählen';
  };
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
      solveBtn, allBtn,
      h('span', {}, 'Löst die ausgewählten Aufgabentypen automatisch, bis jeder fertig ist. Zählt wie bei MatheBattle.'
        + (battle.penalty && battle.penalty !== 'Nein' ? ' Achtung: Bei diesem Battle gibt es Abzug bei Fehlern.' : ''))),
    h('h2', {}, 'Aufgabentypen', h('span', { class: 'count' }, String(battle.types.length))),
    h('ul', { class: 'types' }, battle.types.map((t, i) => {
      const p = t.goal ? (100 * Math.min(t.correct, t.goal)) / t.goal : 0;
      const [, num, name] = t.name.match(/^(\d+)\s+(.*)$/) || [, '', t.name];
      const box = h('input', { type: 'checkbox', 'aria-label': `${name} auswählen` });
      if (!(t.missing > 0)) box.disabled = true;
      box.addEventListener('change', () => pickChanged(t, box));
      return stagger(h('li', { class: 'type-row' }, h('label', { class: 'pick', title: t.missing > 0 ? 'Zum automatischen Lösen auswählen' : 'Schon fertig gelöst' }, box), h('button', { class: 'type', onclick: () => (location.hash = `#/play/${id}?type=${t.id}`) },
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

// ---- the AI at work: shared by "Battle lösen" and "Lösungsweg erklären" ----
const sleep = ms => new Promise(r => setTimeout(r, ms));
const wait = ms => sleep(calm.matches ? Math.min(ms, 300) : ms);
const anim = (el, frames, opts) => (calm.matches || !el.animate ? null : el.animate(frames, { easing: 'cubic-bezier(.2,.7,.2,1)', fill: 'both', ...opts }));
const aurora = () => h('div', { class: 'aurora', 'aria-hidden': 'true' }, h('i'), h('i'), h('i'));
const cardIn = card => anim(card, [{ opacity: 0, transform: 'translateX(60px) rotateY(-14deg) scale(.94)', filter: 'blur(10px)' }, { opacity: 1, transform: 'none', filter: 'blur(0)' }], { duration: 750 });
const panelIn = panel => anim(panel, [{ opacity: 0, transform: 'translateX(-40px)' }, { opacity: 1, transform: 'none' }], { duration: 600 });

// The AI column: an orb, a status line and the steps as a timeline.
function aiPanel(onClose) {
  const status = h('span', { class: 'panel__status' }, 'Lese die Aufgabe …');
  const orb = h('div', { class: 'orb', 'aria-hidden': 'true' }, h('i'), h('i'), h('i'));
  const steps = h('ol', { class: 'panel__steps' });
  const panel = h('div', { class: 'solve__panel' },
    h('div', { class: 'panel__head' }, orb, h('div', {}, h('p', { class: 'eyebrow' }, 'KI-Lösung'), status),
      onClose ? h('button', { class: 'btn ghost panel__close', type: 'button', onclick: onClose }, 'Schließen') : null),
    steps);
  // scroll only inside the column: scrollIntoView would also nudge the (locked) page
  const follow = () => panel.scrollTo({ top: panel.scrollHeight, behavior: calm.matches ? 'auto' : 'smooth' });
  return { panel, status, orb, steps, follow };
}

// The AI solves the task on `card`: a light scans the task, the steps are typed out, the result pops up.
// Returns { result, resCard } (result: the "Ergebnis: …" line, null if the AI gave none), or null once alive() is false.
// pre: the AI's answer when it was already fetched ahead of time.
async function aiSolve(task, ai, card, alive, pre) {
  const { status, orb, steps, panel, follow } = ai;
  card.classList.add('scanning'); orb.classList.add('busy');
  const frame = card.querySelector('.figure iframe');
  const phrases = [frame ? 'Schaue mir das Schaubild an …' : 'Lese die Aufgabe …', 'Suche den Ansatz …', 'Rechne …', 'Prüfe die Rechnung …', 'Fast fertig …'];
  let k = 0;
  const cycle = setInterval(() => { status.textContent = phrases[Math.min(++k, phrases.length - 1)]; anim(status, [{ opacity: 0, transform: 'translateY(6px)' }, { opacity: 1, transform: 'none' }], { duration: 300 }); }, 1800);
  let r;
  try {
    if (pre) r = pre;
    else {
      // the AI also gets the drawn diagram, once the iframe has sent its snapshot
      for (let i = 0; frame && !snaps.has(frame) && i < 30; i++) await sleep(100);
      r = await api('/api/explain', { ticket: task.answer.ticket, image: frame ? snaps.get(frame) : undefined });
    }
  } finally { clearInterval(cycle); card.classList.remove('scanning'); orb.classList.remove('busy'); }
  if (!alive()) return null;
  const lines = r.text.split(/\n+/).map(l => l.trim()).filter(Boolean);
  const result = lines.findLast(l => /^Ergebnis:/.test(l)) ?? null;
  status.textContent = 'So geht’s:';
  for (const [i, l] of lines.filter(l => l !== result).entries()) {
    const m = l.match(/^(\d+)[.)]\s*(.*)$/);
    const txt = h('span', { class: 'step__text' });
    steps.querySelector('.step.active')?.classList.remove('active');
    steps.append(h('li', { class: 'step active' }, h('b', { class: 'step__num' }, m ? m[1] : String(i + 1)), txt)); follow();
    await typeText(txt, m ? m[2] : l);
    follow();
    await wait(500);
    if (!alive()) return null;
  }
  steps.querySelector('.step.active')?.classList.remove('active');
  if (!result) { status.textContent = 'Die KI hat kein Ergebnis geliefert.'; orb.classList.add('off'); return { result: null }; }
  const value = result.replace(/^Ergebnis:\s*/, '').trim();
  // an empty result is an answer too (no solution: the field stays empty), so say it out loud
  const resCard = h('div', { class: 'result-card' }, h('span', {}, 'Ergebnis'),
    value ? h('b', {}, value) : h('b', { class: 'none' }, 'Keine Lösung, das Feld bleibt leer'));
  panel.append(resCard); follow();
  anim(resCard, [{ opacity: 0, transform: 'scale(.6)' }, { opacity: 1, transform: 'scale(1.06)', offset: .7 }, { opacity: 1, transform: 'scale(1)' }], { duration: 600 });
  await wait(900);
  return { result, resCard };
}

// Puts the result into the fields so you can watch it: it flies over from the result card and is typed in.
// false once alive() turns false.
async function typeResult(result, fields, card, resCard, alive) {
  fillResult(result, fields);
  const shown = fields.filter(f => f.offsetParent !== null);
  const values = shown.map(f => f.value);
  shown.forEach(f => { if (f.tagName === 'INPUT') f.value = ''; });
  // bring the first field to the middle of the task card (long hints below it must not push it out of sight)
  if (shown[0]) {
    const fr = shown[0].getBoundingClientRect(), cr = card.getBoundingClientRect();
    card.scrollTo({ top: card.scrollTop + fr.top - cr.top - card.clientHeight / 2 + fr.height / 2, behavior: calm.matches ? 'auto' : 'smooth' });
  }
  await wait(450);
  if (values.some(Boolean)) await fly(resCard.querySelector('b'), shown[0]);
  for (const [i, f] of shown.entries()) {
    f.classList.remove('typed');
    f.classList.add('typing');
    if (f.tagName === 'INPUT') for (const c of values[i]) { f.value += c; await wait(85); }
    else await wait(500);
    if (!values[i]) await wait(900); // empty on purpose: let the glow show it
    f.classList.replace('typing', 'typed');
    f.dispatchEvent(new Event('input', { bubbles: true })); // e.g. the live preview of a term
    if (!alive()) return false;
  }
  return true;
}

// Mathebattle's verdict with its effects: confetti and a green flash when right, a red flash and a shake when wrong.
function verdictFx(stage, card, el, verdict, burst = 90) {
  anim(el, [{ opacity: 0, transform: 'scale(.5)' }, { opacity: 1, transform: 'scale(1.1)', offset: .6 }, { opacity: 1, transform: 'scale(1)' }], { duration: 550 });
  stage.classList.remove('flash-ok', 'flash-bad'); void stage.offsetWidth;
  if (verdict === 'right') {
    stage.classList.add('flash-ok');
    const b = el.getBoundingClientRect();
    confetti(b.left + b.width / 2, b.top + b.height / 2, burst);
  } else if (verdict === 'wrong') {
    stage.classList.add('flash-bad');
    anim(card, [0, -12, 10, -8, 6, -3, 0].map(x => ({ transform: `translateX(${x}px)` })), { duration: 500, fill: 'none' });
  }
}

// "Battle lösen": works through the picked task types until each has its right answers. For every task:
// show it, let the AI solve it, reveal the steps one by one, type the result in and hand it in. The user only watches (or cancels).
// Layout: the AI's solution on the left, the task on the right.
async function solveView(id, picked) {
  loading(true);
  const { battle } = await api(`/api/battles/${id}`);
  // left: right answers still needed; tries: tasks fetched (a few spare ones for tasks Inari cannot fill in or errors)
  const todo = battle.types.filter(t => picked.includes(String(t.id)) && t.missing > 0).map(t => ({ ...t, left: t.missing, wrong: 0, tries: 0, done: false }));
  const total = todo.reduce((s, t) => s + t.missing, 0);
  const hash = location.hash;
  let solved = 0, wrongTotal = 0, streak = 0, best = 0, stopped = false;
  const started = Date.now();
  const alive = () => !stopped && location.hash === hash;
  const bar = h('div', { class: 'solve__bar' }, h('i'));
  const count = h('b', {}, '0');
  const streakEl = h('span', { class: 'solve__streak', hidden: '' });
  const stage = h('section', { class: 'solve' });
  const progress = () => {
    bar.firstChild.style.width = `${total ? (100 * solved) / total : 100}%`;
    count.textContent = solved;
    anim(count, [{ transform: 'scale(1.8)', color: 'var(--ok)' }, { transform: 'scale(1)' }], { duration: 600, fill: 'none' });
  };
  const title = h('h1', {}, battle.title);
  const root = h('div', { class: 'task solving' },
    aurora(),
    h('div', { class: 'task__top' },
      h('div', { class: 'task__title' }, h('p', { class: 'eyebrow' }, 'Battle lösen'), title),
      h('div', { class: 'solve__progress', role: 'status' }, h('span', {}, 'gelöst ', count, ` von ${total}`, streakEl), bar),
      h('button', { class: 'btn ghost', onclick: () => { stopped = true; location.hash = `#/battle/${id}`; } }, 'Abbrechen')),
    stage);
  show(root);
  progress();
  stage.replaceChildren(h('div', { class: 'type-intro' }, h('p', { class: 'eyebrow' }, 'Einen Moment'), h('h2', {}, 'Aufgaben werden vorbereitet …')));

  // Three Mathebattle sessions fetch and solve tasks ahead of time. Each session is its own login, so each gets
  // a different task, and each holds at most one task: it fetches the next one once its task is handed in.
  // The screen still goes type by type: a later type's task waits until every earlier type is finished.
  const extra = acc() ? await Promise.all([0, 1].map(() => call(`/api/accounts/${acc().id}/login`, 'POST').then(a => ({ session: a.session }), () => null))) : [];
  const slots = [mainSlot, ...extra.filter(Boolean)];
  const park = h('div', { 'aria-hidden': 'true', style: 'position:fixed;left:-10000px;top:0;width:640px;height:480px' }); // diagrams drawn out of sight for the AI
  document.body.append(park);
  let poke = () => {};
  const changed = () => new Promise(r => (poke = r));
  addEventListener('hashchange', () => poke(), { once: true }); // leaving must not leave the loop waiting
  const busyWith = t => slots.filter(s => s.item?.t === t).length;
  // every free session takes the first unfinished type that needs more tasks than are already being prepared
  const fill = () => {
    for (const s of slots) if (!s.item && alive()) {
      const t = todo.find(t => !t.done && t.tries < t.missing + 4 && busyWith(t) < t.left);
      if (!t) break;
      t.tries++;
      s.item = { t, ready: prepare(s, t) };
    }
    poke();
  };
  // a task no longer needed: its session takes a new one only once the old request is through
  const drop = s => { const old = s.item; s.item = { stale: true }; old.ready.then(() => { s.item = null; fill(); }); };
  fill();

  for (const [n, t] of todo.entries()) {
    let intro = false;
    // after the second wrong answer the type stays as it is and the next one starts
    while (alive() && t.left > 0 && t.wrong < 2) {
      const mine = slots.filter(s => s.item?.t === t);
      if (!mine.length) {
        if (t.tries >= t.missing + 4 && !slots.some(s => s.item?.stale)) break;
        await changed(); continue;
      }
      const s = await Promise.race(mine.map(s => s.item.ready.then(() => s)));
      if (!alive()) break;
      if (!intro) {
        intro = true;
        const name = t.name.replace(/^\d+\s+/, '');
        title.textContent = name;
        await typeIntro(n, name);
      }
      try {
        const { task, r, error } = await s.item.ready;
        if (error) throw error;
        const v = await solveOne(t, task, r, s);
        if (v === 'right') t.left--; else if (v === 'wrong') t.wrong++;
      } catch (e) {
        (stage.querySelector('.panel__steps') ?? stage).append(h('p', { class: 'notice' }, e.message)); await wait(2000);
      }
      s.item = null; fill();
    }
    t.done = true;
    for (const s of slots) if (s.item?.t === t) drop(s);
    fill();
  }
  park.remove();
  if (!alive()) return;
  // the finish: same world as the solving (aurora, glow), a ring that fills up, tiles that count up, confetti in waves
  const pct = total ? (100 * solved) / total : 0, secs = Math.round((Date.now() - started) / 1000);
  const all = solved === total && total > 0;
  const tile = (label, to, suffix = '', cls = '') => {
    const n = h('b', {}, '0');
    setTimeout(() => countUp(n, to), 900);
    return [h('div', { class: `done__tile ${cls}` }, h('span', {}, label), h('div', {}, n, suffix)), n];
  };
  const tiles = [tile('gelöst', solved, ` / ${total}`, 'ok'), tile('Fehler', wrongTotal, '', wrongTotal ? 'bad' : ''), tile('beste Serie', best), tile('Minuten', Math.max(1, Math.round(secs / 60)))];
  show(h('div', { class: 'task solving solve__done' },
    aurora(),
    h('div', { class: 'done__burst', 'aria-hidden': 'true' }),
    h('div', { class: 'done__card' },
      ring(pct, 'geschafft', pct >= 100 ? 'done big' : 'big'),
      h('p', { class: 'eyebrow' }, all ? 'Battle gelöst' : 'Fertig'),
      h('h1', { class: 'done__title' }, all ? (wrongTotal ? 'Alles erledigt.' : 'Perfekt. Kein einziger Fehler.') : solved ? 'Gut gelaufen.' : 'Diesmal hat es nicht geklappt.'),
      h('div', { class: 'done__tiles' }, tiles.map(([el], i) => stagger(el, i + 4))),
      h('button', { class: 'btn primary done__btn', onclick: () => (location.hash = `#/battle/${id}`) }, 'Zurück zum Battle', svg(ARROW)))));
  if (solved) [300, 1100, 1900].forEach((t, i) => setTimeout(() => alive() && confetti(innerWidth * [.5, .25, .75][i], innerHeight * .35, i ? 120 : 220), t));

  // a big card that announces the next task type
  async function typeIntro(n, name) {
    const card = h('div', { class: 'type-intro' }, h('p', { class: 'eyebrow' }, `Aufgabentyp ${n + 1} von ${todo.length}`), h('h2', {}, name));
    stage.replaceChildren(card);
    await wait(1700);
    await anim(card, [{ opacity: 1 }, { opacity: 0, transform: 'scale(1.08)', filter: 'blur(8px)' }], { duration: 350 })?.finished;
  }

  // fetches a task of type t in session s and lets the AI solve it: { task, r } (r: the AI's answer, none
  // when Inari cannot fill the task in) or { error }. Never rejects.
  async function prepare(s, t) {
    try {
      const { task } = await api(`/api/battles/${id}/play`, { type: String(t.id) }, true, s);
      if (!task.questionHtml) throw new Error('Diese Aufgabe konnte nicht gelesen werden.');
      const drawn = task.answer?.fields.some(f => f.type === 'hidden' && !['rsid', 'no_wertung'].includes(f.name));
      if (!task.answer || drawn || !h('div', {}, clean(task.answer.html, true)).querySelector('input, select') || !alive()) return { task };
      const fig = splitTask(task.questionHtml).figure;
      let image;
      if (fig) {
        // the AI also gets the drawn diagram: draw it out of sight and wait for its snapshot
        const f = figure(fig), frame = f.querySelector('iframe');
        park.append(f);
        for (let i = 0; !snaps.has(frame) && i < 30; i++) await sleep(100);
        image = snaps.get(frame); f.remove();
      }
      return { task, r: await api('/api/explain', { ticket: task.answer.ticket, image }, true, s) };
    } catch (error) { return { error }; }
  }

  // one task, already fetched in session s; Mathebattle's verdict ('right', 'wrong'), or false when it was not handed in
  async function solveOne(t, task, r, s) {
    const wrongs = t.wrong;
    const { figure: fig, text } = splitTask(task.questionHtml);
    const fieldsBox = task.answer ? h('div', { class: 'answer__fields' }, clean(task.answer.html, true)) : null;
    const visible = fieldsBox ? [...fieldsBox.querySelectorAll('input, select')] : [];
    visible.forEach(f => { f.tabIndex = -1; if (f.tagName === 'INPUT') f.readOnly = true; });
    const countSel = fieldsBox?.querySelector('select[name="anzahl"]');
    const rows = () => fieldsBox.querySelectorAll('[data-opt]').forEach(r => { r.style.display = +r.dataset.opt < +countSel.value ? '' : 'none'; });
    if (countSel) { countSel.addEventListener('change', rows); rows(); }
    const drawn = task.answer?.fields.some(f => f.type === 'hidden' && !['rsid', 'no_wertung'].includes(f.name));

    // left: the AI's solution; right: the task
    const ai = aiPanel();
    const submit = h('div', { class: 'btn primary solve__submit' }, 'Abgeben');
    const card = h('div', { class: 'solve__task' },
      fig ? h('div', { class: 'figures' }, figure(fig)) : null,
      question(text),
      fieldsBox ? h('div', { class: 'answer' }, fieldsBox, submit) : null);
    stage.replaceChildren(ai.panel, card);
    cardIn(card); panelIn(ai.panel);
    if (!visible.length || drawn) { ai.status.textContent = 'Diese Aufgabe kann Inari nicht ausfüllen. Nächste …'; ai.orb.classList.add('off'); await wait(2200); return false; }
    await wait(900);
    const got = await aiSolve(task, ai, card, alive, r);
    if (!got) return false;
    if (!got.result) { await wait(2200); return false; }
    if (!await typeResult(got.result, visible, card, got.resCard, alive)) return false;
    await wait(700);
    if (!alive()) return false;

    // hand in
    anim(submit, [{ transform: 'scale(1)' }, { transform: 'scale(.92)' }, { transform: 'scale(1)' }], { duration: 300, fill: 'none' });
    submit.classList.add('checking');
    submit.textContent = 'Wird geprüft …';
    const fields = {};
    for (const el of visible) if (el.name && el.offsetParent !== null) fields[el.name] = el.value;
    const res = (await api('/api/check', { ticket: task.answer.ticket, fields, ai: true }, true, s)).result || {};
    const ok = res.verdict === 'right';
    const verdict = h('div', { class: `verdict big ${res.verdict || ''}`, role: 'status' }, h('b', {}, ok ? 'Richtig!' : res.verdict === 'wrong' ? 'Leider falsch.' : 'Abgegeben.'));
    submit.replaceWith(verdict);
    card.scrollTo({ top: card.scrollHeight, behavior: calm.matches ? 'auto' : 'smooth' });
    verdictFx(stage, card, verdict, res.verdict, 70 + Math.min(streak + 1, 6) * 20);
    if (ok) {
      solved++; streak++; best = Math.max(best, streak); progress();
      if (streak >= 2) {
        streakEl.hidden = false; streakEl.textContent = `${streak}er-Serie`;
        anim(streakEl, [{ transform: 'scale(0) rotate(-20deg)' }, { transform: 'scale(1.3) rotate(4deg)', offset: .6 }, { transform: 'scale(1)' }], { duration: 600, fill: 'none' });
      }
    } else if (res.verdict === 'wrong') {
      wrongTotal++; streak = 0; streakEl.hidden = true;
      if (wrongs === 1) ai.panel.append(h('p', { class: 'notice' }, 'Zweiter Fehler: Dieser Typ bleibt, wie er ist.'));
    }
    await wait(1800);
    await anim(stage, [{ opacity: 1 }, { opacity: 0, transform: 'translateY(-14px)', filter: 'blur(6px)' }], { duration: 350 })?.finished;
    stage.replaceChildren();
    stage.getAnimations().forEach(a => a.cancel());
    return res.verdict;
  }
}
// types text out letter by letter (whole words at once when the line is long, so it never drags)
async function typeText(el, s) {
  if (calm.matches) return (el.textContent = s);
  const per = s.length > 90 ? 2 : 1;
  for (let i = 0; i < s.length; i += per) { el.textContent = s.slice(0, i + per); await new Promise(r => setTimeout(r, 16)); }
}
// a copy of the result flies from the result card into the answer field
async function fly(from, to) {
  if (calm.matches || !from || !to) return;
  const a = from.getBoundingClientRect(), b = to.getBoundingClientRect();
  const ghost = h('b', { class: 'fly' }, from.textContent);
  Object.assign(ghost.style, { left: `${a.left}px`, top: `${a.top}px` });
  document.body.append(ghost);
  const dx = b.left + 12 - a.left, dy = b.top + (b.height - a.height) / 2 - a.top;
  await ghost.animate([
    { transform: 'translate(0,0) scale(1)', opacity: 1 },
    { transform: `translate(${dx / 2}px, ${dy / 2 - 80}px) scale(1.4)`, opacity: 1, offset: .5 },
    { transform: `translate(${dx}px, ${dy}px) scale(.9)`, opacity: .2 },
  ], { duration: 800, easing: 'cubic-bezier(.5,0,.3,1)' }).finished;
  ghost.remove();
  to.animate?.([{ boxShadow: '0 0 0 0 rgba(242, 85, 44,.9)' }, { boxShadow: '0 0 0 18px rgba(242, 85, 44,0)' }], { duration: 600 });
}
// a burst of confetti from one point, on a canvas over the page that removes itself
function confetti(x, y, n = 90) {
  if (calm.matches) return;
  const c = h('canvas', { class: 'confetti', 'aria-hidden': 'true' });
  c.width = innerWidth * devicePixelRatio; c.height = innerHeight * devicePixelRatio;
  document.body.append(c);
  const g = c.getContext('2d'); g.scale(devicePixelRatio, devicePixelRatio);
  const colors = ['#f2552c', '#7fd1a0', '#e8c170', '#f08a8a', '#c3a6ff', '#f6efe4'];
  const parts = Array.from({ length: n }, () => {
    const a = Math.random() * Math.PI * 2, v = 4 + Math.random() * 9;
    return { x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v - 5, r: Math.random() * 6, vr: (Math.random() - .5) * .4, w: 5 + Math.random() * 6, hgt: 3 + Math.random() * 4, c: colors[Math.floor(Math.random() * colors.length)] };
  });
  const t0 = performance.now();
  const step = t => {
    const k = (t - t0) / 1800;
    g.clearRect(0, 0, innerWidth, innerHeight);
    for (const p of parts) {
      p.vy += .28; p.vx *= .985; p.x += p.vx; p.y += p.vy; p.r += p.vr;
      g.save(); g.globalAlpha = Math.max(0, 1 - k); g.translate(p.x, p.y); g.rotate(p.r); g.fillStyle = p.c; g.fillRect(-p.w / 2, -p.hgt / 2, p.w, p.hgt); g.restore();
    }
    k < 1 ? requestAnimationFrame(step) : c.remove();
  };
  requestAnimationFrame(step);
  setTimeout(() => c.remove(), 2500); // in case no frames are rendered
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

  const submit = h('button', { class: 'btn primary', type: 'submit' }, 'Abgeben');
  async function send(e) {
    e.preventDefault();
    if (term && !term.value.trim() && !confirm('Du hast noch nichts eingegeben. Trotzdem abgeben?')) return;
    const fields = {};
    for (const el of visible) if (el.name && el.offsetParent !== null) fields[el.name] = el.value;
    submit.disabled = true; submit.textContent = 'Wird geprüft …'; submit.classList.add('checking');
    try {
      const r = await api('/api/check', { ticket: task.answer.ticket, fields });
      if (r.next) taskView(r.next, { label, backTo, stats: r.stats || stats, again, result: r.result });
      else showResult(r.result);
    } catch (err) { submit.disabled = false; submit.textContent = 'Abgeben'; submit.classList.remove('checking'); alert(err.message); }
  }
  const verdictText = v => (v === 'right' ? 'Richtig!' : v === 'wrong' ? 'Leider falsch.' : 'Abgegeben.');
  const banner = result && (result.verdict || result.messageHtml)
    ? h('div', { class: `verdict ${result.verdict || ''}`, role: 'status' }, h('b', {}, verdictText(result.verdict)), result.messageHtml ? h('div', {}, clean(result.messageHtml)) : null)
    : null;
  // Mathebattle answers with its own solution: shown in place of the task, with the next task one click away
  function showResult(res) {
    const next = h('button', { class: 'btn primary', type: 'button', onclick: again }, 'Nächste Aufgabe', svg(ARROW));
    const v = h('div', { class: `verdict big ${res.verdict || ''}`, role: 'status' }, h('b', {}, verdictText(res.verdict)));
    side.replaceChildren(v, ...(res.messageHtml ? [h('div', { class: 'question solution' }, clean(res.messageHtml))] : []), next);
    card.scrollTop = 0;
    verdictFx(stage, card, v, res.verdict);
    next.focus();
  }

  // "Lösungsweg erklären": the AI column opens on the left and solves the task the same way "Battle lösen" does
  let ai = null;
  const explainBtn = h('button', { class: 'btn ghost explain-btn', type: 'button', onclick: explain }, 'Lösungsweg erklären');
  function closeAi() { ai?.panel.remove(); ai = null; stage.classList.remove('with-panel'); explainBtn.disabled = false; }
  async function explain() {
    if (ai) return;
    const mine = ai = aiPanel(closeAi);
    const alive = () => ai === mine && mine.panel.isConnected;
    explainBtn.disabled = true;
    stage.classList.add('with-panel'); stage.prepend(mine.panel); panelIn(mine.panel);
    try {
      const got = await aiSolve(task, mine, card, alive);
      if (!got?.result || !alive()) return;
      const note = h('p', { class: 'panel__note' }, 'Die KI kann sich verrechnen. Prüf die Schritte, bevor du abgibst.');
      // empty fields get the result right away; what you typed is never overwritten without a click
      const empty = visible.every(f => f.tagName === 'SELECT' || f.offsetParent === null || !f.value.trim());
      if (empty) { mine.panel.append(note); mine.follow(); await typeResult(got.result, visible, card, got.resCard, alive); }
      else {
        const put = h('button', { class: 'btn primary', type: 'button', onclick: async () => { put.remove(); await typeResult(got.result, visible, card, got.resCard, alive); } }, 'Ergebnis einfügen');
        mine.panel.append(put, note); mine.follow();
      }
    } catch (e) { if (alive()) { mine.status.textContent = e.message; mine.orb.classList.add('off'); } }
  }

  // The whole task fits on one screen: no scrolling (body:has(.task) in app.css).
  const side = h('div', { class: 'task__side' },
    banner,
    question(text),
    ok
      ? h('form', { class: 'answer', onsubmit: send }, fieldsBox, term ? preview : null, submit, explainBtn)
      : h('p', { class: 'notice' }, drawn ? 'Bei dieser Aufgabe zeichnest du die Antwort ins Schaubild. Das kann Inari noch nicht.' : 'Diese Eingabeart unterstützt Inari noch nicht.'),
    // Mathebattle often prints its own input hint under the field; ours only when it does not
    term && !fieldsBox.querySelector('.comment') ? h('p', { class: 'hint' }, h('span', {}, 'Potenzen mit ', h('kbd', {}, '^'), ', mal mit ', h('kbd', {}, '*'))) : null);
  const card = h('div', { class: `solve__task ${fig ? 'has-fig' : ''}` }, fig ? h('div', { class: 'figures' }, figure(fig)) : null, side);
  const stage = h('section', { class: 'solve manual' }, card);
  show(h('div', { class: 'task solving' },
    aurora(),
    h('div', { class: 'task__top' },
      back('Zurück', backTo),
      h('div', { class: 'task__title' }, h('p', { class: 'eyebrow' }, label + (task.points ? ` · ${task.points} Punkte` : '')), h('h1', {}, task.type || 'Aufgabe')),
      statsBar(stats),
      h('button', { class: 'btn ghost', onclick: again }, label === 'Battle' ? 'Andere Aufgabe' : 'Neue Aufgabe')),
    stage));
  cardIn(card);
  // the answer just given: its effects once the new page is on screen
  if (banner) setTimeout(() => banner.isConnected && verdictFx(stage, card, banner, result.verdict), 450);
  // on phones the keyboard would cover half the task, so only focus with a mouse
  if (ok && matchMedia('(pointer: fine)').matches) visible[0].focus();
}

// Deeper pages slide in from the right, going back slides from the left.
// Kahoot: join a live game with PIN and nickname and answer on the coloured tiles.
// The worker (/api/kahoot) gets Kahoot's token; this opens Kahoot's socket and speaks its Bayeux messages.
let kahootWs = null;
// a bare socket close leaves the player standing in the lobby until Kahoot times out; the Bayeux disconnect removes them at once
const kahootBye = () => { const ws = kahootWs; kahootWs = null; if (!ws) return; try { ws.bye?.(); } catch {} ws.close(); };
addEventListener('pagehide', kahootBye); // tab closed, reloaded or left for another site
const KAHOOT_END = {
  'signed-out': 'Du bist nicht mehr angemeldet.', changed: 'Kahoot lässt uns gerade nicht rein. Versuch es später noch einmal.',
  'two-step': 'Dieses Spiel will die Zwei-Schritt-Bestätigung, die geht hier noch nicht.', 'no-game': 'Zu dieser PIN läuft kein Spiel.',
};
// When the host turns on the name generator, Kahoot expects a generated name (not a typed one), just like its own app. Any name works as long as usingNamerator is true.
const KAHOOT_WORDS = [['Flinke', 'Kluge', 'Wilde', 'Mutige', 'Schnelle', 'Freche', 'Starke', 'Coole', 'Rote', 'Blaue'], ['Füchse', 'Wölfe', 'Löwen', 'Tiger', 'Adler', 'Pandas', 'Haie', 'Bären', 'Falken', 'Drachen']];
const kahootName = () => { const [a, b] = KAHOOT_WORDS; return a[Math.random() * a.length | 0] + b[Math.random() * b.length | 0] + (Math.random() * 90 + 10 | 0); };
const plain = t => typeof t === 'string' ? t.replace(/<[^>]*>/g, '').trim() : '';
const TILES = [['Dreieck', '▲', '#e21b3c'], ['Raute', '◆', '#1368ce'], ['Kreis', '●', '#d89e00'], ['Quadrat', '■', '#26890c']];
function kahootView(err) {
  const form = h('form', { class: 'stack', onsubmit: e => {
    e.preventDefault();
    localStorage.setItem('mp_kahoot_nick', form.nick.value.trim());
    kahootPlay(form.pin.value.replace(/\D/g, ''), form.nick.value.trim());
  } },
    h('label', { class: 'field' }, 'Game-PIN', h('span', { class: 'input' }, h('input', { name: 'pin', inputmode: 'numeric', autocomplete: 'off', pattern: '[0-9 ]{4,12}', required: '' }))),
    h('label', { class: 'field' }, 'Nickname', h('span', { class: 'input' }, h('input', { name: 'nick', maxlength: '15', autocomplete: 'nickname', required: '' }))),
    err && h('p', { class: 'error', role: 'alert' }, err),
    h('button', { class: 'btn primary', type: 'submit' }, 'Beitreten', svg(ARROW)));
  show(h('section', { class: 'kahoot' }, h('button', { class: 'back', onclick: logout }, svg(BACK), 'Tools'), h('h1', {}, 'Kahoot'), form));
  form.nick.value = localStorage.getItem('mp_kahoot_nick') || '';
  form.pin.focus();
}
let kahootTry = 0;
async function kahootPlay(pin, nick) {
  const stage = h('div', { class: 'kahoot__stage', 'aria-live': 'polite' });
  const crumb = h('p', { class: 'eyebrow' }, `PIN ${pin} · ${nick}`);
  show(h('section', { class: 'kahoot' }, h('button', { class: 'back', onclick: () => route() }, svg(BACK), 'Verlassen'), crumb, stage));
  const say = (title, line) => stage.replaceChildren(h('div', { class: 'kahoot__msg' }, h('h2', {}, title), line && h('p', {}, line)));
  say('Verbinde …');
  const mine = ++kahootTry;
  // the token comes from our worker (kahoot.it lets no other site ask for it), the socket goes straight to Kahoot
  const t = await call(`/api/kahoot?pin=${pin}`).catch(e => e);
  if (mine !== kahootTry || location.hash !== '#/kahoot') return; // left meanwhile
  if (!t.token) return kahootView(KAHOOT_END[t.message] || 'Kahoot ist gerade nicht erreichbar.');
  // host uses the name generator: the typed name is not allowed there, so we join with a generated one like Kahoot's app
  if (t.namerator) nick = kahootName();
  crumb.textContent = `PIN ${pin} · ${nick}`;
  const ws = kahootWs = new WebSocket(`wss://kahoot.it/cometd/${pin}/${t.token}`);
  let id = 0, cid, sync = { l: 0, o: 0 }, joined = false, answered = false, over = null, picked = null;
  const send = m => ws.send(JSON.stringify([{ clientId: cid, ...m, id: String(++id) }]));
  const ctl = data => send({ channel: '/service/controller', data: { gameid: pin, host: 'kahoot.it', ...data } });
  ws.bye = () => cid && send({ channel: '/meta/disconnect' });
  const ping = ack => send({ channel: '/meta/connect', ext: { ack, timesync: { ...sync, tc: Date.now() } } });
  const leave = (title, line) => { over = [title, line]; ws.close(); };
  ws.onopen = () => send({ channel: '/meta/handshake', version: '1.0', minimumVersion: '1.0', supportedConnectionTypes: ['websocket', 'long-polling'],
    advice: { timeout: 60000, interval: 0 }, ext: { ack: true, timesync: { tc: Date.now(), l: 0, o: 0 } } });
  ws.onmessage = e => JSON.parse(e.data).forEach(m => {
    const d = m.data, c = typeof d?.content === 'string' ? JSON.parse(d.content || '{}') : {};
    if (m.channel === '/meta/handshake') {
      if (!m.clientId) return leave('Kahoot lässt uns gerade nicht rein.');
      cid = m.clientId;
      const t = m.ext.timesync, l = Math.round((Date.now() - t.tc - t.p) / 2);
      sync = { l, o: t.ts - t.tc - l };
      send({ channel: '/meta/connect', advice: { timeout: 0 }, ext: { ack: 0, timesync: { ...sync, tc: Date.now() } } });
    } else if (m.channel === '/meta/connect' && m.ext) {
      if (!joined) {
        joined = true;
        ctl({ type: 'login', name: nick.replace(/\u200B/g, ''), content: JSON.stringify({ device: { userAgent: navigator.userAgent, screen: { width: screen.width, height: screen.height } } }) });
      }
      ping(m.ext.ack);
    } else if (m.channel === '/service/status' && d?.status === 'LOCKED') leave('Das Spiel ist gesperrt.', 'Die Lehrkraft lässt gerade niemanden mehr rein.');
    else if (m.channel === '/service/controller' && d?.type === 'loginResponse') {
      if (d.error) return leave(/duplicate/i.test(d.description) ? 'Den Namen gibt es in diesem Spiel schon.' : 'Beitritt abgelehnt.', d.description);
      ctl({ type: 'message', id: 16, content: JSON.stringify({ usingNamerator: !!t.namerator }) });
      say(`Du bist drin, ${nick}!`, t.namerator ? 'Diesen Namen hat der Zufallsgenerator vergeben. Siehst du ihn vorne?' : 'Siehst du deinen Namen vorne? Gleich geht es los.');
    } else if (m.channel === '/service/player' && d) {
      if (d.id === 9) say('Los geht’s!', 'Die erste Frage kommt gleich.');
      else if (d.id === 1) question(c, true);
      else if (d.id === 2) question(c);
      else if (d.id === 4 && !answered) say('Zeit ist um.');
      else if (d.id === 8) say(c.isCorrect ? `Richtig! +${c.points ?? 0}` : 'Leider falsch.', [c.totalScore != null && `${c.totalScore} Punkte`, c.rank && `Platz ${c.rank}`].filter(Boolean).join(' · '));
      else if (d.id === 3) say('Spiel vorbei!', [c.rank && `Du bist auf Platz ${c.rank}`, c.totalScore != null && `${c.totalScore} Punkte`].filter(Boolean).join(' · '));
      else if (d.id === 5) say('Noch eine Runde!', 'Warte, bis es wieder losgeht.');
      else if (d.id === 10) leave(c.kickCode ? 'Du wurdest aus dem Spiel entfernt.' : 'Das Spiel ist zu Ende.');
    }
  });
  // Kahoot gives an image as a URL or as {id|url}; ids live on its media host
  const pic = x => { const u = typeof x === 'string' ? x : x?.url || (x?.id && `https://media.kahoot.it/${x.id}`); return /^https:\/\//.test(u || '') ? u : null; };
  // ready = id 1 ("get ready"): show what Kahoot already told us; a tile picked now is sent the moment the question starts (id 2)
  function question(c, ready) {
    const type = c.gameBlockType || c.type || 'quiz', qi = c.questionIndex ?? c.gameBlockIndex, label = qi >= 0 ? `Frage ${qi + 1}` : 'Frage';
    const n = c.numberOfChoices ?? c.choices?.length ?? c.quizQuestionAnswers?.[qi] ?? 4;
    answered = false;
    const pick = picked; picked = null;
    // Kahoot sends title, image and choices only when the host turned on "show questions on players' devices"
    const title = plain(c.title), img = pic(c.image), choices = (c.choices ?? []).map(x => ({ text: plain(x?.answer), img: pic(x?.image) }));
    const head = [h('p', { class: 'eyebrow' }, label), title && h('h2', { class: 'kahoot__q' }, title)];
    const pict = img && h('img', { class: 'kahoot__img', src: img, alt: plain(c.imageMetadata?.altText) || 'Bild zur Frage' });
    // shortcut: only single-choice questions (quiz, true/false, poll); the other kinds (multiple select, puzzle, text, slider) come later
    if (!['quiz', 'survey'].includes(type) || n < 1) return stage.replaceChildren(...[...head, pict].filter(Boolean),
      h('p', { class: 'kahoot__note' }, ready ? 'Gleich geht es los.' : 'Diese Frage-Art geht hier noch nicht. Antworte diesmal vorne oder lass sie aus.'));
    const answer = choice => {
      answered = true;
      ctl({ type: 'message', id: 45, content: JSON.stringify({ type, choice, questionIndex: qi, meta: { lag: sync.l || 30 } }) });
      say('Antwort ist raus.', 'Mal sehen, ob sie stimmt …');
    };
    if (!ready && pick != null && pick < n) return answer(pick);
    if (ready && !title && !img && !choices.length) return say(label, 'Lies die Frage vorne.');
    stage.replaceChildren(...[...head, ready && h('p', { class: 'kahoot__note' }, 'Tipp schon jetzt an: Deine Wahl geht raus, sobald die Frage startet.')].filter(Boolean),
      h('div', { class: 'kahoot__body' }, pict, h('div', { class: 'kahoot__tiles' }, TILES.slice(0, Math.min(n, 4)).map(([name, sym, col], choice) => {
        const ch = choices[choice] || {};
        return h('button', { type: 'button', style: `--c:${col}`, ...(ready && { 'aria-pressed': 'false' }), 'aria-label': ch.text ? `${name}: ${ch.text}` : name, onclick: e => {
          if (!ready) return answer(choice);
          picked = choice; // tapping again on another tile changes the pick
          for (const b of e.currentTarget.parentElement.children) b.setAttribute('aria-pressed', b === e.currentTarget);
        } }, ch.img ? h('img', { src: ch.img, alt: ch.text || name }) : sym, ch.text && h('span', {}, ch.text));
      }))));
  }
  ws.onclose = e => {
    if (kahootWs !== ws) return; // the user left
    kahootWs = null;
    if (over) return stage.replaceChildren(h('div', { class: 'kahoot__msg' }, h('h2', {}, over[0]), over[1] && h('p', {}, over[1]),
      h('button', { class: 'btn primary', onclick: () => route() }, 'Neues Spiel')));
    kahootView(joined ? 'Die Verbindung zu Kahoot ist abgerissen.' : 'Kahoot ist gerade nicht erreichbar.');
  };
}

const depth = hash => (hash.startsWith('#/training') || hash.startsWith('#/play') || hash.startsWith('#/solve') ? 2 : hash.startsWith('#/battle') ? 1 : 0);
let lastDepth = depth(location.hash);
let swipe = null;
async function route() {
  const d = depth(location.hash);
  document.documentElement.dataset.dir = d < lastDepth ? 'back' : 'forward';
  lastDepth = d;
  swipe = null;
  const [path, q] = location.hash.slice(1).split('?');
  kahootBye(); kahootTry++; // leaving the page leaves the game
  if (path === '/kahoot') {
    const me = await call('/api/me').catch(() => null);
    if (!me) return loginView();
    header(me.email);
    return kahootView();
  }
  if (path === '/konto' || !acc() || !sessionStorage.getItem(SESSION)) {
    const me = await call('/api/me').catch(() => null);
    if (!me) return loginView();
    header(me.email);
    return (path === '/konto' ? settingsView : pickerView)(me);
  }
  header();
  const params = new URLSearchParams(q);
  let m;
  try {
    if ((m = path.match(/^\/battle\/(\d+)$/))) await battleView(m[1]);
    else if ((m = path.match(/^\/training\/(\d+)$/))) await trainingView(m[1], params.get('from'));
    else if ((m = path.match(/^\/play\/(\d+)$/))) await playView(m[1], params.get('type'));
    else if ((m = path.match(/^\/solve\/(\d+)$/))) await solveView(m[1], (params.get('types') || '').split(','));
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
  // no room left of the content: it stays in the row instead of lying on the title
  if (b.classList.contains('pinned') && x < b.offsetWidth + 16) return b.classList.remove('pinned');
  if (x > 0) b.style.translate = `${-x}px ${b.classList.contains('pinned') ? '-50%' : '0'}`;
}
addEventListener('resize', pinBack);
new MutationObserver(() => requestAnimationFrame(pinBack)).observe(view, { childList: true });
addEventListener('hashchange', route);
route();
// counts this tab as "live" on the landing page: a random id, no account
const LIVE = sessionStorage.getItem('mp_live') || crypto.randomUUID();
sessionStorage.setItem('mp_live', LIVE);
const ping = () => document.hidden || fetch(`/api/stats?id=${LIVE}`).catch(() => {});
ping(); setInterval(ping, 45_000);
