// Talks to mathebattle.de like its own login form does. Never stores or logs the password.
const BASE = 'https://mathebattle.de';
const UA = 'Mozilla/5.0 (MathePeace)';

// Collect "name=value" pairs from Set-Cookie headers into one Cookie header.
function mergeCookies(jar, res) {
  for (const c of res.headers.getSetCookie()) {
    const [pair] = c.split(';');
    const i = pair.indexOf('=');
    jar[pair.slice(0, i).trim()] = pair.slice(i + 1).trim();
  }
  return jar;
}
const cookieHeader = jar => Object.entries(jar).map(([k, v]) => `${k}=${v}`).join('; ');

// Returns the session cookies on success, throws on wrong credentials.
export async function login(username, password) {
  const jar = {};
  const page = await fetch(`${BASE}/users/login`, { headers: { 'user-agent': UA }, redirect: 'manual' });
  mergeCookies(jar, page);
  const token = (await page.text()).match(/name="_csrfToken"[^>]*value="([^"]+)"/)?.[1];
  if (!token) throw new Error('login page changed: no CSRF token');

  const body = new URLSearchParams({ _csrfToken: token, username, password, visible: '0' });
  const res = await fetch(`${BASE}/users/login`, {
    method: 'POST',
    headers: { 'user-agent': UA, 'content-type': 'application/x-www-form-urlencoded', cookie: cookieHeader(jar), referer: `${BASE}/users/login` },
    body, redirect: 'manual',
  });
  mergeCookies(jar, res);
  const to = res.headers.get('location') || '';
  // CakePHP answers a good login with a redirect away from the login page.
  if (res.status !== 302 || to.includes('/users/login')) throw new Error('login failed');
  return { cookies: jar, landing: to };
}

// Read-only: GET a page of the logged-in session. No POST lives here on purpose.
export async function get(cookies, path) {
  if (!/^\/(?!\/)/.test(path)) throw new Error('bad path');
  const res = await fetch(BASE + path, { headers: { 'user-agent': UA, cookie: cookieHeader(cookies) }, redirect: 'manual' });
  mergeCookies(cookies, res);
  return { status: res.status, location: res.headers.get('location'), html: await res.text() };
}
