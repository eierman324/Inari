// Christmas look: snow, a string of lights under the header, a hat on the fox. Only 1 Dec to 6 Jan, so nobody has to remove it.
(() => {
  const d = new Date(), m = d.getMonth(), day = d.getDate();
  if (!(m === 11 || (m === 0 && day <= 6)) && !location.search.includes('xmas')) return;
  const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const css = `
.xmas-lights { position: absolute; left: 0; right: 0; bottom: -9px; height: 12px; pointer-events: none; z-index: 1;
  display: flex; justify-content: space-around; overflow: hidden; }
.xmas-lights::before { content: ""; position: absolute; inset: 0 0 auto; height: 6px; border-bottom: 1px solid rgba(246,239,228,.25); border-radius: 0 0 50% 50%; }
.xmas-lights i { width: 6px; height: 9px; margin-top: 3px; border-radius: 50% 50% 45% 45%; background: var(--c); box-shadow: 0 0 8px 1px var(--c);
  animation: xmas-blink 2.4s ease-in-out infinite; animation-delay: var(--d); }
@keyframes xmas-blink { 50% { opacity: .35; box-shadow: none; } }
.xmas-hat { position: relative; display: inline-flex; }
.xmas-hat svg { position: absolute; width: 62%; height: auto; top: -38%; right: -14%; transform: rotate(18deg); pointer-events: none; }
.xmas-snow { position: fixed; inset: 0; pointer-events: none; z-index: 40; overflow: hidden; }
.xmas-snow i { position: absolute; top: -10px; width: var(--s); height: var(--s); border-radius: 50%; background: #f6efe4; opacity: var(--o);
  animation: xmas-fall var(--t) linear infinite; animation-delay: var(--d); }
@keyframes xmas-fall { to { transform: translate(var(--x), 105vh); } }
@media (prefers-reduced-motion: reduce) { .xmas-lights i { animation: none; } }`;
  document.head.insertAdjacentHTML('beforeend', `<style>${css}</style>`);
  const hat = '<svg viewBox="0 0 40 32" aria-hidden="true"><path d="M4 26C10 12 20 4 32 6c-4 4-6 10-6 20z" fill="#d92b2b"/><rect x="1" y="24" width="28" height="7" rx="3.5" fill="#f6efe4"/><circle cx="34" cy="7" r="4.5" fill="#f6efe4"/></svg>';
  const colors = ['#f2552c', '#ffd166', '#5fd38d', '#6fb7ff'];
  const rnd = (a, b) => a + Math.random() * (b - a);
  const go = () => {
    const header = document.querySelector('header.nav, header.bar');
    if (header) {
      const lights = document.createElement('div');
      lights.className = 'xmas-lights';
      lights.setAttribute('aria-hidden', 'true');
      lights.innerHTML = Array.from({ length: 24 }, (_, i) => `<i style="--c:${colors[i % 4]};--d:${(i % 3) * -0.8}s"></i>`).join('');
      if (getComputedStyle(header).position === 'static') header.style.position = 'relative';
      header.append(lights);
    }
    for (const img of document.querySelectorAll('.nav__logo img, .bar .logo img')) {
      const wrap = document.createElement('span');
      wrap.className = 'xmas-hat';
      img.replaceWith(wrap);
      wrap.append(img);
      wrap.insertAdjacentHTML('beforeend', hat);
    }
    if (still) return;
    const snow = document.createElement('div');
    snow.className = 'xmas-snow';
    snow.setAttribute('aria-hidden', 'true');
    snow.innerHTML = Array.from({ length: innerWidth < 640 ? 25 : 50 }, () =>
      `<i style="left:${rnd(0, 100)}%;--s:${rnd(2, 5).toFixed(1)}px;--o:${rnd(.3, .8).toFixed(2)};--t:${rnd(9, 18).toFixed(1)}s;--d:${rnd(-18, 0).toFixed(1)}s;--x:${rnd(-60, 60).toFixed(0)}px"></i>`).join('');
    document.body.append(snow);
  };
  document.readyState === 'loading' ? addEventListener('DOMContentLoaded', go) : go();
})();
