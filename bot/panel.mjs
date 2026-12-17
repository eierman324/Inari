// Posts the "Ticket erstellen" message once into a support channel.
// Run: DISCORD_BOT_TOKEN=... node bot/panel.mjs <channel id>
const channel = process.argv[2];
if (!process.env.DISCORD_BOT_TOKEN || !/^\d+$/.test(channel ?? '')) throw new Error('usage: DISCORD_BOT_TOKEN=... node bot/panel.mjs <channel id>');
const r = await fetch(`https://discord.com/api/v10/channels/${channel}/messages`, {
  method: 'POST', headers: { authorization: `Bot ${process.env.DISCORD_BOT_TOKEN}`, 'content-type': 'application/json' },
  body: JSON.stringify({
    content: '## 🎫 Support\nDu brauchst Hilfe mit MathePeace? Klick auf den Button. Dann bekommst du einen privaten Kanal, den nur du und das Team sehen.',
    components: [{ type: 1, components: [{ type: 2, style: 1, label: 'Ticket erstellen', emoji: { name: '🎫' }, custom_id: 'ticket:open' }] }],
  }),
});
console.log(r.status, await r.text());
