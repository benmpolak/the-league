/* Ben, 19 Dec: two complete players above the fixed tabs with no scroll,
 * even before dismissing the basket tip. Exercise the actual automatic
 * window either side of kick-off, with a synthetic squad and January pen. */
'use strict';
const assert = require('node:assert/strict');
const puppeteer = require('puppeteer-core');
const origin = new URL(process.env.TEST_BASE_URL || 'http://localhost:8125').origin;
const executablePath = process.env.CHROME_BIN || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
(async () => {
  const browser = await puppeteer.launch({ executablePath, headless: true });
  try {
    const p = await browser.newPage(), errors = [];
    p.on('pageerror', e => errors.push(e.message));
    await p.setBypassServiceWorker(true);
    await p.setRequestInterception(true);
    p.on('request', r => {
      const u = new URL(r.url());
      if (u.origin === origin && r.method() === 'GET' && !/\/(sync|usage|sw)\.js$/.test(u.pathname)) return r.continue();
      return r.abort();
    });
    await p.setViewport({ width: 320, height: 700, isMobile: true, hasTouch: true });
    await p.goto(origin + '/?sandbox&nosync', { waitUntil: 'networkidle2' });
    await p.evaluate(() => {
      document.querySelectorAll('.overlay').forEach(e => e.remove());
      Date.now = () => Date.parse('2027-01-13T13:00:00Z');
      state = buildDemoState();
      state.transfers = [];
      state.waiverMeta = { control: 'auto', lastRun: new Date(Date.now() - 86400000).toISOString() };
      whoami = state.managers[0].id;
      state.view = 'transfers';
      const ids = Object.fromEntries(PLAYERS.map(x => [x.id, x.club]));
      const owned = ownedIdsAt(transferGw());
      const targets = PLAYERS.filter(x => !owned.has(x.id) && !hasLeft(x));
      state.watchlists[whoami] = targets.slice(0, 12).map(x => x.id);
      for (const x of targets.slice(12, 24)) delete ids[x.id];
      state.draftPool = { window: 'january-2027', at: Date.now(), ids };
      state.windowClaims = { [whoami]: [{ in: targets[12].id, out: squadAt(whoami, transferGw())[0].id }] };
    });
    for (const [width, height] of [[320,700], [375,812], [390,844], [430,932]]) {
      await p.setViewport({ width, height, isMobile: true, hasTouch: true });
      for (const open of [true, false]) {
        const r = await p.evaluate(open => {
          const kick = Date.now() + (open ? 3 * 86400000 : -300000);
          state.fixtures = [{ gw: currentGwIndex() + 1, home: TEAMS[0].name, away: TEAMS[1].name, date: new Date(kick).toISOString() }];
          render(); window.scrollTo(0, 0);
          const rect = e => e.getBoundingClientRect();
          const tabs = [...document.querySelectorAll('.tr-tablist button')];
          const rows = [...document.querySelectorAll('#trResults tbody tr')];
          const floor = rect(document.querySelector('#nav')).top;
          const hit = e => {
            const b = rect(e);
            return b.width > 0 && b.bottom <= floor && e.contains(document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2));
          };
          const owned = ownedIdsAt(transferGw());
          const expected = PLAYERS.filter(p => !owned.has(p.id) && !hasLeft(p) && !arrivalLocked(p) && onWaivers(p) !== open);
          return {
            countMatches: document.querySelector('#trSearch').placeholder.includes(expected.length + (open ? ' available' : ' on waivers')),
            width: innerWidth, open: troughWindow().open, floor,
            tabs: tabs.length === 6 && new Set(tabs.map(t => Math.round(rect(t).top))).size === 1,
            tip: !!document.querySelector('.basket-hint'), count: rows.filter(row => rect(row).bottom <= floor).length,
            bottom: Math.ceil(rect(rows[1]).bottom),
            controls: ['#trSearch','#trOut','#trClub','#trOwner','.scout-tools summary','.tr-list-link button','.tr-pen-link'].every(s => hit(document.querySelector(s))),
            actions: rows.slice(0, 2).every(row => ['[data-trin]','[data-watch]','[data-compare]','.player-name-btn'].every(s => hit(row.querySelector(s)))),
            verb: rows[0].querySelector('[data-trin]').textContent,
            overflow: document.documentElement.scrollWidth > innerWidth || rows[0].closest('table').parentElement.scrollWidth > rows[0].closest('table').parentElement.clientWidth + 1,
          };
        }, open);
        console.log(r);
        assert.ok(r.countMatches && r.open === open && r.tabs && r.tip === open && r.controls && r.actions && !r.overflow && r.count >= 2 && r.verb === (open ? 'Sign' : 'Claim'));
      }
      const toggles = await p.evaluate(() => {
        const picker = document.querySelector('#trOwner');
        picker.value = String(whoami);
        picker.dispatchEvent(new Event('change'));
        const mine = transfersView.owner === whoami && !document.querySelector('[data-trscope]:not(.ghost)');
        document.querySelector('[data-trscope="avail"]').click();
        if (!mine || transfersView.owner != null || document.querySelector('#trOwner').value) return false;
        const eye = document.querySelector('#trResults [data-watch]');
        const before = eye.getAttribute('aria-pressed');
        eye.click();
        const changed = eye.getAttribute('aria-pressed') !== before;
        eye.click();
        const tools = document.querySelector('.scout-tools');
        tools.querySelector('summary').click();
        const panel = tools.querySelector('.scout-tools-panel').getBoundingClientRect();
        tools.querySelector('summary').click();
        return changed && eye.getAttribute('aria-pressed') === before && panel.width > 0 && panel.left >= 0 && panel.right <= innerWidth;
      });
      assert.ok(toggles, 'Scope replaces the squad, Watch can be tapped twice and Scouting tools fits');
    }
    await p.setViewport({ width: 844, height: 390, isMobile: true, hasTouch: true });
    await p.waitForFunction(() => !document.querySelector('.tr-pool-tabs'));
    await p.setViewport({ width: 390, height: 844, isMobile: true, hasTouch: true });
    await p.waitForFunction(() => document.querySelector('.tr-pool-tabs'));
    assert.ok(await p.evaluate(() => document.documentElement.scrollWidth === innerWidth), 'rotating back to portrait fits the page');
    const afterDrop = await p.evaluate(() => {
      const sel = document.querySelector('#trOut');
      sel.selectedIndex = 1;
      sel.dispatchEvent(new Event('change'));
      return document.querySelector('#trSearch').getBoundingClientRect().bottom <= document.querySelector('#nav').getBoundingClientRect().top;
    });
    assert.ok(afterDrop, 'The outgoing dropdown keeps the search in view');
    assert.deepEqual(errors, []);
    console.log('PASS mobile Trough');
  } finally { await browser.close(); }
})().catch(e => { console.error(e); process.exitCode = 1; });
