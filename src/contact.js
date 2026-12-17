// Contact form on /impressum: the second quick way to reach the operator next to e-mail (§ 5 DDG).
// The message opens a support ticket in Discord (tickets.js). Without Discord, or when Discord fails, it goes to
// CONTACT_TO by Resend with the sender's address as reply-to, so no message is lost.
import { human } from './turnstile.js';
import { openTicket } from './tickets.js';

const EMAIL =/^[^\s@]{1,64}@[^\s@]+\.[^\s@]{2,}$/;
const json = (data, status = 200) => Response.json(data, { status, headers: { 'cache-control': 'no-store' } });

export async function contact(req, env, url) {
  if (url.pathname !== '/api/kontakt' || req.method !== 'POST') return null;
  const body = await req.json().catch(() => ({}));
  // bots fill every field; people never see this one
  if (body.website) return json({ ok: true });
  const email = String(body.email ?? '').trim().toLowerCase();
  const text = String(body.nachricht ?? '').trim();
  if (email.length > 254 || !EMAIL.test(email)) return json({ error: 'Das sieht nicht wie eine E-Mail-Adresse aus.' }, 400);
  if (text.length < 5) return json({ error: 'Schreib bitte eine Nachricht.' }, 400);
  if (text.length > 5000) return json({ error: 'Die Nachricht ist zu lang (höchstens 5000 Zeichen).' }, 400);
  if (env.MAIL_LIMIT && !(await env.MAIL_LIMIT.limit({ key: 'kontakt:' + (req.headers.get('cf-connecting-ip') || 'local') })).success)
    return json({ error: 'Zu viele Nachrichten. Warte eine Minute.' }, 429);
  const bot = await human(env, req, url, body.turnstile, 'kontakt');
  if (bot) return json({ error: bot[0] }, bot[1]);
  if (env.DISCORD_BOT_TOKEN) {
    try { await openTicket(env, { email, subject: 'Kontaktformular', text }); return json({ ok: true }); }
    catch (e) { console.log('kontakt ticket', e.message); }
  }
  if (!env.RESEND_KEY || !env.MAIL_FROM) return json({ error: 'Das Formular ist gerade nicht eingerichtet. Schreib bitte eine E-Mail.' }, 503);
  const r = await fetch('https://api.resend.com/emails', {
    method: 'POST', headers: { authorization: `Bearer ${env.RESEND_KEY}`, 'content-type': 'application/json' },
    body: JSON.stringify({
      from: env.MAIL_FROM, to: [env.CONTACT_TO || 'mathepeace@eierman.cc'], reply_to: email,
      subject: 'Kontaktformular MathePeace', text: `Von: ${email}\n\n${text}`,
    }),
  });
  if (!r.ok) return json({ error: 'Die Nachricht ging gerade nicht raus. Versuch es gleich noch einmal oder schreib eine E-Mail.' }, 502);
  return json({ ok: true });
}
