/*
 * One side of a room shared across networks through the bridge: a new
 * account on server b of the rig signs in, waits on the Encrypted column to
 * be invited (by someone on atproto or Matrix, say), accepts, and says
 * hello. Prints its handle first, for whoever invites it.
 *
 *   [NAME=bob] PLAYWRIGHT=path/to/node_modules/playwright [HEADED=1] [SHOTS=dir] [KEEP=1] node matrix-sdk/interop.mjs
 *
 * KEEP=1 leaves the window open, relaying lines typed on stdin as messages
 * ("shot" takes a screenshot instead).
 */
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import path from 'node:path';
import readline from 'node:readline';

const { chromium } = createRequire(import.meta.url)(
  path.resolve(process.env.PLAYWRIGHT ?? 'playwright'),
);
const SHOTS = process.env.SHOTS;
const WAIT = 600_000;
const script = path.join(import.meta.dirname, '../portable/new-account.sh');

const account = JSON.parse(execFileSync(script, ['b', process.env.NAME ?? ''], { encoding: 'utf8' }));
const [name, domain] = account.acct.split('@');
console.log(`account @${name}@${domain}`);

const browser = await chromium.launch({ headless: !process.env.HEADED });
const context = await browser.newContext({
  ignoreHTTPSErrors: true,
  // A window someone is looking at takes the window's own size.
  viewport: process.env.HEADED ? null : { width: 1100, height: 800 },
});
const page = await context.newPage();
page.on('pageerror', (e) => console.log(`pageerror ${e.message}`));
if (process.env.VERBOSE)
  page.on('console', (m) => console.log(m.text().slice(0, 400)));
const shot = () =>
  SHOTS && page.screenshot({ path: path.join(SHOTS, 'interop-mastodon.png') });
const say = async (text) => {
  await page.getByTestId('encrypted-message-input').fill(text);
  await page.getByTestId('encrypted-send-btn').click();
};

try {
await page.goto(`https://${domain}/auth/sign_in`);
await page.locator('#user_email').fill(`${name}@example.com`);
await page.locator('#user_password').fill(account.password);
await page.locator('#user_password').press('Enter');
await page.waitForURL((url) => !url.pathname.startsWith('/auth'));
await page.goto(`https://${domain}/encrypted`);
await page.getByTestId('encrypted-handle-input').waitFor({ timeout: WAIT });
console.log('ready');

await page.getByTestId('encrypted-room').click({ timeout: WAIT });
await page.getByTestId('encrypted-message-input').waitFor({ timeout: WAIT });
console.log('joined');
// Let the group settle before anyone else is invited on our word.
await page.waitForTimeout(5000);
await say('hello from mastodon');
console.log('said hello');
await shot();
} catch (e) {
  // A window someone is watching stays open whatever went wrong.
  if (!process.env.KEEP) throw e;
  console.log(`failed: ${e.message}`);
}

if (process.env.KEEP) {
  for await (const line of readline.createInterface({ input: process.stdin })) {
    if (line === 'shot') await shot();
    else if (line) await say(line);
  }
}
await browser.close();
