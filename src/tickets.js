// Support tickets: each ticket is a private Discord channel in TICKET_CATEGORY. They open from the button in Discord,
// by e-mail to SUPPORT_MAIL (Resend webhook below) or by the contact form. For mail tickets, what the team writes in the
// channel goes out by mail: the gateway relay in bot/ reports each message to /discord/relay, because a worker cannot
// keep Discord's gateway open. The user's replies come back into the channel by that webhook.
import PostalMime from 'postal-mime';

const API = 'https://discord.com/api/v10';
const SEE = String(1024 | 2048 | 32768 | 65536); // view, send, attach files, read history
const CLOSE = [{ type: 1, components: [{ type: 2, style: 4, label: 'Ticket schließen', custom_id: 'ticket:close' }] }];
const json = (data, status = 200) => Response.json(data, { status, headers: { 'cache-control': 'no-store' } });
const num = id => String(id).padStart(4, '0');

async function discord(env, path, { method = 'GET', body } = {}) {
  const form = body instanceof FormData;
  const r = await fetch(API + path, {
    method, body: form ? body : body && JSON.stringify(body),
    headers: { authorization: `Bot ${env.DISCORD_BOT_TOKEN}`, ...(form ? {} : { 'content-type': 'application/json' }) },
  });
  // only the first part of the path: webhook paths hold the interaction token
  if (!r.ok) throw new Error(`Discord ${r.status} ${method} /${path.split('/')[1]} ${(await r.text()).slice(0, 200)}`);
  return r.status === 204 ? null : r.json();
}

// Discord takes 2000 characters per message; files go with the last part
async function say(env, channel, text, extra = {}, files = []) {
  const parts = text.match(/[\s\S]{1,1900}/g) ?? [''];
  for (const [i, content] of parts.entries()) {
    const last = i === parts.length - 1, payload = { content, allowed_mentions: { parse: [] }, ...(last ? extra : {}) };
    let body = payload;
    if (last && files.length) {
      body = new FormData();
      body.append('payload_json', JSON.stringify(payload));
      files.forEach((f, n) => body.append(`files[${n}]`, new Blob([f.content], { type: f.mimeType }), f.filename || `anhang-${n + 1}`));
    }
    await discord(env, `/channels/${channel}/messages`, { method: 'POST', body });
  }
}

// @everyone has the guild's id; the bot itself must keep seeing the channel
const overwrites = (env, user) => [
  { id: env.TICKET_GUILD, type: 0, deny: '1024' },
  { id: env.DISCORD_APP_ID, type: 1, allow: SEE },
  { id: env.TICKET_ROLE, type: 0, allow: SEE },
  ...(user ? [{ id: user, type: 1, allow: SEE }] : []),
];

export async function openTicket(env, { email = null, user = null, subject = null, text = '', mailId = null, files = [] }) {
  const id = await env.DB.prepare('INSERT INTO tickets (email, discord_user, subject, mail_id, created_at) VALUES (?, ?, ?, ?, ?) RETURNING id')
    .bind(email, user, subject, mailId, Date.now()).first('id');
  let ch;
  try {
    ch = await discord(env, `/guilds/${env.TICKET_GUILD}/channels`, { method: 'POST', body: {
      name: `ticket-${num(id)}`, type: 0, parent_id: env.TICKET_CATEGORY, permission_overwrites: overwrites(env, user),
      topic: email ? `Per Mail: ${email}${subject ? ' · ' + subject : ''}`.slice(0, 1024) : undefined,
    } });
  } catch (e) {
    await env.DB.prepare('DELETE FROM tickets WHERE id = ?').bind(id).run();
    throw e;
  }
  const head = email
    ? `📧 **Ticket #${id} per Mail** von ${email}${subject ? `\n**Betreff:** ${subject}` : ''}\n<@&${env.TICKET_ROLE}>\n\n${text}\n\n-# Alles, was ihr hier schreibt, geht per Mail an ${email}. Interne Notizen beginnen mit //.`
    : `🎫 **Ticket #${id}** von <@${user}>. Beschreib hier dein Anliegen, <@&${env.TICKET_ROLE}> meldet sich.`;
  try {
    await say(env, ch.id, head, { components: CLOSE, allowed_mentions: { users: user ? [user] : [], roles: [env.TICKET_ROLE] } }, files);
  } catch (e) {
    // no empty channel left behind; the next try starts clean
    await discord(env, `/channels/${ch.id}`, { method: 'DELETE' }).catch(() => {});
    await env.DB.prepare('DELETE FROM tickets WHERE id = ?').bind(id).run();
    throw e;
  }
  await env.DB.prepare('UPDATE tickets SET channel = ? WHERE id = ?').bind(ch.id, id).run();
  return { id, channel: ch.id };
}

async function verified(env, req, body) {
  const sig = req.headers.get('x-signature-ed25519'), ts = req.headers.get('x-signature-timestamp');
  if (!sig || !ts || !env.DISCORD_PUBLIC_KEY) return false;
  const hex = h => Uint8Array.from(h.match(/../g) ?? [], b => parseInt(b, 16));
  try {
    const key = await crypto.subtle.importKey('raw', hex(env.DISCORD_PUBLIC_KEY), { name: 'Ed25519' }, false, ['verify']);
    return await crypto.subtle.verify('Ed25519', key, hex(sig), new TextEncoder().encode(ts + body));
  } catch { return false; }
}

export async function tickets(req, env, url, ctx) {
  const p = url.pathname, m = req.method;
  if (p === '/discord/interactions' && m === 'POST') {
    const body = await req.text();
    if (!(await verified(env, req, body))) return new Response('bad signature', { status: 401 });
    const i = JSON.parse(body);
    if (i.type === 1) return json({ type: 1 });
    const who = i.member?.user?.id;
    // Discord waits 3 seconds at most: answer "thinking" now, finish in the background
    const later = (ephemeral, work) => {
      ctx.waitUntil(work()
        .catch(e => { console.log('ticket', e.message); return 'Das hat nicht geklappt. Versuch es gleich noch einmal.'; })
        .then(content => discord(env, `/webhooks/${i.application_id}/${i.token}/messages/@original`, { method: 'PATCH', body: { content, allowed_mentions: { parse: [] } } }))
        .catch(e => console.log('ticket', e.message)));
      return json({ type: 5, data: { flags: ephemeral ? 64 : 0 } });
    };
    if (i.type === 3 && i.data?.custom_id === 'ticket:open' && env.TICKET_OPENER && !i.member?.roles?.includes(env.TICKET_OPENER))
      return json({ type: 4, data: { content: 'Du kannst hier keine Tickets erstellen.', flags: 64 } });
    if (i.type === 3 && i.data?.custom_id === 'ticket:open') return later(true, async () => {
      const open = await env.DB.prepare('SELECT channel FROM tickets WHERE discord_user = ? AND closed_at IS NULL AND channel IS NOT NULL').bind(who).first('channel');
      if (open) return `Du hast schon ein offenes Ticket: <#${open}>`;
      return `Dein Ticket ist offen: <#${(await openTicket(env, { user: who })).channel}>`;
    });
    if (i.type === 3 && i.data?.custom_id === 'ticket:close') return later(false, async () => {
      const t = await env.DB.prepare('SELECT id, channel FROM tickets WHERE channel = ? AND closed_at IS NULL').bind(i.channel_id).first();
      if (!t) return 'Dieses Ticket ist schon geschlossen.';
      // the opener loses access, the team keeps the history
      await discord(env, `/channels/${t.channel}`, { method: 'PATCH', body: { name: `zu-${num(t.id)}`, permission_overwrites: overwrites(env) } });
      await env.DB.prepare('UPDATE tickets SET closed_at = ? WHERE id = ?').bind(Date.now(), t.id).run();
      return `🔒 Ticket geschlossen von <@${who}>. Der Kanal wird in Kürze gelöscht.`;
    });
    return json({ type: 4, data: { content: 'Das kenne ich nicht.', flags: 64 } });
  }

  const relayAuth = env.RELAY_SECRET && req.headers.get('authorization') === `Bearer ${env.RELAY_SECRET}`;
  // One-time setup: the ticket category with the support channel and its button. Answers the ids for wrangler.jsonc.
  if (p === '/discord/setup' && m === 'POST') {
    if (!relayAuth) return json({ error: 'unauthorized' }, 401);
    if (env.TICKET_CATEGORY) return json({ error: 'schon eingerichtet' }, 409);
    const guilds = await discord(env, '/users/@me/guilds');
    if (guilds.length !== 1) return json({ error: 'Der Bot muss auf genau einem Server sein.', guilds: guilds.map(g => g.name) }, 409);
    const g = guilds[0].id, team = { ...env, TICKET_GUILD: g };
    const cat = await discord(env, `/guilds/${g}/channels`, { method: 'POST', body: { name: '🎫 Support', type: 4, permission_overwrites: overwrites(team) } });
    const panel = await discord(env, `/guilds/${g}/channels`, { method: 'POST', body: {
      name: '🎫𝘚𝘶𝘱𝘱𝘰𝘳𝘵', type: 0, parent_id: cat.id,
      permission_overwrites: [...overwrites(team), ...(env.TICKET_OPENER ? [{ id: env.TICKET_OPENER, type: 0, allow: String(1024 | 65536), deny: '2048' }] : [])],
    } });
    await discord(env, `/channels/${panel.id}/messages`, { method: 'POST', body: {
      content: '## 🎫 Support\nDu brauchst Hilfe mit Inari? Klick auf den Button. Dann bekommst du einen privaten Kanal, den nur du und das Team sehen.',
      components: [{ type: 1, components: [{ type: 2, style: 1, label: 'Ticket erstellen', emoji: { name: '🎫' }, custom_id: 'ticket:open' }] }],
    } });
    return json({ TICKET_GUILD: g, TICKET_CATEGORY: cat.id, panel: panel.id });
  }

  if (p === '/resend/webhook' && m === 'POST') return resendWebhook(req, env);

  if (p === '/discord/relay') {
    if (!relayAuth) return json({ error: 'unauthorized' }, 401);
    // open mail tickets and their last mailed message, so the relay can catch up on what it missed
    if (m === 'GET') return json((await env.DB.prepare('SELECT channel, last_msg AS after FROM tickets WHERE email IS NOT NULL AND closed_at IS NULL AND channel IS NOT NULL').all()).results);
    if (m !== 'POST') return null;
    const b = await req.json();
    const t = await env.DB.prepare('SELECT * FROM tickets WHERE channel = ? AND email IS NOT NULL AND closed_at IS NULL').bind(String(b.channel)).first();
    if (!t || !/^\d{1,20}$/.test(b.id ?? '') || (t.last_msg && BigInt(b.id) <= BigInt(t.last_msg))) return json({ sent: false });
    const text = String(b.content ?? '').trim(), files = (Array.isArray(b.attachments) ? b.attachments : []).map(String).slice(0, 10);
    const send = !text.startsWith('//') && (text || files.length);
    if (send) {
      if (!env.RESEND_KEY || !env.MAIL_FROM) return json({ error: 'mail not set up' }, 503);
      const r = await fetch('https://api.resend.com/emails', {
        method: 'POST', headers: { authorization: `Bearer ${env.RESEND_KEY}`, 'content-type': 'application/json' },
        body: JSON.stringify({
          from: env.MAIL_FROM, to: [t.email], reply_to: env.SUPPORT_MAIL,
          subject: `[Ticket #${t.id}] ${t.subject || 'Deine Anfrage bei Inari'}`,
          // shortcut: Discord's file links expire after about a day; attach the files to the mail if that bites
          text: `${text}${files.length ? '\n\nAnhänge:\n' + files.join('\n') : ''}\n\n${String(b.author ?? '').slice(0, 80) || 'Das Team'}\nInari-Support\n\nAntworte einfach auf diese Mail.`,
          headers: t.mail_id ? { 'In-Reply-To': t.mail_id, References: t.mail_id } : undefined,
        }),
      });
      if (!r.ok) return json({ error: `Resend ${r.status}` }, 502);
    }
    await env.DB.prepare('UPDATE tickets SET last_msg = ? WHERE id = ?').bind(b.id, t.id).run();
    return json({ sent: !!send });
  }
  return null;
}

// Every minute (cron): closed tickets lose their channel and their row 30 seconds after closing at the earliest.
export async function sweep(env) {
  const { results } = await env.DB.prepare('SELECT id, channel FROM tickets WHERE closed_at < ?').bind(Date.now() - 30_000).all();
  for (const t of results) {
    // a channel someone already deleted by hand is gone too
    const gone = !t.channel || await discord(env, `/channels/${t.channel}`, { method: 'DELETE' }).then(() => true, e => / 404 /.test(e.message));
    if (gone) await env.DB.prepare('DELETE FROM tickets WHERE id = ?').bind(t.id).run();
  }
}

// Quoted history and signatures under a reply stay out of the channel.
const QUOTE = /^(>|(Am|On) .{5,120}(schrieb|wrote)|-{2,} ?(Original|Ursprüngliche)|(Von|From): |Gesendet von )/m;
function reply(text = '') {
  const cut = text.slice(0, Math.max(0, text.search(QUOTE))).trim();
  return (cut || text.trim()).slice(0, 6000) || '(leere Mail)';
}

// One received mail, raw MIME. Throws when it could not land in Discord, so Resend delivers it again later.
async function inbound(env, raw) {
  const mail = await PostalMime.parse(raw);
  // out-of-office answers would bounce back and forth with our replies
  if (/^auto-/i.test(mail.headers.find(h => h.key === 'auto-submitted')?.value ?? '')) return;
  const from = (mail.from?.address ?? '').trim().toLowerCase();
  if (!from) return;
  const text = reply(mail.text);
  const files = mail.attachments.filter(a => !a.related && a.content.byteLength <= 8_000_000).slice(0, 10);
  const n = mail.subject?.match(/\[Ticket #(\d+)\]/)?.[1];
  const t = n && await env.DB.prepare('SELECT id, channel FROM tickets WHERE id = ? AND email = ? AND closed_at IS NULL').bind(Number(n), from).first();
  if (t) {
    await say(env, t.channel, `📧 **Antwort per Mail:**\n\n${text}`, {}, files);
    await env.DB.prepare('UPDATE tickets SET mail_id = ? WHERE id = ?').bind(mail.messageId ?? null, t.id).run();
  } else {
    const subject = (mail.subject ?? '').replace(/^\s*((re|aw|fwd?|wg)\s*:\s*)+/i, '').trim().slice(0, 150) || null;
    await openTicket(env, { email: from, subject, text, mailId: mail.messageId ?? null, files });
  }
}

// Resend signs its webhooks the Svix way: HMAC-SHA256 over "id.timestamp.body" with the whsec_ secret.
async function signedByResend(env, req, body) {
  const id = req.headers.get('svix-id'), ts = req.headers.get('svix-timestamp'), sigs = req.headers.get('svix-signature') ?? '';
  if (!env.RESEND_WEBHOOK_SECRET || !id || !ts || Math.abs(Date.now() / 1000 - Number(ts)) > 300) return false;
  const key = await crypto.subtle.importKey('raw', Uint8Array.from(atob(env.RESEND_WEBHOOK_SECRET.replace(/^whsec_/, '')), c => c.charCodeAt(0)), { name: 'HMAC', hash: 'SHA-256' }, false, ['verify']);
  const data = new TextEncoder().encode(`${id}.${ts}.${body}`);
  for (const s of sigs.split(' ')) {
    const [v, b64] = s.split(',');
    if (v !== 'v1' || !b64) continue;
    try { if (await crypto.subtle.verify('HMAC', key, Uint8Array.from(atob(b64), c => c.charCodeAt(0)), data)) return true; } catch {}
  }
  return false;
}

// Mail to SUPPORT_MAIL arrives at Resend (the domain's MX); Resend tells us by webhook, the mail itself we fetch.
export async function resendWebhook(req, env) {
  const body = await req.text();
  if (!(await signedByResend(env, req, body))) return new Response('bad signature', { status: 401 });
  const ev = JSON.parse(body);
  const to = [...(ev.data?.to ?? []), ...(ev.data?.received_for ?? [])].map(a => String(a).toLowerCase());
  if (ev.type !== 'email.received' || !to.some(a => a.includes(env.SUPPORT_MAIL) || a.includes('mathepeace@eierman.cc'))) return json({ ok: true });
  // Resend delivers again after a timeout or an error: claim the mail so only one run makes the ticket.
  // A claim older than two minutes belongs to a run that died and may be taken over.
  const id = String(ev.data.email_id), now = Date.now();
  const claimed = await env.DB.prepare('INSERT INTO mails_seen (email_id, at) VALUES (?, ?) ON CONFLICT(email_id) DO UPDATE SET at = excluded.at WHERE done = 0 AND at < ? RETURNING email_id')
    .bind(id, now, now - 120_000).first();
  if (!claimed) {
    const done = await env.DB.prepare('SELECT done FROM mails_seen WHERE email_id = ?').bind(id).first('done');
    return done ? json({ ok: true }) : json({ error: 'in progress' }, 409); // still running: Resend asks again later
  }
  try {
    const auth = { authorization: `Bearer ${env.RESEND_KEY}` };
    const got = await fetch(`https://api.resend.com/emails/receiving/${encodeURIComponent(id)}`, { headers: auth });
    if (!got.ok) throw new Error(`Resend ${got.status}`);
    const raw = await fetch((await got.json()).raw.download_url);
    if (!raw.ok) throw new Error(`raw ${raw.status}`);
    await inbound(env, await raw.arrayBuffer());
    await env.DB.prepare('UPDATE mails_seen SET done = 1 WHERE email_id = ?').bind(id).run();
    return json({ ok: true });
  } catch (e) {
    console.log('inbound', e.message);
    await env.DB.prepare('DELETE FROM mails_seen WHERE email_id = ?').bind(id).run();
    return json({ error: 'later' }, 500);
  }
}
