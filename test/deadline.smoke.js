/* Dashboard deadline check. Synthetic squad, clock and calendar on a narrow
 * phone. No auth, live league, usage scripts or external requests. */
'use strict';
const puppeteer = require('puppeteer-core');
const base = new URL(process.env.TEST_BASE_URL || 'http://localhost:8125');
const chrome = process.env.CHROME_BIN || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
(async () => {
  const browser = await puppeteer.launch({ executablePath: chrome, headless: 'new' });
  try {
    const p = await browser.newPage();
    const errors = [];
    p.on('pageerror', e => errors.push(e.message));
    await p.setViewport({ width: 320, height: 800, isMobile: true, hasTouch: true });
    await p.setBypassServiceWorker(true);
    await p.setRequestInterception(true);
    p.on('request', req => {
      const u = new URL(req.url());
      return u.origin === base.origin && req.method() === 'GET' && !/\/(sync|usage|sw)\.js$/.test(u.pathname)
        ? req.continue() : req.abort();
    });
    await p.goto(base.origin + '/index.html?sandbox', { waitUntil: 'networkidle2' });
    const checks = await p.evaluate(() => {
      const checks = [];
      const check = (what, ok) => {
        if (!ok) throw new Error(what + ' / ' + document.querySelector('.xi-deadline')?.innerText);
        checks.push(what);
      };
      const start = Date.parse(gwFrom(0));
      let now = start + 1000;
      Date.now = () => now;
      const s = freshState();
      s.phase = 'season';
      s.draft.order = s.managers.map(m => m.id);
      for (const [pos, count] of [['GK', 2], ['DF', 5], ['MF', 5], ['FW', 2]]) {
        for (const q of PLAYERS.filter(x => x.pos === pos).slice(0, count)) {
          q.status = 'a';
          s.draft.picks.push({ managerId: 1, playerId: q.id, n: s.draft.picks.length + 1 });
        }
      }
      state.view = 'dash';
      applySharedSnapshot(s);
      window.onAuthChanged({ uid: 'test' });
      window.onMembershipSnapshot({ managerId: 1, role: 'manager' });
      window.onSyncConnection(true);
      state.view = 'dash';
      state.feedGenerated = new Date(now).toISOString();
      state.fixtures = [];
      const xi = lineupFor(1, 1), benchPids = benchFor(1, 1).map(p => p.id);
      state.lineups[1] = { 0: xi, '0-t': start - 100 };
      const card = () => document.querySelector('.xi-deadline');
      const status = () => card().querySelector('.xi-status').textContent;
      const alerts = () => card().querySelector('ul')?.innerText || '';
      render();
      check('live GW1 points to GW2', nextEditableGw() === 1 && card().dataset.gw === '1' && card().querySelector('time').dateTime === new Date(gwFrom(1)).toISOString());
      teamView.mid = 2; teamView.gw = 0;
      document.querySelector('[data-goto="team"]').click();
      check('Set my lineup resets both the manager and the round', state.view === 'team' && teamView.mid === 1 && teamView.gw === 1);
      state.view = 'dash'; render();
      check('missing fixtures never put the whole XI on a blank', /Waiting for the GW2 fixtures/.test(assistantCard(1, 1)) && !assistantCard(1, 1).includes('has no fixture'));
      check('carried XI is not a save', /carried over/.test(status()));
      const a = PLAYER_BY_ID[xi[0]], b = PLAYER_BY_ID[xi[1]], sub = PLAYER_BY_ID[benchPids[0]];
      a.status = 'i'; b.status = 's'; sub.status = 's';
      render();
      check('starter issues exclude bench flags', /injured/.test(alerts()) && /suspended/.test(alerts()) && !card().querySelector('ul [data-pcard="' + sub.id + '"]'));
      check('no fixture warning on unavailable feed', !/no fixture/.test(alerts()));
      const [h, v] = TEAMS.filter(t => t.name !== a.team);
      const fx = (home, away, gw = 3) => ({ home, away, gw, date: new Date(Date.parse(gwFrom(gw - 1)) + 3600000).toISOString() });
      state.fixtures = [fx(h.name, v.name, 2)];
      render();
      check('a partial calendar is not a blank for the Assistant Manager', !assistantCard(1, 1).includes('has no fixture'));
      check('truncated calendar cannot declare a blank', !/no fixture/.test(alerts()));
      for (const t of TEAMS.filter(t => t.name !== a.team)) {
        state.fixtures.push(fx(a.team, t.name), fx(t.name, a.team));
      }
      render();
      check('the Assistant Manager still reports a confirmed blank', assistantCard(1, 1).includes('has no fixture in GW2'));
      check('confirmed blank and injury occupy one row', /no fixture/.test(alerts()) && card().querySelectorAll('[data-pcard="' + a.id + '"]').length === 1);
      check('320px card fits the screen', card().scrollWidth <= card().clientWidth && card().getBoundingClientRect().right <= innerWidth);
      state.feedGenerated = new Date(now - 91 * 60e3).toISOString();
      render();
      check('stale data suppresses availability warnings', !alerts() && /news unconfirmed/.test(card().textContent));
      state.lineups[1][1] = xi.slice();
      state.lineups[1]['1-t'] = start;
      render();
      check('a valid stamped XI is saved', /XI saved/.test(status()));
      pendingLineups.set('1:1', { mid: 1, gw: 1, xi, benchPids });
      render();
      check('pending change overrides old save', /Saving/.test(status()));
      pendingLineups.clear();
      state.lineups[1][1].pop();
      render();
      check('a shortened XI with an old stamp is unconfirmed', /unconfirmed/.test(status()));
      state.lineups[1][1] = xi.slice();
      render();
      window.onSyncConnection(false);
      check('disconnected cached save is unconfirmed', /unconfirmed/.test(status()));
      window.onSyncConnection(true);
      check('reconnection restores the confirmed status', /XI saved/.test(status()));
      now = Date.parse(gwFrom(1)) - 1000;
      tickLineupDeadline();
      check('clock updates without a full redraw', /1s left/.test(card().textContent));
      now += 1000;
      tickLineupDeadline();
      check('at the exact deadline the next round opens', card().dataset.gw === '2');
      now = Date.parse(gwFrom(GAMEWEEKS.length - 1));
      tickLineupDeadline();
      check('no action after the final deadline', nextEditableGw() == null && !card());
      now = start;
      window.onAuthChanged(null);
      check('signed-out dashboard has no private deadline card', !card());
      return checks;
    });
    for (const name of checks) console.log('PASS', name);
    if (errors.length) throw new Error(errors.join('\n'));
    console.log(checks.length + '/' + checks.length + ' passed');
  } finally {
    await browser.close();
  }
})().catch(e => { console.error(e); process.exitCode = 1; });
