// End-to-end checks in a real Chrome at phone size. Needs `npm run dev` running.
// Usage: node e2e/flows.mjs [baseUrl] [screenshotDir]
import puppeteer from 'puppeteer-core';
import { mkdirSync } from 'node:fs';

const BASE = process.argv[2] ?? 'http://localhost:5173/';
const SHOTS = process.argv[3];
const CHROME = process.env.CHROME ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
if (SHOTS) mkdirSync(SHOTS, { recursive: true });

const browser = await puppeteer.launch({ executablePath: CHROME, headless: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let failures = 0;

function check(name, ok, detail = '') {
  if (!ok) failures++;
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? `: ${detail}` : ''}`);
}

async function shot(page, name) {
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png` });
}

async function newPage(storage) {
  const page = await browser.newPage();
  await page.setViewport({ width: 390, height: 844, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  page.on('pageerror', (e) => { console.log('  PAGE ERROR', e.message); failures++; });
  await page.goto(BASE, { waitUntil: 'networkidle0' });
  await page.evaluate((s) => { localStorage.clear(); if (s) localStorage.setItem('outbound.save', s); }, storage ?? null);
  await page.reload({ waitUntil: 'networkidle0' });
  return page;
}

const state = (page) => page.evaluate(() => {
  const g = window.__outbound;
  const modal = !document.getElementById('modal').classList.contains('hidden');
  return {
    screen: g.screen,
    modal,
    ribbon: modal ? document.querySelector('#modal-card .ribbon')?.textContent : null,
    coins: g.save.coins,
    save: g.save,
  };
});

const painted = (page) => page.evaluate(() => {
  const c = document.getElementById('board');
  if (!c.width || !c.height) return 0;
  const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
  let n = 0;
  for (let i = 3; i < d.length; i += 16) if (d[i] > 0) n++;
  return n / (d.length / 16);
});

async function waitModal(page, ribbon, timeout = 6000) {
  await page.waitForFunction(
    (r) => !document.getElementById('modal').classList.contains('hidden') && document.querySelector('#modal-card .ribbon')?.textContent === r,
    { timeout }, ribbon,
  );
}
const waitNoModal = (page) => page.waitForFunction(() => document.getElementById('modal').classList.contains('hidden'), { timeout: 6000 });

async function clickModal(page, text) {
  await page.evaluate((text) => {
    const b = [...document.querySelectorAll('#modal-card button')].find((e) => e.textContent.trim().includes(text) || e.getAttribute('aria-label') === text);
    if (!b) throw new Error(`no modal button "${text}"`);
    b.click();
  }, text);
}

async function solveLevel(page) {
  await page.waitForFunction(() => window.__outbound.view.introFinished, { timeout: 8000 });
  for (let guard = 0; guard < 300; guard++) {
    const t = await page.evaluate(() => window.__outbound.view.debugTargets());
    if (t.length === 0) break;
    const f = t.find((a) => a.free);
    if (!f) throw new Error('no free arrow');
    await page.touchscreen.tap(f.x, f.y);
    await sleep(35);
  }
}

async function loginAndClaim(page) {
  await page.click('#btn-guest');
  await waitModal(page, 'Welcome!');
  await clickModal(page, 'Claim');
  await waitModal(page, 'Daily Reward');
  await clickModal(page, 'Claim');
  await waitNoModal(page);
}

// 1. First launch: login -> welcome -> daily -> map -> prelevel -> play -> win with stars -> next
{
  const page = await newPage();
  let s = await state(page);
  check('starts on login screen', s.screen === 'login');
  await sleep(800);
  await shot(page, '01-login');
  await page.click('#btn-guest');
  await waitModal(page, 'Welcome!');
  await sleep(600);
  await shot(page, '02-welcome');
  await clickModal(page, 'Claim');
  await waitModal(page, 'Daily Reward');
  await sleep(600);
  await shot(page, '03-daily');
  await clickModal(page, 'Claim');
  await waitNoModal(page);
  s = await state(page);
  check('welcome + day-1 bonus credited', s.coins === 120, `coins=${s.coins}`);
  check('player is a guest', s.save.player?.kind === 'guest', s.save.player?.name);
  await sleep(500);
  await shot(page, '04-map');
  await page.click('#btn-map-play');
  await waitModal(page, 'Level 1');
  await sleep(500);
  await shot(page, '05-prelevel');
  await clickModal(page, 'Play');
  await sleep(500);
  await shot(page, '06-level-intro');
  await page.waitForFunction(() => window.__outbound.view.introFinished, { timeout: 8000 });
  await sleep(300);
  check('board drawn after intro', (await painted(page)) > 0.05);
  await shot(page, '07-game');
  await solveLevel(page);
  await page.waitForFunction(() => document.querySelector('#modal-card .ribbon')?.textContent?.match(/Perfect|Complete/), { timeout: 8000 });
  await sleep(2600);
  await shot(page, '08-win');
  s = await state(page);
  check('level 1 won fast = 3 stars', s.save.stars.normal[1] === 3, JSON.stringify(s.save.stars.normal));
  check('win reward paid (10 + 15)', s.coins === 145, `coins=${s.coins}`);
  check('level 2 unlocked', s.save.unlocked.normal === 2);
  await clickModal(page, 'Next');
  await sleep(700);
  await shot(page, '09-map-celebrate');
  await waitModal(page, 'Level 2');
  check('Next goes via map and opens level 2', true);
  await clickModal(page, 'Play');
  await page.waitForFunction(() => window.__outbound.view.introFinished, { timeout: 8000 });
  await sleep(200);
  check('level 2 board drawn', (await painted(page)) > 0.05);
  await page.close();
}

// 2. Win then phone back -> map (previous bug); then playing again works
{
  const page = await newPage();
  await loginAndClaim(page);
  await page.click('#btn-map-play');
  await waitModal(page, 'Level 1');
  await clickModal(page, 'Play');
  await solveLevel(page);
  await page.waitForFunction(() => document.querySelector('#modal-card .ribbon')?.textContent?.match(/Perfect|Complete/), { timeout: 8000 });
  await page.keyboard.press('Escape');
  await sleep(500);
  let s = await state(page);
  check('back on win popup goes to map', s.screen === 'map' && !s.modal, JSON.stringify({ screen: s.screen, modal: s.modal }));
  await page.click('#btn-map-play');
  await waitModal(page, 'Level 2');
  await clickModal(page, 'Play');
  await page.waitForFunction(() => window.__outbound.view.introFinished, { timeout: 8000 });
  check('next level after back is drawn', (await painted(page)) > 0.05);
  // pause via back
  await page.keyboard.press('Escape');
  await waitModal(page, 'Paused');
  await sleep(400);
  await shot(page, '10-pause');
  await clickModal(page, 'Resume');
  await waitNoModal(page);
  check('resume after pause', true);
  await page.close();
}

// 3. Hints: free first, then coins with confirmation
{
  const page = await newPage();
  await loginAndClaim(page);
  await page.click('#btn-map-play');
  await waitModal(page, 'Level 1');
  await clickModal(page, 'Play');
  await page.waitForFunction(() => window.__outbound.view.introFinished, { timeout: 8000 });
  await page.evaluate(() => { window.__outbound.save.hints = 0; });
  const before = (await state(page)).coins;
  await page.click('#btn-hint');
  await waitModal(page, 'Hint');
  await sleep(400);
  await shot(page, '11-hint-coins');
  await clickModal(page, 'Use');
  await waitNoModal(page);
  const after = (await state(page)).coins;
  check('hint bought with 25 coins', before - after === 25, `${before} -> ${after}`);
  await sleep(500);
  await shot(page, '12-hint-shown');
  await page.close();
}

// 4. Losing all hearts shows the fail popup with refill option
{
  const page = await newPage();
  await loginAndClaim(page);
  await page.evaluate(() => { location.hash = 'level=30'; });
  await page.reload({ waitUntil: 'networkidle0' });
  await page.waitForFunction(() => window.__outbound.screen === 'game' && window.__outbound.view.introFinished, { timeout: 8000 });
  for (let i = 0; i < 3; i++) {
    const t = await page.evaluate(() => window.__outbound.view.debugTargets());
    const b = t.find((a) => !a.free);
    await page.touchscreen.tap(b.x, b.y);
    await sleep(700);
  }
  await waitModal(page, 'Out of Hearts');
  await sleep(400);
  await shot(page, '13-fail');
  await clickModal(page, 'Refill');
  await waitNoModal(page);
  const t = await page.evaluate(() => window.__outbound.view.debugTargets());
  check('refill lets play continue', t.length > 0 && !(await state(page)).modal);
  await page.close();
}

// 5. Hard mode is premium-only; demo purchase unlocks it
{
  const page = await newPage();
  await loginAndClaim(page);
  await page.click('#mode-hard');
  await waitModal(page, 'Premium');
  await sleep(500);
  await shot(page, '14-premium');
  await clickModal(page, 'Subscribe');
  await waitModal(page, 'Checkout');
  await sleep(400);
  await shot(page, '15-checkout');
  await clickModal(page, 'Pay');
  await waitModal(page, 'Welcome to Premium', 5000);
  await sleep(500);
  await shot(page, '16-premium-ok');
  let s = await state(page);
  check('premium active ~30 days', s.save.premiumUntil > Date.now() + 29 * 864e5);
  await clickModal(page, 'Play Hard mode');
  await sleep(800);
  await shot(page, '17-map-hard');
  await page.click('#btn-map-play');
  await waitModal(page, 'Level 1');
  await clickModal(page, 'Play');
  await page.waitForFunction(() => window.__outbound.view.introFinished, { timeout: 10000 });
  await sleep(300);
  await shot(page, '18-hard-game');
  const lives = await page.evaluate(() => document.querySelectorAll('#hearts .ic').length);
  check('hard mode has 2 hearts', lives === 2);
  await page.close();
}

// 6. Updating from v1.1 keeps progress and asks login once (no second welcome gift)
{
  const v1 = JSON.stringify({ v: 1, unlocked: 6, hints: 2, cleared: 5, sound: true, haptics: true });
  const page = await newPage(v1);
  let s = await state(page);
  check('v1 save migrated, login shown', s.screen === 'login' && s.save.unlocked.normal === 6 && s.coins === 100);
  await page.click('#btn-guest');
  await waitModal(page, 'Daily Reward');
  check('no welcome gift after update', true);
  await clickModal(page, 'Claim');
  await waitNoModal(page);
  s = await state(page);
  check('map current level is 6', (await page.evaluate(() => document.querySelector('.node.current')?.dataset.level)) === '6');
  await page.close();
}

// 7. Map scrolls up and grows with more levels
{
  const page = await newPage();
  await loginAndClaim(page);
  const before = await page.evaluate(() => document.querySelectorAll('.node').length);
  await page.evaluate(() => document.getElementById('map-scroll').scrollTo({ top: 0 }));
  await sleep(400);
  const after = await page.evaluate(() => document.querySelectorAll('.node').length);
  check('scrolling to top adds more levels', after > before, `${before} -> ${after}`);
  await shot(page, '19-map-scrolled');
  await page.close();
}

await browser.close();
console.log(failures ? `${failures} FAILURE(S)` : 'ALL PASSED');
process.exit(failures ? 1 : 0);
