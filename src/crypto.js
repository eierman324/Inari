// AES-GCM sealing. k: which worker secret holds the key; aad: what the value is for, so a sealed
// value of one kind (a login link, a session, a stored password) never opens as another.
async function key(env, k) {
  const raw = Uint8Array.from(atob(env[k]), c => c.charCodeAt(0));
  return crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['encrypt', 'decrypt']);
}
const b64 = u8 => btoa(String.fromCharCode(...u8));
const alg = (iv, aad) => ({ name: 'AES-GCM', iv, additionalData: new TextEncoder().encode(aad) });
export async function seal(env, obj, { k = 'SESSION_KEY', aad = '' } = {}) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = new Uint8Array(await crypto.subtle.encrypt(alg(iv, aad), await key(env, k), new TextEncoder().encode(JSON.stringify(obj))));
  return b64(iv) + '.' + b64(ct);
}
export async function open(env, token, { k = 'SESSION_KEY', aad = '' } = {}) {
  const [iv, ct] = (token || '').split('.').map(s => Uint8Array.from(atob(s), c => c.charCodeAt(0)));
  return JSON.parse(new TextDecoder().decode(await crypto.subtle.decrypt(alg(iv, aad), await key(env, k), ct)));
}
