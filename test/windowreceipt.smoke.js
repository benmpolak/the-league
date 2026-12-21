/* Ben, 19 Dec: confirm Window Waiver writes, including rapid edits, using a
   synthetic January clock and a hand-driven server. No external requests. */
'use strict';
const puppeteer = require('puppeteer-core');
const chrome = process.env.CHROME_BIN || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const base = new URL(process.env.TEST_BASE_URL || 'http://localhost:8125');
(async () => {
  const browser = await puppeteer.launch({ executablePath: chrome, headless: 'new' });
  try {
    const page = await browser.newPage(), errors = [];
    page.on('pageerror', err => errors.push(err.message));
    await page.setViewport({ width: 320, height: 700, isMobile: true, hasTouch: true });
    await page.setBypassServiceWorker(true);
    await page.setRequestInterception(true);
    page.on('request', r => {
      const u = new URL(r.url());
      return u.origin === base.origin && r.method() === 'GET' && !/\/(sync|usage|sw)\.js$/.test(u.pathname)
        ? r.continue() : r.abort();
    });
    await page.goto(base.origin + '/index.html?sandbox', { waitUntil: 'domcontentloaded' });
    const report = await page.evaluate(async () => {
      const checks = [];
      const check = (ok, msg) => { if (!ok) throw Error(msg); checks.push(msg); };
      const tick = () => new Promise(r => setTimeout(r, 10));
      Date.now = () => Date.parse('2027-01-09T13:00:00Z');
      const calls = [];
      window.WCSync = { call: (action, data) => new Promise((resolve, reject) => {
        calls.push({ action, data, resolve, reject });
      }) };
      state = buildDemoState(); state.transfers = [];
      const mid = 1, gw = currentGwIndex();
      const own = squadAt(mid, transferGw()).filter(p => p.pos === 'DF');
      const owned = ownedIdsAt(transferGw());
      const free = PLAYERS.filter(p => p.pos === 'DF' && !owned.has(p.id)).slice(0, 6);
      const pen = free.slice(0, 3), week = free.slice(3);
      const ids = Object.fromEntries(PLAYERS.filter(p => !pen.includes(p)).map(p => [p.id, p.club]));
      state.draftPool = { at: Date.now(), window: 'january-2027', ids, closed: false };
      state.view = 'transfers'; transfersView.tab = 'window';
      window.onAuthChanged({ uid: 'a' });
      window.onMembershipSnapshot({ managerId: mid, role: 'manager' });
      const btn = sel => document.querySelector(sel);
      const text = sel => btn(sel)?.textContent || '';
      const status = () => text('.window-status');
      const msg = () => text('#toast');
      const order = () => myWindowClaims(mid).map(c => c.in).join();
      const first = { in: pen[0].id, out: own[0].id }, second = { in: pen[1].id, out: own[1].id };
      const add = c => {
        btn('#wcIn').value = c.in;
        btn('#wcOut').value = c.out;
        btn('#wcAdd').click();
      };
      check(btn('#wcAdd').disabled && /Loading/.test(status()), 'private list loads before editing');
      window.onPrivateSnapshot({});
      Object.defineProperty(navigator, 'onLine', { value: false, configurable: true });
      add(first); await tick();
      check(!calls.length && !order() && /offline/i.test(msg()) && !/lodged/i.test(msg()), 'offline add has no false receipt');
      delete navigator.onLine;
      add(first); await tick();
      check(/Saving/.test(status()) && !/lodged/i.test(msg()) && !state.windowClaims[mid]?.length, 'draft is provisional');
      check(calls[0]?.action === 'windowClaimSet' && calls[0].data.claims[0].in === first.in, 'sends the intended list');
      add(second); await tick();
      check(calls.length === 1 && order() === [first.in, second.in].join(), 'rapid edits queue in order');
      calls.shift().resolve({ ok: true }); await tick();
      check(calls[0].data.claims.length === 2 && /Saving/.test(status()) && !/lodged/i.test(msg()), 'delayed reply cannot confirm the next request');
      calls.shift().reject(Error('Second change refused')); await tick();
      check(order() === String(first.in) && /Second change refused/.test(msg()), 'rejection rolls back to last saved list');
      window.onPrivateSnapshot({});
      check(order() === String(first.in), 'delayed previous snapshot cannot clear the receipt');
      window.onPrivateSnapshot({ windowClaims: [first] });
      add(second); await tick();
      window.onPrivateSnapshot({ windowClaims: [first, second] });
      check(/Saving/.test(status()), 'private echo before the receipt stays provisional');
      calls.shift().resolve({ ok: true }); await tick();
      check(/2 lodged/.test(status()) && /saved/.test(msg()), 'success only after confirmation');
      btn('[data-wcdel="1"]').click(); await tick();
      btn('[data-wcdel="0"]').click(); await tick();
      check(/Withdrawing/.test(status()) && !/nothing lodged/i.test(status()), 'withdrawal is provisional');
      calls.shift().resolve({ ok: true }); await tick();
      calls.shift().resolve({ ok: true }); await tick();
      window.onPrivateSnapshot({ windowClaims: [first, second] });
      window.onPrivateSnapshot({ windowClaims: [first] });
      check(!order(), 'older echoes cannot undo a confirmed withdrawal');
      window.onPrivateSnapshot({});
      window.onPrivateSnapshot({ windowClaims: [first] });
      check(order() === String(first.in), 'later edit on another device comes through');
      add(second); await tick();
      calls.shift().resolve({}); await tick();
      check(/not confirm/i.test(msg()) && order() === String(first.in), 'missing receipt gives no success');
      add(second); await tick();
      window.onPrivateSnapshot({ windowClaims: [first, second] });
      window.onPrivateSnapshot({ windowClaims: [second, first] });
      calls.shift().resolve({ ok: true }); await tick();
      check(order() === [second.in, first.in].join() && /changed again/.test(msg()), 'newer private order beats the earlier receipt');
      window.onPrivateSnapshot({ windowClaims: [second, first], claims: { [gw]: [first] },
        autolist: [first.in], watchlist: [second.in] });
      const stored = JSON.parse(localStorage.getItem(LS_KEY));
      const lists = ['windowClaims', 'claims', 'watchlists', 'autolists'];
      check(lists.every(k => Object.keys(state[k]).length && !Object.keys(stored[k]).length), 'private lists stay in memory only');
      localStorage.setItem(LS_KEY, JSON.stringify(state)); // old cache, prior to the fix
      const reloaded = load();
      check(lists.every(k => !Object.keys(reloaded[k]).length), 'older synced save cannot restore private lists');
      save();
      check(reloaded?.phase === 'season' && !Object.keys(reloaded.windowClaims).length, 'online reload keeps season but waits for private data');
      for (const isWindow of [true, false]) {
        const tab = isWindow ? 'window' : 'claims', targets = isWindow ? pen : week;
        const list = targets.map((p, i) => ({ in: p.id, out: i === 1 ? -12 : own[i].id, t: 17 }));
        transfersView.tab = tab;
        window.onPrivateSnapshot(isWindow ? { windowClaims: list } : { claims: { [gw]: list } });
        const row = btn('.claim-dead'), select = btn('.claim-repair select'), save = btn('[data-fix-drop]');
        check(row && row.innerText.includes('no longer in your squad') && select && save.disabled, tab + ' explains a dead claim on the row');
        check(row.scrollWidth <= row.clientWidth + 1 && save.getBoundingClientRect().right <= innerWidth, tab + ' repair controls fit at 320px');
        select.value = own[1].id;
        select.dispatchEvent(new Event('change'));
        check(!save.disabled && !calls.length, tab + ' needs an explicit save');
        save.click(); await tick();
        const call = calls.shift(), fixed = call.data.claims;
        check(call.action === (isWindow ? 'windowClaimSet' : 'claimSet') && fixed.length === list.length
          && fixed.every((c, k) => c.in === list[k].in && c.out === own[k].id), tab + ' fixes the drop in place');
        call.resolve({ ok: true, replacedThrough: gw, savedClaims: fixed.map(c => ({ ...c, t: 3 })), savedAt: 3 });
        await tick();
        check(!btn('.claim-dead') && btn(isWindow ? '.window-status' : '.claim-saved'), tab + ' repaired and confirmed');
      }
      transfersView.tab = 'window'; render();
      setWindowClaims(mid, [first]); await tick();
      setWindowClaims(mid, [first, second]); await tick();
      window.onAuthChanged({ uid: 'b' });
      check(lists.every(k => !Object.keys(state[k]).length), 'account switch clears all four lists immediately');
      window.onMembershipSnapshot({ managerId: 2, role: 'manager' });
      window.onPrivateSnapshot({});
      calls.shift().resolve({ ok: true }); await tick();
      check(!calls.length && !order() && !myWindowClaims(2).length && !/lodged/.test(msg()), 'account switch cancels queued edits and ignores late receipts');
      return checks;
    });
    if (errors.length) throw Error(errors.join('\n'));
    for (const name of report) console.log('PASS', name);
    console.log('[window receipt]', report.length, 'passed');
  } finally { await browser.close(); }
})().catch(err => { console.error(err); process.exitCode = 1; });
