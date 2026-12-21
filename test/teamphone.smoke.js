/* My Team's controls and the Matches list on a phone (Ben, 21 Dec 2026: "see
   what's clunky"). The first cut of the tidy crushed both pickers to bare
   arrows with nothing spilling off the page, so an overflow check alone would
   have passed it: this measures the pickers themselves.
   Usage: python3 -m http.server 8125 (repo root) then node test/teamphone.smoke.js */
const puppeteer = require('puppeteer-core');
const base = process.env.TEST_BASE_URL || 'http://localhost:8125';
const executablePath = process.env.CHROME_BIN || '/usr/bin/google-chrome';
let pass = 0, fail = 0;
const t = (name, ok, detail = '') => { ok ? pass++ : fail++; console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`); };
(async () => {
  const browser = await puppeteer.launch({ executablePath, headless: 'new', args: ['--no-sandbox'] });
  try {
    for (const width of [320, 390, 430, 1366]) {
      const page = await browser.newPage();
      const errors = [];
      page.on('pageerror', e => errors.push(e.message));
      await page.setViewport({ width, height: 844, isMobile: width < 1000, hasTouch: width < 1000 });
      await page.goto(`${base}/?demo&nosync`, { waitUntil: 'networkidle2' });
      await page.waitForFunction(() => typeof state !== 'undefined' && state.phase === 'season', { timeout: 30000 });
      const r = await page.evaluate(async () => {
        window.__autoConfirm = true;
        const settle = () => new Promise(res => setTimeout(res, 200));
        const box = s => { const b = document.querySelector(s).getBoundingClientRect(); return { w: Math.round(b.width), y: Math.round(b.top) }; };
        state.view = 'team'; render(); await settle();
        const team = { mgr: box('#teamMgr'), gw: box('#teamGw'), label: document.querySelector('#teamGw').selectedOptions[0].text, over: document.documentElement.scrollWidth - innerWidth };
        state.view = 'h2h'; render(); await settle();
        const row = document.querySelector('.h2h-fx[data-mu]');
        const next = row?.nextElementSibling;
        return { team, over: document.documentElement.scrollWidth - innerWidth,
          venue: !!next?.classList.contains('venue-line'), rule: row ? getComputedStyle(row).borderBottomWidth : null };
      });
      t(`${width}px: both pickers are wide enough to read`, r.team.mgr.w >= 130 && r.team.gw.w >= 130, `${r.team.mgr.w} and ${r.team.gw.w}px`);
      if (width < 641) t(`${width}px: they share a line`, r.team.mgr.y === r.team.gw.y);
      t(`${width}px: the gameweek is not named twice`, !/— Gameweek/.test(r.team.label), r.team.label);
      t(`${width}px: no line between a match and its own ground`, r.venue && r.rule === '0px', String(r.rule));
      t(`${width}px: nothing spills off the side`, r.team.over <= 0 && r.over <= 0);
      t(`${width}px: no page errors`, !errors.length, errors.join('; '));
      await page.close();
    }
  } finally { await browser.close(); }
  console.log(`[team-phone] ${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
