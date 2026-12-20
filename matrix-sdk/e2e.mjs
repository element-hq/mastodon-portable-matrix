/*
 * Two new accounts, one on each server of the rig (portable/up.sh), chat
 * through the web client's Encrypted column: alice starts a chat with bob's
 * handle, bob accepts and says hello, and each reads the other.
 *
 *   PLAYWRIGHT=path/to/node_modules/playwright [HEADED=1] [SHOTS=dir] node matrix-sdk/e2e.mjs
 */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import path from 'node:path';

const { chromium } = createRequire(import.meta.url)(
  path.resolve(process.env.PLAYWRIGHT ?? 'playwright'),
);
const SHOTS = process.env.SHOTS;
const WAIT = Number(process.env.WAIT ?? 120_000);
const script = path.join(import.meta.dirname, '../portable/new-account.sh');

const browser = await chromium.launch({ headless: !process.env.HEADED });

/** A new account on server `x` (a or b), signed in, on the Encrypted column. */
async function user(x) {
  const account = JSON.parse(execFileSync(script, [x], { encoding: 'utf8' }));
  const [name, domain] = account.acct.split('@');
  const context = await browser.newContext({
    ignoreHTTPSErrors: true,
    viewport: { width: 1100, height: 800 },
  });
  const page = await context.newPage();
  page.on('pageerror', (e) => console.log(`${x} pageerror ${e.message}`));
  page.on('console', (m) => {
    if (m.type() === 'error' || process.env.VERBOSE)
      console.log(x, m.text().slice(0, 400));
  });
  await page.goto(`https://${domain}/auth/sign_in`);
  await page.locator('#user_email').fill(`${name}@example.com`);
  await page.locator('#user_password').fill(account.password);
  await page.locator('#user_password').press('Enter');
  await page.waitForURL((url) => !url.pathname.startsWith('/auth'));
  await page.goto(`https://${domain}/encrypted`);
  await page.getByTestId('encrypted-handle-input').waitFor({ timeout: WAIT });
  console.log(`${account.acct} is ready`);
  const sees = (text) =>
    page
      .getByTestId('encrypted-messages')
      .getByText(text)
      .waitFor({ timeout: WAIT });
  const say = async (text) => {
    await page.getByTestId('encrypted-message-input').fill(text);
    await page.getByTestId('encrypted-send-btn').click();
  };
  const shot = () =>
    SHOTS && page.screenshot({ path: path.join(SHOTS, `masto-${x}.png`) });
  return { page, acct: account.acct, sees, say, shot };
}

try {
  const [alice, bob] = await Promise.all([user('a'), user('b')]);
  await alice.page.getByTestId('encrypted-handle-input').fill(bob.acct);
  await alice.page.getByTestId('encrypted-handle-btn').click();
  await alice.page
    .getByTestId('encrypted-message-input')
    .waitFor({ timeout: WAIT });
  // Bob reads nothing sent before he joined, so he speaks first.
  await bob.page.getByTestId('encrypted-room').click({ timeout: WAIT });
  await bob.page
    .getByTestId('encrypted-message-input')
    .waitFor({ timeout: WAIT });
  await bob.say('hello from server b');
  await alice.sees('hello from server b');
  await alice.say('hello from server a');
  await bob.sees('hello from server a');
  await Promise.all([alice.shot(), bob.shot()]);
  assert.equal(
    await bob.page.getByTestId('encrypted-members').textContent(),
    alice.acct,
  );
  console.log('ok');
} finally {
  for (const [i, context] of browser.contexts().entries()) {
    if (SHOTS) {
      await context
        .pages()[0]
        ?.screenshot({ path: path.join(SHOTS, `masto-end-${i}.png`) });
    }
  }
  await browser.close();
}
