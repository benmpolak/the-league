/* The same man in, against several of your own (Ian, 1 Dec 2026: "adding
 * players to waivers particularly if it's the same player a few times for
 * different players in your squad can be a bit clunky").
 *
 * It was: mark a man on the pitch, find the player in the list, Claim, Lodge —
 * then back up to the pitch to mark the next man and do all of it again. The
 * confirm sheet now has a second way forward that lodges the line and brings
 * the who-makes-way sheet straight back for the same player: one tap a line.
 *
 * Pins:
 *   - the plain "Lodge claim" is exactly what it was: one line, no second sheet
 *   - the new button lodges the first line, then one more per man picked, in
 *     the order picked, all for the same player in
 *   - a man already offered for him is refused on the sheet, not lodged twice
 *   - "That's the lot" leaves the lodged lines lodged
 *   - the automated path the other smokes ride (__autoConfirm) still lodges one
 *
 * Usage: python3 -m http.server 8125 (repo root) then node test/claimladder.smoke.js
 */
'use strict';
const puppeteer = require('puppeteer-core');
const chromePath = process.env.CHROME_BIN || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const baseUrl = process.env.TEST_BASE_URL || 'http://localhost:8125';
const sleep = ms => new Promise(r => setTimeout(r, ms));

let pass = 0, fail = 0;
const chk = (name, ok, detail = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`);
  if (ok) pass++; else fail++;
};

(async () => {
  const browser = await puppeteer.launch({ executablePath: chromePath, headless: 'new' });
  const page = await browser.newPage();
  const pageErrors = [];
  page.on('pageerror', e => pageErrors.push(e.message));
  page.on('dialog', d => d.accept());
  await page.goto(baseUrl + '?sandbox&nosync', { waitUntil: 'networkidle2' });
  await page.waitForFunction(() => typeof state !== 'undefined' && state.managers.length === 12);

  // a season under way, me in the first chair, and one man freshly dropped by
  // somebody else so that he is on waivers and can only be claimed
  const setup = () => page.evaluate(() => {
    window.__autoConfirm = false;
    document.querySelectorAll('.overlay').forEach(o => o.remove());
    state = buildDemoState(); state.phase = 'season'; state.transfers = []; state.claims = {};
    const me = state.managers[0].id, him = state.managers[1].id;
    whoami = me;
    const tgw = transferGw();
    const owned = new Set(state.managers.flatMap(m => squadAt(m.id, tgw).map(p => p.id)));
    const target = squadAt(him, tgw).find(p => p.pos === 'MF');
    const filler = PLAYERS.find(p => p.pos === 'MF' && !owned.has(p.id));
    state.transfers.push({ managerId: him, outId: target.id, inId: filler.id, gw: tgw, n: 1, t: Date.now() });
    state.view = 'transfers';
    transfersView.tab = 'trough'; transfersView.scope = 'waivers'; transfersView.owner = null;
    transfersView.out = null; transfersView.pos = []; transfersView.club = ''; transfersView.limit = 400;
    render();
    const btn = document.querySelector(`[data-trin="${target.id}"]`);
    return { me, target: target.id, name: target.name, waiv: btn?.dataset.waiv, why: btn?.dataset.why || '',
      mids: squadAt(me, tgw).filter(p => p.pos === 'MF').map(p => p.id) };
  });
  const claims = () => page.evaluate(() => myClaims(whoami).map(c => [c.in, c.out]));
  const sheet = () => page.evaluate(() => {
    const out = document.querySelector('#outPickSheet'), cf = document.querySelector('#confirmSheet');
    return { out: !!out, cf: !!cf, title: out?.querySelector('h2')?.textContent || '', exit: out?.querySelector('#opCancel')?.textContent.trim() || '',
      alt: cf?.querySelector('#cfAlt')?.textContent.trim() || '' };
  });
  const tap = async sel => { await page.evaluate(s => document.querySelector(s).click(), sel); await sleep(250); };

  /* ----- the plain path is what it was ----- */
  let S = await setup();
  chk('the scene: a man on waivers with a Claim button and three of my midfielders to offer',
    S.waiv === '1' && !S.why && S.mids.length >= 3, JSON.stringify({ waiv: S.waiv, why: S.why, mids: S.mids.length }));
  await tap(`[data-trin="${S.target}"]`);
  chk('nobody marked out: the who-makes-way sheet opens as before', (await sheet()).out && /who makes way/.test((await sheet()).title), (await sheet()).title);
  await tap(`[data-outpick="${S.mids[0]}"]`);
  let sh = await sheet();
  chk('the confirm sheet offers the second way forward', sh.cf && /someone else too/.test(sh.alt), sh.alt);
  await tap('#cfYes');
  await sleep(300);
  let c = await claims();
  sh = await sheet();
  chk('plain Lodge claim lodges one line and asks nothing more',
    c.length === 1 && c[0][0] === S.target && c[0][1] === S.mids[0] && !sh.out && !sh.cf, JSON.stringify({ c, sh }));

  /* ----- the ladder ----- */
  S = await setup();
  await tap(`[data-trin="${S.target}"]`);
  await tap(`[data-outpick="${S.mids[0]}"]`);
  await tap('#cfAlt');
  await sleep(300);
  c = await claims(); sh = await sheet();
  chk('the new button lodges the first line straight away', c.length === 1 && c[0][1] === S.mids[0], JSON.stringify(c));
  chk('and brings the sheet back for the same man', sh.out && sh.title.includes(S.name) && /who else/.test(sh.title), sh.title);
  chk('its way out reads as finished, not cancelled', /the lot/.test(sh.exit), sh.exit);

  // the man already offered is refused on the sheet
  await tap(`[data-outpick="${S.mids[0]}"]`);
  c = await claims(); sh = await sheet();
  chk('a man already offered for him cannot be lodged twice', c.length === 1 && sh.out, JSON.stringify(c));

  await tap(`[data-outpick="${S.mids[1]}"]`);
  await sleep(300);
  c = await claims(); sh = await sheet();
  chk('one tap lodges the second line', c.length === 2 && c[1][0] === S.target && c[1][1] === S.mids[1], JSON.stringify(c));
  chk('and the sheet is back again', sh.out && /who else/.test(sh.title));

  await tap(`[data-outpick="${S.mids[2]}"]`);
  await sleep(300);
  c = await claims();
  chk('three lines, one player in, in the order picked',
    c.length === 3 && c.every(x => x[0] === S.target) && c.map(x => x[1]).join() === S.mids.slice(0, 3).join(), JSON.stringify(c));

  await tap('#opCancel');
  await sleep(300);
  c = await claims(); sh = await sheet();
  chk('"That\'s the lot" closes the sheet and leaves all three lodged', c.length === 3 && !sh.out && !sh.cf, JSON.stringify({ n: c.length, sh }));

  const list = await page.evaluate(() => { transfersView.tab = 'claims'; render(); return [...document.querySelectorAll('.claim-row')].map(r => r.textContent.replace(/\s+/g, ' ').trim().slice(0, 60)); });
  chk('the Waiver list shows all three, none marked as unable to land', list.length === 3 && !list.some(t => /will not land/.test(t)), JSON.stringify(list));

  /* ----- the automated path the other smokes use ----- */
  S = await setup();
  await page.evaluate(() => { window.__autoConfirm = true; });
  await tap(`[data-trin="${S.target}"]`);
  await sleep(400);
  c = await claims(); sh = await sheet();
  chk('with confirmations automated it is still exactly one line and no sheet left open', c.length === 1 && !sh.out && !sh.cf, JSON.stringify({ c, sh }));

  chk('no page errors', pageErrors.length === 0, pageErrors.join(' | '));
  await browser.close();
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
