// Gateway relay for MathePeace support tickets. Runs on the NAS because a Cloudflare worker cannot keep Discord's gateway
// open. It only reports what the team writes in ticket channels to the worker (/discord/relay), which mails it to
// the user of a mail ticket and drops everything else. Same bot and token as the worker; no port to open.
import { Client, Events, GatewayIntentBits } from 'discord.js';

const { DISCORD_BOT_TOKEN, RELAY_SECRET, TICKET_CATEGORY, WORKER_URL = 'https://mathepeace.eierman.cc' } = process.env;
if (!DISCORD_BOT_TOKEN || !RELAY_SECRET || !TICKET_CATEGORY) throw new Error('DISCORD_BOT_TOKEN, RELAY_SECRET and TICKET_CATEGORY are required');
const auth = { authorization: `Bearer ${RELAY_SECRET}` };

async function relay(m) {
  if (m.author.bot || m.channel.parentId !== TICKET_CATEGORY) return;
  const r = await fetch(`${WORKER_URL}/discord/relay`, {
    method: 'POST', headers: { ...auth, 'content-type': 'application/json' },
    body: JSON.stringify({ channel: m.channelId, id: m.id, author: m.member?.displayName ?? m.author.username, content: m.content, attachments: m.attachments.map(a => a.url) }),
  }).catch(e => ({ ok: false, status: e.message }));
  if (!r.ok) console.log('relay failed', m.channelId, m.id, r.status);
}

// Messages written while the relay was down or the worker failed. The worker skips what it already mailed.
// shortcut: a message older than one that already went out is not retried; fine while one person answers at a time
async function catchUp() {
  const open = await fetch(`${WORKER_URL}/discord/relay`, { headers: auth }).then(r => r.ok ? r.json() : []).catch(() => []);
  for (const { channel, after } of open) {
    const ch = await client.channels.fetch(channel).catch(() => null);
    const missed = ch && await ch.messages.fetch({ after: after ?? '0', limit: 100 }).catch(() => null);
    for (const m of [...(missed?.values() ?? [])].sort((a, b) => (BigInt(a.id) < BigInt(b.id) ? -1 : 1))) await relay(m);
  }
}

const client = new Client({ intents: [GatewayIntentBits.Guilds, GatewayIntentBits.GuildMessages, GatewayIntentBits.MessageContent] });
client.on(Events.MessageCreate, relay);
client.once(Events.ClientReady, c => {
  console.log('relay ready as', c.user.tag);
  catchUp();
  setInterval(catchUp, 5 * 60_000);
});
client.login(DISCORD_BOT_TOKEN);
