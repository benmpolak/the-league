/* 19 Dec, Ben. A completed round robin, a handicap tie and a final won
 * despite losing the aggregate. Synthetic teams, no Firebase or feed. */
'use strict';
const puppeteer = require('puppeteer-core');
const base = new URL(process.env.TEST_BASE_URL || 'http://localhost:8125');
const chrome = process.env.CHROME_BIN || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';

(async () => {
  const browser = await puppeteer.launch({ executablePath: chrome, headless: true });
  try {
    const page = await browser.newPage();
    const errors = [];
    page.on('pageerror', err => errors.push(err.message));
    await page.setViewport({ width: 320, height: 700, isMobile: true, hasTouch: true });
    await page.setBypassServiceWorker(true);
    await page.setRequestInterception(true);
    page.on('request', req => {
      const u = new URL(req.url());
      return u.origin === base.origin && req.method() === 'GET' && !/\/(sync|usage|sw)\.js$|\/data\//.test(u.pathname)
        ? req.continue() : req.abort();
    });
    await page.goto(base.origin + '/index.html?sandbox&nosync', { waitUntil: 'domcontentloaded' });
    const checks = await page.evaluate(() => {
      const out = [];
      const test = (name, ok) => {
        if (!ok) throw new Error(name + ' / ' + document.querySelector('main').innerText.slice(0, 360));
        out.push(name);
      };
      const open = v => { state.view = v; render(); };
      const one = sel => document.querySelector(sel);
      const score = sel => one(sel + ' .fx-score')?.textContent.trim().replace(/\s+/g, '');
      const fits = () => document.documentElement.scrollWidth <= innerWidth;
      state = buildDemoState();
      state.transfers = []; state.fixtures = []; state.matchStats = {}; state.adjustments = {};
      GAMEWEEKS.forEach(g => { g.finished = false; });
      let now = Date.parse(gwFrom(33)) + 1000;
      Date.now = () => now;
      whoami = 1;
      const ps = Object.fromEntries(state.draft.picks.map(p => [p.playerId, { min: 90, st: 1 }]));
      const seed = (i, scores = {}, final = true) => {
        state.matchStats['gw' + (i + 1)] = { gw: i, final, playerStats: ps };
        state.adjustments[i] = {};
        for (const { id } of state.managers) {
          const pts = scores[id] ?? 60 - id;
          state.adjustments[i][lineupFor(id, i)[0]] = pts - gwManagerPoints(id, i);
        }
      };
      for (let i = 0; i < 32; i++) seed(i);
      open('dash');
      test('unsettled GW33 does not invent a tie', one('main').innerText.includes('Waiting for the final league table'));
      seed(32);
      const regular = JSON.stringify(h2hStandings());
      const gap = playoffState().handicaps[0];
      test('real QF and handicap', gap === 63 && playoffState().qfs[0].join() === '1,8');
      seed(33, { 1: 30, 8: 92 }, false);
      render();
      test('live QF includes the head start', score('.fx-hero') === '93–92' && fits());
      test('no regular draw odds', one('.fx-hero').closest('.card').innerText.includes('+63 included') && !one('.prob-bar'));
      one('.fx-hero').click();
      test('QF opens the right matchup', score('#muOverlay') === '93–92' && one('#muOverlay .mu-card').innerText.includes('Quarter-final'));
      seed(33, { 1: 30, 8: 93 });
      render();
      test('scorecard refresh honours high seed at level scores', score('#muOverlay') === '93–93' && one('#muOverlay').innerText.includes('through as higher seed'));
      one('#muOverlay').remove();
      whoami = 8; teamView.mid = 8; teamView.gw = 33; teamView.showOpp = true;
      open('team');
      test('opponent pitch includes head start', one('#showOpp') && one('.duel-opp h3 b.gold').textContent === '93');
      open('dash');
      h2hView.gw = 2;
      one('[data-goto="h2h"]').click();
      test('Matches opens on four QFs', h2hView.gw === 33 && document.querySelectorAll('main > .card:first-child [data-mu]').length === 4 && fits());
      one('#gwPrev').click();
      test('regular fixtures still available', h2hView.gw === 32 && document.querySelectorAll('main > .card:first-child [data-mu]').length === 6);
      one('#gwNext').click(); one('#gwNext').click();
      test('two SFs with no premature result', h2hView.gw === 34 && document.querySelectorAll('main > .card:first-child [data-mu]').length === 2 && !one('#copyPreview'));
      one('#gwNext').click();
      test('pending finalists explained', one('main').innerText.includes('Waiting for the semi-final results'));
      seed(34, { 1: 45, 4: 45, 2: 50, 3: 45 });
      seed(35, { 1: 41, 2: 40 });
      seed(36, { 1: 41, 2: 40 });
      seed(37, { 1: 20, 2: 40 }, false);
      now = Date.parse(gwFrom(37)) + 1000;
      open('dash');
      test('eliminated manager gets no invented opponent', !one('.fx-hero') && one('main').innerText.includes('no tie'));
      whoami = 1; render();
      test('unsettled leg does not count for the title', playoffState().champion == null && one('.po-note').innerText.includes('after 2 of 3 2–0'));
      seed(37, { 1: 20, 2: 40 });
      render();
      test('final won despite trailing on aggregate', playoffState().champion === 1 && /Legs won 2–1 · Aggregate 102–120/.test(one('.po-note').innerText));
      one('[data-goto="h2h"]').click();
      test('last gameweek is selectable and final', h2hView.gw === 37 && one('#gwNext').disabled && fits() && one('.po-note').innerText.includes('Legs won 2–1'));
      open('table');
      test('bracket prioritises legs won', [...document.querySelectorAll('.br-col:last-child .br-pts')].map(x => x.innerText).join() === '2,1' && fits());
      test('fixed bracket and all three legs open', document.querySelectorAll('button.br-tie[data-mu]').length === 6 && document.querySelectorAll('.po-legs button').length === 3);
      one('.po-legs button').click();
      test('leg link opens correct scorecard', score('#muOverlay') === '41–40' && one('#muOverlay').innerText.includes('Legs won 2–1'));
      seed(34, { 1: 44, 4: 45, 2: 50, 3: 45 });
      render();
      test('a corrected semi-final does not leave an invalid matchup open', one('#muOverlay').innerText.includes('draw has changed'));
      one('#muOverlay').remove();
      seed(34, { 1: 45, 4: 45, 2: 50, 3: 45 });
      seed(36, { 1: 40, 2: 40 });
      open('h2h');
      test('aggregate breaks a tie on legs', playoffState().champion === 2 && one('.po-note').innerText.includes('on aggregate'));
      seed(37, { 1: 39, 2: 40 });
      render();
      test('regular seed breaks a tie on both', playoffState().champion === 1 && one('.po-note').innerText.includes('as higher seed'));
      test('regular table untouched', JSON.stringify(h2hStandings()) === regular && pairingsFor(33).length === 0);
      return out;
    });
    for (const name of checks) console.log('PASS', name);
    if (errors.length) throw new Error(errors.join('\n'));
    console.log(checks.length + ' passed');
  } finally { await browser.close(); }
})().catch(e => { console.error(e); process.exitCode = 1; });
