/* The Transfers hub header on a phone (Ian, 1 Dec 2026: "I still don't love
 * the transfers - it's a bit clunky").
 *
 * It was two rows of tabs, a row of chips, a status pill broken over four
 * lines, a tip that never went away and three lines to say a list was empty,
 * all above the first player. Pins:
 *   - 390px and 320px: every tab on ONE row, under its short name, and the
 *     page does not scroll sideways
 *   - a laptop still shows the full names, on one row, with both chips
 *   - on a phone a manager is not told he is acting as himself; the lens chip
 *     ("deals land in GW…") is always there
 *   - the Trough's status is still on the page, as lines rather than pills
 *   - the empty waiver-list line is NEVER hidden (learned three times), it is
 *     just one line on a phone, with its button
 *   - the basket tip can be put away, stays away through a redraw, and the
 *     basket itself is untouched by that
 *
 * Usage: python3 -m http.server 8125 (repo root) then node test/trhub.smoke.js
 */
'use strict';
const puppeteer = require('puppeteer-core');
const chromePath = process.env.CHROME_BIN || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const baseUrl = process.env.TEST_BASE_URL || 'http://localhost:8125';

let pass = 0, fail = 0;
const chk = (name, ok, detail = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`);
  if (ok) pass++; else fail++;
};

(async () => {
  const browser = await puppeteer.launch({ executablePath: chromePath, headless: 'new' });
  const pageErrors = [];
  const open = async vp => {
    const page = await browser.newPage();
    await page.setViewport(vp);
    page.on('pageerror', e => pageErrors.push(e.message));
    page.on('dialog', d => d.accept());
    await page.goto(baseUrl + '?sandbox&nosync', { waitUntil: 'networkidle2' });
    await page.waitForFunction(() => typeof state !== 'undefined' && state.managers.length === 12);
    await page.evaluate(() => {
      document.querySelectorAll('.overlay').forEach(o => o.remove());
      try { localStorage.removeItem(`${LS_NS}-basket-tip-off`); } catch {}
      state = buildDemoState(); state.phase = 'season'; state.transfers = []; state.claims = {};
      whoami = state.managers[0].id;
      state.view = 'transfers'; transfersView.tab = 'trough'; transfersView.scope = 'avail'; transfersView.owner = null;
      render(); window.scrollTo(0, 0);
    });
    return page;
  };
  const read = page => page.evaluate(() => {
    const tabs = [...document.querySelectorAll('.tr-tablist > .btn')];
    const rows = new Set(tabs.map(b => Math.round(b.getBoundingClientRect().top / 8)));
    const shown = b => getComputedStyle(b, '::before').content.replace(/^"|"$/g, '');
    const vis = el => !!el && !!el.offsetParent && el.getBoundingClientRect().width > 0;
    const wl = [...document.querySelectorAll('.lrow')].find(r => /No waiver requests on your list/.test(r.textContent));
    return {
      n: tabs.length, rows: rows.size,
      longSize: tabs.map(b => parseFloat(getComputedStyle(b).fontSize)), short: tabs.map(shown), full: tabs.map(b => b.textContent.trim()),
      sideways: document.documentElement.scrollWidth > innerWidth + 1,
      chips: [...document.querySelectorAll('.tr-lens > *')].filter(vis).map(x => x.textContent.replace(/\s+/g, ' ').trim()),
      status: (document.querySelector('.trough-status')?.textContent || '').trim(),
      statusTags: [...document.querySelectorAll('.trough-status .tag')].map(t => getComputedStyle(t).borderTopWidth),
      wl: !!wl, wlBtn: vis(wl?.querySelector('[data-trtab="claims"]')), wlMore: vis(wl?.querySelector('.wl-more')),
      tip: vis(document.querySelector('.basket-hint')), tipX: vis(document.querySelector('#bkTipOff')),
    };
  });

  // The sticky Sign column must not cover Compare, Watch or the rating.
  // Check actual hit targets, including the wider control in basket mode.
  const checkTransfers = async (page, width) => {
    const checks = await page.evaluate(() => {
      state.view = 'dash'; render();
      document.querySelector('[data-goto="transfers"][data-trstart]').click();
      const shortcut = state.view === 'transfers' && transfersView.tab === 'trough';
      state.waiverMeta = { ...state.waiverMeta, control: 'open' };
      transfersView.scope = 'free'; transfersView.out = null; transfersView.q = ''; render();
      const targets = sel => {
        const row = document.querySelector('#trResults ' + sel)?.closest('tr');
        if (!row) return false;
        row.scrollIntoView({ block: 'center', behavior: 'instant' });
        const left = row.querySelector('.act').getBoundingClientRect().left;
        return row.querySelector('.pcell').getBoundingClientRect().right <= left + 1
          && row.querySelector('[data-stat]').getBoundingClientRect().right <= left + 1
          && [sel, '[data-watch]', '[data-compare]'].every(s => {
            const btn = row.querySelector(s), r = btn.getBoundingClientRect();
            return r.width >= 26 && r.right <= innerWidth && btn.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2));
          });
      };
      const regular = targets('[data-trin]');
      const free = [...document.querySelectorAll('#trResults [data-trin]')].slice(0, 2).map(x => +x.dataset.trin);
      const squad = squadAt(whoami, transferGw());
      const lines = free.map((id, k) => ({ in: id, out: squad[k].id, t: k + 1 }));
      transfersView.basket = [lines[0]]; render();
      const basket = targets('[data-trbasket]');
      transfersView.basket = [];
      Date.now = () => Date.parse('2027-01-12T12:00:00Z');
      state.draftPool = { window: 'january-2027', at: Date.now(), ids: squad.map(p => p.id) };
      state.windowClaims = { [whoami]: lines };
      state.claims = { [currentGwIndex()]: { [whoami]: lines } };
      const fits = tab => {
        transfersView.tab = tab; render();
        const rows = [...document.querySelectorAll('.claim-priority')];
        return rows.length === 2 && rows.every(row => {
          const rect = row.getBoundingClientRect();
          const actions = [...row.querySelectorAll('.claim-btns button')];
          return row.scrollWidth <= row.clientWidth + 1 && rect.right <= innerWidth
            && actions.length === 3 && actions.every(b => {
              const r = b.getBoundingClientRect();
              return r.width >= 28 && r.right <= rect.right + 1 && r.bottom < rect.bottom;
            });
        });
      };
      return { shortcut, regular, basket, weekly: fits('claims'), windowList: fits('window') };
    });
    for (const [name, pass] of Object.entries(checks)) chk(width + 'px transfer controls ' + name, pass);
  };

  for (const w of [390, 320]) {
    const page = await open({ width: w, height: 760, deviceScaleFactor: 1, isMobile: true, hasTouch: true });
    const r = await read(page);
    chk(`${w}px: every tab on one row`, r.n >= 5 && r.rows === 1, `${r.n} tabs on ${r.rows} row(s)`);
    chk(`${w}px: under their short names`, r.longSize.every(s => s === 0) && r.short.slice(0, 2).join() === 'Trough,Waiver list' && r.short.includes('History'), r.short.join(' | '));
    chk(`${w}px: the full names are still what the buttons say to a reader`, r.full[0].startsWith('The Trough') && r.full.some(t => /Waiver order/.test(t)), r.full.join(' | '));
    chk(`${w}px: no sideways scroll`, !r.sideways);
    chk(`${w}px: the lens chip is there, and nobody is told he is acting as himself`, r.chips.length === 1 && /deals land in/.test(r.chips[0]), JSON.stringify(r.chips));
    chk(`${w}px: the Trough's status is on the page as lines, not pills`, r.status.length > 10 && r.statusTags.every(b => b === '0px'), `${r.status.slice(0, 50)} / ${r.statusTags.join()}`);
    chk(`${w}px: the empty waiver list is still said, in one line, with its button`, r.wl && r.wlBtn && !r.wlMore, JSON.stringify({ wl: r.wl, btn: r.wlBtn, more: r.wlMore }));
    if (w === 390) {
      chk('the basket tip is on show with a way to put it away', r.tip && r.tipX);
      await page.evaluate(() => document.querySelector('#bkTipOff').click());
      const gone = await page.evaluate(() => { render(); return { tip: !!document.querySelector('.basket-hint'), kept: localStorage.getItem(`${LS_NS}-basket-tip-off`), basketOn: BASKET_ON }; });
      chk('put away, it stays away through a redraw', !gone.tip && gone.kept === '1', JSON.stringify(gone));
      const sheet = await page.evaluate(async () => {
        const b = [...document.querySelectorAll('#trResults [data-trin]')].find(x => !x.dataset.why && x.dataset.waiv !== '1');
        if (!b) return { none: true };
        b.click(); await new Promise(r => setTimeout(r, 300));
        const pick = [...document.querySelectorAll('#outPickSheet [data-outpick]')].find(x => !x.dataset.why);
        if (pick) { pick.click(); await new Promise(r => setTimeout(r, 300)); }
        const alt = document.querySelector('#confirmSheet #cfAlt')?.textContent || '';
        document.querySelectorAll('.overlay').forEach(o => o.remove());
        return { alt };
      });
      chk('and the basket is still offered on the Sign sheet', sheet.none || /Basket it/.test(sheet.alt), JSON.stringify(sheet));
      await page.evaluate(() => { try { localStorage.removeItem(`${LS_NS}-basket-tip-off`); } catch {} });
    }
    await checkTransfers(page, w);
    await page.close();
  }

  const lap = await open({ width: 1280, height: 800, deviceScaleFactor: 1 });
  const L = await read(lap);
  chk('laptop: the full names, on one row', L.rows === 1 && L.longSize.every(s => s > 10) && L.short.every(s => s === 'none' || s === ''), `${L.rows} row(s), ${L.longSize.join()} / ${L.short.join()}`);
  chk('laptop: both chips, as before', L.chips.length === 2 && /acting as/.test(L.chips[0]) && /deals land in/.test(L.chips[1]), JSON.stringify(L.chips));
  chk('laptop: the status keeps its pills', L.statusTags.length > 0 && L.statusTags.every(b => b !== '0px'), L.statusTags.join());
  chk('laptop: the empty waiver line reads in full', L.wl && L.wlMore && L.wlBtn);
  await checkTransfers(lap, 1280);
  await lap.close();

  chk('no page errors', pageErrors.length === 0, pageErrors.join(' | '));
  await browser.close();
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
