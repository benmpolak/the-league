'use strict';
/* The panel review fixes (Toby, Marc, Wilko, Lee, 29 Nov 2026), pinned on a
 * phone and a laptop in the demo season:
 *   - the Trough says Claim when the buttons do, and never "0 players"
 *   - a man already claimed reads "Claimed #1"
 *   - More is not lit on Home
 *   - a bare server fault reads as words; the league's refusals pass through
 *   - Rules explain Points and points and the Trough; the table caption too
 *   - the table's tap-a-club panel fits a phone */
const puppeteer = require('puppeteer-core');

const BASE = process.env.TEST_BASE_URL || 'http://localhost:8125';
let pass = 0, fail = 0;
const chk = (name, ok, detail = '') => {
  if (ok) pass++; else { fail++; console.log(`FAIL  ${name}${detail ? ' — ' + detail : ''}`); }
};
const sleep = ms => new Promise(r => setTimeout(r, ms));

(async () => {
  const browser = await puppeteer.launch({ executablePath: process.env.CHROME_BIN || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: 'new' });
  try {
    for (const [label, vp] of [
      ['phone', { width: 390, height: 844, isMobile: true, hasTouch: true, deviceScaleFactor: 1 }],
      ['desktop', { width: 1440, height: 900 }],
    ]) {
      const ctx = await browser.createBrowserContext();
      const page = await ctx.newPage();
      const errors = [];
      page.on('pageerror', e => errors.push(e.message));
      await page.setViewport(vp);
      await page.goto(BASE + '/?nosync&demo', { waitUntil: 'networkidle2' });
      await page.waitForFunction(() => typeof demoMode !== 'undefined' && demoMode && state.phase === 'season' && state.transfers.length > 0, { timeout: 20000 });
      await page.evaluate(() => { window.confirm = () => true; window.__autoConfirm = false; });
      await sleep(800);

      const home = await page.evaluate(() => ({ view: state.view, moreLit: !!document.querySelector('.nav-more.active') }));
      chk(`${label}: More is not lit on Home`, home.view === 'dash' && !home.moreLit, JSON.stringify(home));

      const errs = await page.evaluate(() => [
        serverErrorText({ code: 'functions/internal', message: 'internal' }),
        serverErrorText({ code: 'functions/unavailable', message: 'unavailable' }),
        serverErrorText({ code: 'functions/failed-precondition', message: 'Lineup is locked for this gameweek' }),
        serverErrorText({}),
      ]);
      chk(`${label}: a bare server fault reads as words`, /didn.t answer/.test(errs[0]) && /didn.t answer/.test(errs[1]), JSON.stringify(errs));
      chk(`${label}: the league's own refusal passes through untouched`, errs[2] === 'Lineup is locked for this gameweek' && /did not save/.test(errs[3]), JSON.stringify(errs));

      // the Trough: the words follow the buttons, the count is never a lie
      await page.evaluate(() => { state.view = 'transfers'; transfersView.tab = 'trough'; render(); });
      await sleep(900);
      const trough = await page.evaluate(() => {
        const buttons = [...document.querySelectorAll('button[data-trin]')].map(b => b.textContent.trim());
        const help = [...document.querySelectorAll('p, div.muted')].map(e => e.textContent).filter(t => /tap .*(Sign|Claim) on the man/i.test(t));
        return { buttons: buttons.slice(0, 8), anySign: buttons.includes('Sign'), help, ph: document.getElementById('trSearch')?.placeholder || '' };
      });
      chk(`${label}: the search box never says "0 players sniffing about"`, trough.ph && !/— 0 players/.test(trough.ph), trough.ph);
      chk(`${label}: the help says Claim when every button does`, trough.anySign || (trough.help.length > 0 && trough.help.every(t => !/tap (<b>)?Sign/i.test(t) && /Claim/.test(t))), JSON.stringify(trough));

      // lodge one claim and his row reads his place on the list
      const claimed = await page.evaluate(async () => {
        const b = [...document.querySelectorAll('button[data-trin]')].find(x => !x.classList.contains('dim') && /^Claim$/.test(x.textContent.trim()));
        if (!b) return { skipped: true };
        const pid = b.dataset.trin;
        b.click();
        await new Promise(r => setTimeout(r, 700));
        const out = document.querySelector('#outPickSheet button[data-outpick]:not(.dim)');
        if (!out) return { noOut: true };
        out.click();
        await new Promise(r => setTimeout(r, 700));
        document.getElementById('cfYes')?.click();
        await new Promise(r => setTimeout(r, 1200));
        const row = document.querySelector(`button[data-trin="${pid}"]`);
        return { label: row && row.textContent.trim() };
      });
      chk(`${label}: a claimed man's row reads "Claimed #1"`, claimed.skipped || claimed.label === 'Claimed #1', JSON.stringify(claimed));

      // Rules and the table say what Points and points are
      await page.evaluate(() => { state.view = 'rules'; render(); });
      await sleep(500);
      const rules = await page.evaluate(() => document.body.innerText);
      chk(`${label}: Rules explain Points and points`, /Points and points/.test(rules) && /tiebreak/.test(rules), '');
      chk(`${label}: Rules say what the Trough is, once`, (rules.match(/every Premier League player nobody owns/g) || []).length === 1, '');
      await page.evaluate(() => { state.view = 'table'; render(); });
      await sleep(600);
      const caption = await page.evaluate(() => [...document.querySelectorAll('p.muted')].map(p => p.textContent).find(t => /Tap a row for where/.test(t)) || '');
      chk(`${label}: the table caption says what Pts and Ovr are`, /Pts is table Points/.test(caption) && /Ovr is points scored/.test(caption), caption);

      if (label === 'phone') {
        const panel = await page.evaluate(async () => {
          document.querySelector('tr[data-mgr-row]').click();
          await new Promise(r => setTimeout(r, 500));
          const td = document.querySelector('.bd-tr:not([style*="none"]) td');
          const wrap = td.closest('div[style*="overflow"]').getBoundingClientRect();
          return [...td.children].map(k => { const r = k.getBoundingClientRect(); return Math.round(r.right - wrap.right); });
        });
        chk('phone: the table\'s club panel fits the screen', panel.length > 0 && panel.every(d => d <= 1), JSON.stringify(panel));
      }

      chk(`${label}: no page errors`, errors.length === 0, errors.join(' | '));
      await ctx.close();
    }
  } finally {
    await browser.close();
  }
  console.log(`[panel-review] ${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
