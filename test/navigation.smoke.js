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
    assert.deepEqual(errors, []);
    console.log('PASS  Escape restores focus and no page errors');
  } finally {
    await browser.close();
  }
})().catch(e => { console.error(e); process.exitCode = 1; });
