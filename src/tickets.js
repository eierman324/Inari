// Support tickets: each ticket is a private Discord channel in TICKET_CATEGORY. They open from the button in Discord,
// by e-mail to SUPPORT_MAIL (email handler below) or by the contact form. For mail tickets, what the team writes in the
// channel goes out by mail: the gateway relay in bot/ reports each message to /discord/relay, because a worker cannot
// keep Discord's gateway open. The user's replies come back into the channel by the email handler.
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
  await env.DB.prepare('UPDATE tickets SET channel = ? WHERE id = ?').bind(ch.id, id).run();
  const head = email
    ? `📧 **Ticket #${id} per Mail** von ${email}${subject ? `\n**Betreff:** ${subject}` : ''}\n<@&${env.TICKET_ROLE}>\n\n${text}\n\n-# Alles, was ihr hier schreibt, geht per Mail an ${email}. Interne Notizen beginnen mit //.`
    : `🎫 **Ticket #${id}** von <@${user}>. Beschreib hier dein Anliegen, <@&${env.TICKET_ROLE}> meldet sich.`;
  await say(env, ch.id, head, { components: CLOSE, allowed_mentions: { users: user ? [user] : [], roles: [env.TICKET_ROLE] } }, files);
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
      return `🔒 Ticket geschlossen von <@${who}>.`;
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
      content: '## 🎫 Support\nDu brauchst Hilfe mit MathePeace? Klick auf den Button. Dann bekommst du einen privaten Kanal, den nur du und das Team sehen.',
      components: [{ type: 1, components: [{ type: 2, style: 1, label: 'Ticket erstellen', emoji: { name: '🎫' }, custom_id: 'ticket:open' }] }],
    } });
    return json({ TICKET_GUILD: g, TICKET_CATEGORY: cat.id, panel: panel.id });
  }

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
          subject: `[Ticket #${t.id}] ${t.subject || 'Deine Anfrage bei MathePeace'}`,
          // shortcut: Discord's file links expire after about a day; attach the files to the mail if that bites
          text: `${text}${files.length ? '\n\nAnhänge:\n' + files.join('\n') : ''}\n\n${String(b.author ?? '').slice(0, 80) || 'Das Team'}\nMathePeace-Support\n\nAntworte einfach auf diese Mail.`,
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

// Quoted history and signatures under a reply stay out of the channel.
const QUOTE = /^(>|(Am|On) .{5,120}(schrieb|wrote)|-{2,} ?(Original|Ursprüngliche)|(Von|From): |Gesendet von )/m;
function reply(text = '') {
  const cut = text.slice(0, Math.max(0, text.search(QUOTE))).trim();
  return (cut || text.trim()).slice(0, 6000) || '(leere Mail)';
}

export async function inbound(message, env) {
  // out-of-office answers would bounce back and forth with our replies
  if (/^auto-/i.test(message.headers.get('auto-submitted') ?? '')) return;
  try {
    const mail = await PostalMime.parse(message.raw);
    const from = (mail.from?.address || message.from).trim().toLowerCase();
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
  } catch (e) {
    console.log('inbound', e.message);
    // the mail is not lost: to the operator's inbox if one is set up, else back to the sender
    if (env.FORWARD_TO) return message.forward(env.FORWARD_TO);
    message.setReject('Deine Mail konnte gerade nicht angenommen werden. Versuch es bitte später noch einmal.');
  }
}
