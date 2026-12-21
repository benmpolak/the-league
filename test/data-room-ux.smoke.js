/* Ben, 19 Dec. Only deterministic demo squads, fake dates and local JS.
   Check what a manager sees, including the columns under each heading. */
'use strict';
const assert = require('node:assert/strict');
const puppeteer = require('puppeteer-core');
const origin = new URL(process.env.TEST_BASE_URL || 'http://localhost:8125').origin;
const chrome = process.env.CHROME_BIN || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';

(async () => {
  const browser = await puppeteer.launch({ executablePath: chrome, headless: true });
  try {
    const page = await browser.newPage(), errors = [];
    page.on('pageerror', e => errors.push(e.message));
    await page.setBypassServiceWorker(true);
    await page.setRequestInterception(true);
    page.on('request', req => {
      const u = new URL(req.url());
      return u.origin === origin && req.method() === 'GET' && !/\/(sync|usage|sw)\.js$|\/data\//.test(u.pathname)
        ? req.continue() : req.abort();
    });
    for (const width of [320, 375, 390, 430, 1280]) {
      await page.setViewport({ width, height: width === 320 ? 700 : 844, isMobile: width < 700, hasTouch: width < 700 });
      await page.goto(origin + '/index.html?sandbox&nosync', { waitUntil: 'domcontentloaded' });
      const checks = await page.evaluate(() => {
        const done = [];
        const check = (what, ok) => { if (!ok) throw new Error(what + ' at ' + innerWidth); done.push(what); };
        const grid = key => document.querySelector(`[data-grid="${key}"]`);
        const go = tab => { state.view = 'data'; dataView.tab = tab; render(); };
        const rect = el => el.getBoundingClientRect();
        Date.now = () => Date.parse(gwFrom(20)) + 60000;
        state = buildDemoState();
        whoami = state.managers[0].id;
        state.transfers = [];
        const mid = whoami, other = state.managers[1].id;
        for (let i = 1; i < 20; i++) state.matchStats['gw' + (i + 1)] = { ...state.matchStats.gw1, gw: i };
        go('players');
        if (innerWidth <= 700) {
          check('current points visible', !!grid('players').querySelector('th[data-stat=pts]'));
          check('two players on screen', rect(grid('players').querySelectorAll('tbody tr')[1]).bottom < rect(document.querySelector('#nav')).top);
          const toggle = () => document.querySelector('#dxToggle');
          toggle().click();
          const pos = document.getElementById('dxPos');
          check('filters open', pos.offsetWidth > 0);
          pos.value = 'GK'; pos.dispatchEvent(new Event('change'));
          toggle().click();
          check('filter stays active after folding', toggle().textContent.includes('(1)') && dataView.pos === 'GK' && !document.getElementById('dxPos').offsetWidth);
        }
        const choose = (id, v) => {
          const el = document.getElementById(id);
          el.value = v;
          el.dispatchEvent(new Event('change'));
        };
        choose('dxPos', '');
        choose('dxOwner', String(mid));
        choose('dxScope', 'free');
        check('scope replaces owner', dataView.owner == null && !document.querySelector('#dxOwner').value);
        const owned = ownedIdsAt(transferGw());
        for (const scope of ['free', 'waivers']) {
          choose('dxScope', scope);
          const expected = PLAYERS.filter(p => !owned.has(p.id) && !hasLeft(p) && !arrivalLocked(p) && onWaivers(p) === (scope === 'waivers'));
          check(scope + ' eligibility', document.querySelector('.data-explorer').textContent.includes('Showing ' + Math.min(40, expected.length) + ' of ' + expected.length));
        }
        choose('dxOwner', String(other));
        check('squad clears conflicting scope', dataView.scope === 'all' && grid('players').querySelectorAll('[data-cmp]').length === 14);
        choose('dxOwner', '');
        state.watchlists[mid] = [1]; state.autolists[mid] = [2]; state.windowClaims[mid] = [{ in: 3, out: 4 }];
        save();
        const local = load();
        check('offline private lists kept', local.watchlists[mid][0] === 1 && local.autolists[mid][0] === 2 && local.windowClaims[mid][0].in === 3);
        _colPrefs = ['rate', 'min', 'pts', 'ppg', 'g', 'a', 'cs'];
        render();
        check('custom columns kept', grid('players').querySelector('[data-stat]').dataset.stat === 'rate');
        _colPrefs = null;
        go('league');
        for (const key of ['points','rank','starters']) {
          const el = grid(key);
          el.scrollLeft = el.scrollWidth;
          const cell = el.querySelector('tbody tr').cells[key === 'starters' ? 1 : 0];
          check(key + ' identity stays in view', rect(cell).left >= rect(el).left - 1 && rect(cell).right <= rect(el).right + 1);
        }
        const previous = grid('starters').scrollLeft;
        const sort = () => document.querySelector('[data-stsort=one]');
        sort().focus({ preventScroll: true }); sort().click();
        check('sort keeps focus and offset', Math.abs(grid('starters').scrollLeft - previous) < 2 &&
          sort() === document.activeElement && sort().parentElement.getAttribute('aria-sort') === 'descending');
        sort().click();
        check('reverse sort stays visible', sort().parentElement.getAttribute('aria-sort') === 'ascending' &&
          rect(sort()).right <= rect(grid('starters')).right + 1);
        go('archive');
        for (const season of LEAGUE_HISTORY.filter(x => x.draft?.length)) {
          const board = grid('board-' + season.season).querySelector('table');
          const order = season.draft.filter(d => d[0] === 1).sort((a,b) => a[1]-b[1]).map(d => d[2]);
          check(season.season + ' every archived pick under its manager', season.draft.every(([round,pick,owner,name]) => {
            const col = order.indexOf(owner) + 1;
            const td = board.rows[round].cells[col];
            return board.rows[0].cells[col].textContent === season.managers[owner].name &&
              td.querySelector('small').textContent === '#' + pick && td.textContent.includes(name);
          }));
        }
        const seller = seasonContributors(mid).find(r => r.pts > 0).p;
        const replacement = PLAYERS.find(p => p.pos === seller.pos && !ownedIdsAt(18).has(p.id));
        state.transfers = [{ managerId: mid, gw: 18, outId: seller.id, inId: replacement.id, t: Date.now() }];
        state.view = 'table';
        for (const mode of ['overall','form']) {
          tableView = { mode, n: 5 }; render();
          check(mode + ' form control', !!document.querySelector('#tblFormN') === (mode === 'form'));
          const row = document.querySelector(`[data-mgr-row="${mid}"]`), w = rect(row.cells[1]).width;
          row.click();
          check(mode + ' name column holds', w > 95 && rect(row.cells[1]).width >= w - 1);
          const detail = document.getElementById('bd-' + mid);
          const total = [...detail.querySelectorAll('.sp-pts')].reduce((t, el) => t + Number(el.textContent), 0);
          check(mode + ' totals include sold player', detail.querySelector(`[data-contributor="${seller.id}"]`)?.textContent.includes('former')
            && total === +row.cells[row.cells.length - 1].textContent);
          check(mode + ' XI counts are not cut off', [...detail.querySelectorAll('.contributor-xi')].every(el =>
            el.scrollWidth <= el.clientWidth && /^XI ×\d+$/.test(el.textContent)));
          check(mode + ' lists the whole squad with season lines', managerSquad(mid).every(p => {
            const line = playerPoints(p.id).lines.join(' · '), el = detail.querySelector(`[data-contributor="${p.id}"]`);
            return el && (!line || el.querySelector('.contributor-season')?.textContent === line);
          }));
        }
        state.transfers = [];
        state.view = 'transfers'; transfersView.tab = 'trades'; render();
        const picker = document.querySelector('#tradeWith');
        picker.value = String(other); picker.dispatchEvent(new Event('change'));
        const box = (side, pos) => [...document.querySelectorAll(`[data-trside="${side}"]`)].find(x => PLAYER_BY_ID[x.value].pos === pos);
        const field = document.getElementById('tradeCheck');
        const mine = squadAt(mid,transferGw()), theirs = squadAt(other,transferGw());
        const bad = mine.flatMap(x => theirs.map(y => [x,y])).find(([x,y]) =>
          !squadShapeOk([...mine.filter(z => z !== x), y]) || !squadShapeOk([...theirs.filter(z => z !== y), x]));
        const [a,b] = bad;
        box('mine',a.pos).click(); box('theirs',b.pos).click();
        check('trade identifies manager and position before submit', [mid,other].some(id => field.textContent.includes(managerName(id)))
          && /GK|MF|DF|FW/.test(field.textContent) && !state.trades.length);
        box('theirs',b.pos).click(); box('theirs',a.pos).click();
        check('legal correction clears trade warning', /Both squads fit/.test(field.textContent));
        const examples = [{}, {waiver:true}, {windowDraft:true}, {trade:'a'}, {trade:'a'}, {trade:'b'}];
        state.transfers = examples.map((x,i) => ({managerId:mid, gw:21, inId:replacement.id, outId:seller.id, t:i, ...x}));
        const host = document.createElement('div');
        host.innerHTML = troughActivityCard();
        check('one free, one weekly, one window, two distinct trades', [...host.querySelectorAll('tbody tr:first-child td.num')].map(x=>x.textContent).join() === '1,1,1,2,5');
        state.transfers = [];
        const scorer = PLAYERS.find(p => p.pos === 'FW');
        const others = TEAMS.filter(t => t.name !== scorer.team);
        state.fixtures = [0,1].map(k => ({id:k+101,gw:21,started:true,finished:true,home:scorer.team,away:others[k].name,hs:k,as:0,date:new Date(Date.now()+k*3600000).toISOString()}));
        state.matchStats.gw21 = {gw:20, final:true, playerStats:{[scorer.id]:{min:180,st:2,g:1}}};
        const line = vidiLines(20)[0];
        check('two starts show combined events without a false score', line.at.includes('combined') && !line.txt.includes('0–0'));
        state.fixtures[1].started = state.fixtures[1].finished = false;
        check('only one started retains its score', vidiLines(20)[0].txt.includes('0–0'));
        return done;
      });
      console.log('PASS', width, checks.length, 'checks');
    }
    assert.deepEqual(errors, []);
  } finally { await browser.close(); }
})().catch(e => { console.error(e); process.exitCode = 1; });
