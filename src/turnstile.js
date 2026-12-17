// Cloudflare Turnstile: the e-mail login link and the contact form only send mail for a token that siteverify accepts.
// Without TURNSTILE_SECRET nothing goes out (fail closed). The test secret (1x0…AA, for wrangler dev) answers
// with hostname example.com and no action, so only real secrets get those two checked.
const SITEVERIFY = 'https://challenges.cloudflare.com/turnstile/v0/siteverify';

// null: a person. Otherwise [message, status] for the answer.
export async function human(env, req, url, token, action) {
  if (!env.TURNSTILE_SECRET) return ['Der Bot-Check ist noch nicht eingerichtet.', 503];
  const no = ['Der Bot-Check hat nicht geklappt. Lade die Seite neu und versuch es noch einmal.', 403];
  if (typeof token !== 'string' || !token || token.length > 2048) return no;
  const r = await fetch(SITEVERIFY, {
    method: 'POST', headers: { 'content-type': 'application/json' }, signal: AbortSignal.timeout(10_000),
    body: JSON.stringify({ secret: env.TURNSTILE_SECRET, response: token, remoteip: req.headers.get('cf-connecting-ip') ?? undefined, idempotency_key: crypto.randomUUID() }),
  }).then(r => r.json()).catch(() => null);
  if (!r?.success) return no;
  if (env.TURNSTILE_SECRET.startsWith('1x0000')) return null;
  return r.action === action && r.hostname === url.hostname ? null : no;
}
