// Local test, run by the account owner: submits ONE answer to a training task (training never counts
// for a battle) and saves the result page to probe/ (gitignored), so parseResult can be fitted to it.
// Run: node --env-file=.dev.vars scripts/probe-check.mjs [typeId] [answer]
import { mkdirSync, writeFileSync } from 'node:fs';
import { login, get, post, parseTask, parseResult } from '../src/mathebattle.js';

const { MB_USER, MB_PASS } = process.env;
if (!MB_USER || !MB_PASS) throw new Error('MB_USER and MB_PASS missing in .dev.vars');
const [type = '478', answer = '0'] = process.argv.slice(2);
const { cookies } = await login(MB_USER, MB_PASS);
const task = parseTask((await get(cookies, `/edu_randomtasks/training_show/${type}`)).html);
const page = await post(cookies, task.answer.action, { ...task.answer.hidden, term: answer });
mkdirSync('probe', { recursive: true });
writeFileSync('probe/check_result.html', page.html);
console.log('status', page.status, 'saved probe/check_result.html');
console.log('parsed:', parseResult(page.html));
