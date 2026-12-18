import { get, post, parseBattles, parseBattle, parseTask, parseStats, parseResult } from './mathebattle.js';
import { seal, open } from './crypto.js';
import { accounts, userId } from './accounts.js';
import { stats, count } from './stats.js';
import { contact } from './contact.js';
import { tickets, sweep } from './tickets.js';
import { kahoot } from './kahoot.js';

// The Mathebattle session cookies travel to the browser AES-GCM sealed, so the worker keeps no Mathebattle state.
// The task goes to the browser without its hidden fields; those come back sealed in a ticket,
// so the browser can neither read the CSRF token nor point the answer anywhere else.
async function withTicket(env, task) {
  if (!task.answer) return task;
  const { hidden, ...answer } = task.answer;
  const names = answer.fields.filter(f => f.type !== 'hidden').map(f => f.name);
  // q: the question without its scripts, kept for the AI explanation so /api/explain only ever explains a real task
  const q = (task.questionHtml || '').replace(/<script[\s\S]*?<\/script>/g, '').replace(/<canvas[\s\S]*?<\/canvas>/g, '[Schaubild]').slice(0, 8000);
  // f: the answer form as plain text ("y= [Feld term]"), so the AI writes its result in the shape the field expects
  const f = answer.html
    .replace(/<select\b[^>]*name=['"]([^'"]+)['"][^>]*>([\s\S]*?)<\/select>/g, (_, n, o) => ` [Auswahl ${n}: ${[...o.matchAll(/>([^<]*)<\/option>/g)].map(m => m[1].trim()).join(' | ')}] `)
    .replace(/<input\b[^>]*name=['"]([^'"]+)['"][^>]*>/g, ' [Feld $1] ')
    .replace(/<math[\s\S]*?<\/math>/g, m => m.replace(/<[^>]+>/g, ''))
    .replace(/<br\s*\/?>|<\/(p|div)>/g, '\n').replace(/<[^>]+>/g, '').replace(/[ \t]+/g, ' ').replace(/\n\s*/g, '\n').trim().slice(0, 2000);
  return { ...task, answer: { ...answer, ticket: await seal(env, { action: answer.action, hidden, names, q, f }) } };
}
const PROMPT = `Du hilfst Schülerinnen und Schülern, eine Mathe-Aufgabe zu verstehen. Die Aufgabe kommt als HTML mit MathML, bei Bedarf mit Bild.
Erkläre den Lösungsweg auf Deutsch in kurzen, nummerierten Schritten, so dass man ihn nachrechnen kann.
Schreibe nur Text, kein LaTeX und kein Markdown. Formeln schreibst du so, wie man sie eintippt: ^ für Potenzen, * für mal, / für Brüche, sqrt() für Wurzeln.
Unter der Aufgabe steht das Eingabeformular als Text, Felder als [Feld name], Auswahllisten als [Auswahl name: Optionen].
Schließe mit einer Zeile "Ergebnis: ..." mit genau dem, was man ins Feld tippt: ohne "f(x) =" oder "y =", wenn das schon vor dem Feld steht.
Bei genau einem Feld steht nach "Ergebnis:" nur der Wert, ohne Feldnamen (also "Ergebnis: x+2", nicht "term = x+2").
Bei mehreren Feldern nennst du jedes Feld mit der Beschriftung, die davor steht (z. B. "Zähler: 3; Nenner: 4"), bei Auswahllisten die passende Option, in der Reihenfolge der Felder im Formular und durch ";" getrennt.`;
async function explain(env, q, f, image) {
  const content = [{ type: 'text', text: `Aufgabe:\n${q}\n\nEingabeformular:\n${f || '(unbekannt)'}` }];
  // task images on mathebattle.de are public files; the diagram snapshot comes from the browser
  for (const m of q.matchAll(/src=['"](\/img\/[^'"]+)['"]/g)) content.push({ type: 'image_url', image_url: { url: 'https://mathebattle.de' + m[1] } });
  if (typeof image === 'string' && /^data:image\/png;base64,[A-Za-z0-9+/=]+$/.test(image) && image.length < 2_000_000)
    content.push({ type: 'image_url', image_url: { url: image } });
  const t0 = Date.now();
  const r = await fetch('https://api.deepseek.com/chat/completions', {
    method: 'POST',
    headers: { authorization: `Bearer ${env.DEEPSEEK_API_KEY}`, 'content-type': 'application/json' },
    body: JSON.stringify({ model: 'deepseek-flash', max_tokens: 20000, messages: [{ role: 'system', content: PROMPT }, { role: 'user', content }] }),
    signal: AbortSignal.timeout(90_000), // a hanging AI call would stall "Battle lösen" forever
  }).catch(e => { throw new Error(e.name === 'TimeoutError' ? 'Die KI hat zu lange gebraucht. Versuch es noch einmal.' : 'KI nicht erreichbar'); });
  if (!r.ok) throw new Error(`KI nicht erreichbar (${r.status})`);
  const body = await r.json();
  // timing for `wrangler tail`: no task text, no user
  console.log('explain', JSON.stringify({ ms: Date.now() - t0, images: content.length - 1, finish: body.choices?.[0]?.finish_reason, usage: body.usage }));
  const c = body.choices?.[0];
  const text = c?.message?.content?.trim();
  if (text) return text;
  // thinking can use up the whole budget before any answer is written
  throw new Error(c?.finish_reason === 'length' ? 'Die KI hat zu lange nachgedacht. Versuch es noch einmal.' : 'Die KI hat keine Erklärung geschickt. Versuch es noch einmal.');
}
const json = (data, status = 200) => Response.json(data, { status, headers: { 'cache-control': 'no-store' } });

export default {
  scheduled: (ev, env, ctx) => ctx.waitUntil(sweep(env)),
  async fetch(req, env, ctx) {
    const url = new URL(req.url);
    // old name: pages move to inari (302, temporary on purpose). POSTs (webhooks, Discord) and logins already under way stay.
    if (url.hostname === 'mathepeace.eierman.cc' && (req.method === 'GET' || req.method === 'HEAD') && !url.pathname.startsWith('/auth/'))
      return Response.redirect(`https://inari.eierman.cc${url.pathname}${url.search}`, 302);
    if (url.pathname === '/discord') return Response.redirect('https://discord.gg/wz9rEh5CEz', 302); // temporary on purpose: the invite may change
    try {
      const done = await accounts(req, env, url) ?? await contact(req, env, url) ?? await tickets(req, env, url, ctx) ?? await stats(req, env, url) ?? await kahoot(req, env, url);
      if (done) return done;
      if (url.pathname === '/api/battles' && req.method === 'GET') {
        const cookies = await open(env, req.headers.get('x-session'));
        const page = await get(cookies, '/');
        if (page.status !== 200) return json({ error: 'session expired' }, 401);
        const battles = parseBattles(page.html);
        // group battles show no end on the list, the others only the day; the start page has both ("von … bis 18.01.2027, 17:07").
        // Read only where it matters: no end, or an end within a day of now (whether it is over yet depends on the time)
        const near = b => { const [d, m, y] = b.end.split('.').map(Number); return Math.abs(Date.UTC(2000 + y, m - 1, d) - Date.now()) < 2 * 864e5; };
        await Promise.all(battles.filter(b => !b.end || near(b)).map(async b => {
          const p = await get(cookies, `/edu_battles/start/${b.id}`).catch(() => null);
          const bis = p?.status === 200 && parseBattle(p.html).playable?.match(/bis (\d\d)\.(\d\d)\.\d\d(\d\d)(?:,\s*(\d\d:\d\d))?/);
          if (bis) { b.end = `${bis[1]}.${bis[2]}.${bis[3]}`; b.time = bis[4] ?? null; }
        }));
        return json({ battles, session: await seal(env, cookies) });
      }
      const battle = url.pathname.match(/^\/api\/battles\/(\d+)$/);
      if (battle && req.method === 'GET') {
        const cookies = await open(env, req.headers.get('x-session'));
        const page = await get(cookies, `/edu_battles/start/${battle[1]}`);
        if (page.status !== 200) return json({ error: 'session expired' }, 401);
        return json({ battle: parseBattle(page.html), session: await seal(env, cookies) });
      }
      const training = url.pathname.match(/^\/api\/training\/(\d+)$/);
      if (training && req.method === 'GET') {
        const cookies = await open(env, req.headers.get('x-session'));
        const page = await get(cookies, `/edu_randomtasks/training_show/${training[1]}`);
        if (page.status !== 200) return json({ error: 'session expired' }, 401);
        return json({ task: await withTicket(env, parseTask(page.html)), session: await seal(env, cookies) });
      }
      // Start a battle round, like "Spielen!" on the battle's start page. type: a task type id, or none for a random one.
      const play = url.pathname.match(/^\/api\/battles\/(\d+)\/play$/);
      if (play && req.method === 'POST') {
        const cookies = await open(env, req.headers.get('x-session'));
        const { type } = await req.json();
        const start = await get(cookies, `/edu_battles/start/${play[1]}`);
        if (start.status !== 200) return json({ error: 'session expired' }, 401);
        const token = start.html.match(/name="_csrfToken"[^>]*value="([^"]+)"/)?.[1];
        const prot = start.html.match(/name="prot_id"[^>]*value="([^"]*)"/)?.[1] ?? '';
        if (!token) return json({ error: 'Dieses Battle kann gerade nicht gespielt werden.' }, 409);
        const page = await post(cookies, `/edu_battles/play/${play[1]}`, { _csrfToken: token, content_type: /^\d+$/.test(type ?? '') ? type : '', prot_id: prot });
        if (page.status !== 200) return json({ error: 'session expired' }, 401);
        return json({ task: await withTicket(env, parseTask(page.html)), stats: parseStats(page.html), session: await seal(env, cookies) });
      }
      // One answer, sent when the user presses "Abgeben". Only the task's own visible fields pass.
      if (url.pathname === '/api/check' && req.method === 'POST') {
        const cookies = await open(env, req.headers.get('x-session'));
        const { ticket, fields, ai } = await req.json();
        const t = await open(env, ticket);
        const form = { ...t.hidden };
        for (const n of t.names) if (typeof fields?.[n] === 'string') form[n] = fields[n].slice(0, 500);
        const page = await post(cookies, t.action, form);
        if (page.status !== 200) return json({ error: 'session expired' }, 401);
        const next = parseTask(page.html), result = parseResult(page.html);
        // statistics must never cost the user the answer
        if (env.DB) await count(env, await userId(env, req), ai === true, result.verdict).catch(e => console.log('count', e.message));
        return json({
          result, stats: parseStats(page.html),
          next: next.questionHtml ? await withTicket(env, next) : null,
          session: await seal(env, cookies),
        });
      }
      // Live preview of a typed term, via Mathebattle's own show_term.
      if (url.pathname === '/api/preview' && req.method === 'POST') {
        const cookies = await open(env, req.headers.get('x-session'));
        const { ticket, term } = await req.json();
        const t = await open(env, ticket);
        const page = await post(cookies, '/edu_randomtasks/show_term', { inp_term_str: String(term).slice(0, 300), x_str: 'x' }, { 'x-csrf-token': t.hidden._csrfToken ?? '', 'x-requested-with': 'XMLHttpRequest' });
        const math = page.status === 200 ? page.html.match(/<math[\s\S]*<\/math>/)?.[0] ?? null : null;
        return json({ math });
      }
      // AI explanation of one task (DeepSeek). The task text comes from the sealed ticket, never from the browser;
      // the browser may add a snapshot of the diagram it drew.
      if (url.pathname === '/api/explain' && req.method === 'POST') {
        await open(env, req.headers.get('x-session')); // logged-in users only
        if (!env.DEEPSEEK_API_KEY) return json({ error: 'Die KI-Erklärung ist noch nicht eingerichtet.' }, 503);
        const { ticket, image } = await req.json();
        const t = await open(env, ticket);
        return json({ text: await explain(env, t.q, t.f, image) });
      }
      if (url.pathname === '/api/page' && req.method === 'GET') {
        const cookies = await open(env, req.headers.get('x-session'));
        const page = await get(cookies, url.searchParams.get('path') || '/');
        return json({ ...page, session: await seal(env, cookies) });
      }
    } catch (e) {
      // Only the message, never the request body: it holds the password.
      return json({ error: e.name === 'TimeoutError' ? 'MatheBattle antwortet gerade nicht.' : e.message },e.message === 'login failed' ? 401 : 502);
    }
    return env.ASSETS.fetch(req);
  },
};
