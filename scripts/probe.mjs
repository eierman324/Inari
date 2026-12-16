// Local test: logs in with MB_USER/MB_PASS from .dev.vars, saves pages to probe/ (gitignored).
// Read-only: it only follows GET links, it never submits anything.
// Run: node --env-file=.dev.vars scripts/probe.mjs [/path ...]
import { mkdirSync, writeFileSync } from 'node:fs';
import { login, get } from '../src/mathebattle.js';

const { MB_USER, MB_PASS } = process.env;
if (!MB_USER || !MB_PASS) throw new Error('MB_USER and MB_PASS missing in .dev.vars');
const { cookies, landing } = await login(MB_USER, MB_PASS);
console.log('login ok, landing:', landing);

mkdirSync('probe', { recursive: true });
const paths = process.argv.slice(2).length ? process.argv.slice(2) : [new URL(landing, 'https://mathebattle.de').pathname];
for (const p of paths) {
  const page = await get(cookies, p);
  const file = 'probe/' + (p.replace(/[^a-z0-9]+/gi, '_').replace(/^_|_$/g, '') || 'start') + '.html';
  writeFileSync(file, page.html);
  const links = [...new Set([...page.html.matchAll(/href="(\/[^"#]*)"/g)].map(m => m[1]))];
  console.log(`${p} -> ${page.status} ${page.location || ''} saved ${file}, ${links.length} links:`);
  console.log(links.join('\n'));
}
