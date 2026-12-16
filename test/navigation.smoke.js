'use strict';
// Mobile navigation, including the short screen a phone has when turned sideways.
const assert = require('node:assert/strict');
const puppeteer = require('puppeteer-core');
const base = process.env.TEST_BASE_URL || 'http://localhost:8125';
const chrome = process.env.CHROME_BIN || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';

(async () => {
  const browser = await puppeteer.launch({ executablePath: chrome, headless: true });
  try {
    const page = await browser.newPage();
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    await page.setBypassServiceWorker(true);
    await page.setRequestInterception(true);
    page.on('request', req => {
      const url = new URL(req.url());
      if (url.protocol === 'data:' || (url.origin === new URL(base).origin &&
        url.pathname !== '/js/sync.js' && ['GET', 'HEAD'].includes(req.method()))) return req.continue();
      return req.abort();
    });
    await page.setViewport({ width: 390, height: 844, isMobile: true, hasTouch: true });
    await page.goto(base + '/?sandbox&nosync#rules', { waitUntil: 'networkidle2' });
    await page.waitForFunction(() => state.view === 'rules');
    const before = await page.evaluate(() => history.length);
    await page.evaluate(() => document.querySelector('#nav [data-view="settings"]').click());
    assert.equal(await page.evaluate(() => state.view), 'settings');
    assert.equal(await page.evaluate(() => history.length), before + 1, 'first tab change keeps the deep link');
    await page.goBack();
    await page.waitForFunction(() => state.view === 'rules' && location.hash === '#rules');
    console.log('PASS  Back returns to a directly opened tab');

    await page.evaluate(() => enterDemo());
    for (const [width, height] of [[390, 844], [568, 320], [844, 390]]) {
      await page.setViewport({ width, height, isMobile: true, hasTouch: true });
      await page.tap('.nav-more summary');
      const result = await page.evaluate(() => {
        const menu = () => document.querySelector('.nav-more-menu');
        const last = () => menu().querySelector('[data-view="settings"]');
        const rect = menu().getBoundingClientRect();
        menu().scrollTop = menu().scrollHeight;
        last().focus({ preventScroll: true });
        const y = menu().scrollTop;
        render(); // same redraw as an incoming snapshot
        const box = last().getBoundingClientRect();
        const hit = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2);
        return {
          fits: rect.top >= 0 && rect.bottom <= innerHeight,
          open: !!document.querySelector('.nav-more[open]'),
          keptFocus: document.activeElement === last(),
          keptScroll: menu().scrollTop === y,
          reachable: !!hit && last().contains(hit),
        };
      });
      for (const [key, value] of Object.entries(result)) assert.ok(value, width + 'px ' + key);
      await page.tap('.nav-more [data-view="settings"]');
      assert.ok(await page.evaluate(() => state.view === 'settings' && !document.querySelector('.nav-more[open]')),
        'selecting a tab closes the menu, including the current tab');
      console.log('PASS ', width, 'px More keeps scroll and focus on redraw, Settings remains reachable');
    }
    await page.tap('.nav-more summary');
    await page.focus('.nav-more button');
    await page.keyboard.press('Escape');
    assert.ok(await page.evaluate(() => document.activeElement.matches('.nav-more summary') &&
      !document.querySelector('.nav-more[open]')), 'Escape closes More and restores focus');
    // The sticky Points column used to cover games played and hide the
    // tiebreak. Exercise both standings layouts and the scorecard's Table.
    for (const width of [320, 390, 430, 1280]) {
      await page.setViewport({ width, height: 844, isMobile: true, hasTouch: true });
      const results = await page.evaluate(() => {
        state.managers[0].team = 'Riverside Athletic FC';
        document.querySelector('#nav [data-view="table"]').click();
        const fitsTable = () => {
          const table = document.querySelector('[data-mgr-row]').closest('table');
          const wrapper = table.parentElement;
          const stats = [...table.querySelectorAll('th.num')].filter(th => th.offsetWidth);
          return wrapper.scrollWidth <= wrapper.clientWidth + 1 && stats.every((th, idx) =>
            !idx || th.getBoundingClientRect().left >= stats[idx - 1].getBoundingClientRect().right - 1);
        };
        document.querySelector('[data-tblmode="overall"]').click();
        const overall = fitsTable() && [...document.querySelectorAll('th')].some(th => th.textContent === 'Ovr' && th.offsetWidth);
        document.querySelector('[data-tblmode="form"]').click();
        const form = fitsTable();
        document.querySelector('#nav [data-view="h2h"]').click();
        const rows = [...document.querySelectorAll('#main [data-mu].fx-row')];
        const names = rows.length === 6 && rows.every(row => {
          const score = row.querySelector('.fx-score').getBoundingClientRect();
          const [home, away] = [...row.querySelectorAll('.fx-name')].map(e => e.getBoundingClientRect());
          return home.right <= score.left && away.left >= score.right && home.width > 0 && away.width > 0;
        });
        rows[0].click();
        document.querySelector('#muTable').click();
        const card = document.querySelector('#muOverlay .mu-card');
        const players = [...card.querySelectorAll('.mu-side .lrow')];
        const points = players.length >= 22 && players.every(row => {
          const pts = row.querySelector('.sp-pts').getBoundingClientRect();
          const name = row.querySelector('.plink').getBoundingClientRect();
          return name.right + 4 <= pts.left && Math.abs(pts.right - row.getBoundingClientRect().right) <= 1;
        });
        const fits = card.scrollWidth <= card.clientWidth + 1;
        document.querySelector('#muClose').click();
        return { overall, form, names, points, fits };
      });
      await page.waitForFunction(() => !ovSkipClose);
      for (const [name, ok] of Object.entries(results)) assert.ok(ok, width + 'px ' + name);
      console.log('PASS ', width, 'px standings and matchup scores remain readable');
    }
    // A long manager name plus a stale LIVE pill used to stack the tabs
    // three deep at 1024px and leave More stranded on a second row at 1280.
    // As above, sync.js and every external request are blocked.
    await page.setViewport({ width: 1024, height: 768 });
    await page.goto(base + '/?demo', { waitUntil: 'networkidle2' });
    await page.evaluate(() => {
      demoMode = false;
      state.view = 'team';
      whoami = state.managers[0].id;
      state.managers[0].name = 'Sample Manager';
      authUser = { uid: 'local-test', email: 'manager@example.test' };
      syncConnected = true;
      state.fixtures = [{ home: 'Home', away: 'Visitors', started: true, minutes: 30 }];
      state.feedGenerated = new Date(Date.now() - 600000).toISOString();
      render();
    });
    for (const [width, height] of [[1024, 768], [1280, 720], [1366, 768], [1440, 900]]) {
      await page.setViewport({ width, height });
      const layout = await page.evaluate(() => {
        const tabs = [...document.querySelectorAll('#nav > button, #nav > details')];
        const bar = document.querySelector('.topbar');
        return {
          chips: !!bar.querySelector('#whoBtn') && !!bar.querySelector('.live-pill'),
          oneRow: tabs.length === 5 && new Set(tabs.map(t => t.offsetTop)).size === 1,
          compact: bar.offsetHeight <= (innerWidth >= 1200 && innerWidth < 1440 ? 75 : 100),
          noOverflow: bar.scrollWidth <= innerWidth,
          clearsBar: parseFloat(getComputedStyle(document.documentElement).scrollPaddingTop) >= bar.offsetHeight,
        };
      });
      for (const [key, value] of Object.entries(layout)) assert.ok(value, width + 'px ' + key);
      await page.click('.nav-more summary');
      await page.click('.nav-more [data-view="settings"]');
      assert.ok(await page.evaluate(() => state.view === 'settings' && !document.querySelector('.nav-more[open]')));
      console.log('PASS ', width, 'px laptop tabs stay together and Settings remains reachable');
    }
    assert.deepEqual(errors, []);
    console.log('PASS  Escape restores focus and no page errors');
  } finally {
    await browser.close();
  }
})().catch(e => { console.error(e); process.exitCode = 1; });
