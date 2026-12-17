// Cloudflare Turnstile for the e-mail login (app) and the contact form (impressum).
// Shows itself only when Cloudflare wants a click; the worker checks the token before any mail goes out.
// Off the live domain it uses Cloudflare's always-pass test key, so wrangler dev works.
const KEY = location.hostname === 'mathepeace.eierman.cc' ? '0x4AAAAAAG0OdeQxORtci0r5' : '1x00000000000000000000AA';
const FAIL = 'Der Bot-Check lädt nicht. Prüf deine Verbindung oder schalte den Blocker für diese Seite aus.';

let api;
const load = () => api ??= new Promise((ok, no) => {
  window.onTurnstileLoad = () => ok(window.turnstile);
  const s = document.createElement('script');
  s.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit&onload=onTurnstileLoad';
  s.async = true;
  s.onerror = () => { api = null; no(new Error(FAIL)); };
  document.head.append(s);
});

// guard(element, action): renders the widget into element. token() waits for a fresh token, reset() after each send (tokens are single use).
// A widget error (e.g. 110200: domain not allowed for the key) fails the waiting send at once, with its code.
export function guard(el, action) {
  let id, token = null, error = null, waiting = [];
  const settle = (v, e) => { waiting.forEach(([ok, no]) => e ? no(e) : ok(v)); waiting = []; };
  const ready = load().then(t => {
    id = t.render(el, {
      sitekey: KEY, action, theme: 'dark', appearance: 'interaction-only', language: 'de',
      callback: v => { token = v; error = null; settle(v); },
      'expired-callback': () => { token = null; },
      'error-callback': code => { token = null; error = new Error(`Der Bot-Check ist fehlgeschlagen (Fehler ${code}). Lade die Seite neu und versuch es noch einmal.`); settle(null, error); return true; },
    });
    return t;
  });
  ready.catch(() => {});
  return {
    async token() {
      await ready;
      if (token) return token;
      if (error) throw error;
      return Promise.race([
        new Promise((ok, no) => waiting.push([ok, no])),
        new Promise((_, no) => setTimeout(() => no(new Error(FAIL)), 30_000)),
      ]);
    },
    async reset() { token = null; error = null; (await ready.catch(() => null))?.reset(id); },
  };
}
