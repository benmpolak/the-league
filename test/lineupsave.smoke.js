/* My Team swaps run against a synthetic squad, a deferred callable and
 * simulated public snapshots. Never load the Firebase module or a profile. */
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
    await p.setViewport({ width: 375, height: 800, isMobile: true, hasTouch: true });
    await p.setBypassServiceWorker(true);
    await p.setRequestInterception(true);
    p.on('request', req => {
      const u = new URL(req.url());
      const local = u.origin === base.origin && req.method() === 'GET' && !/\/(sync|usage)\.js$|\/sw\.js$/.test(u.pathname);
      return local || u.protocol === 'data:' ? req.continue() : req.abort();
    });
    await p.goto(base.origin + '/index.html?sandbox', { waitUntil: 'networkidle2' });
    const passes = await p.evaluate(async () => {
      const checks = [];
      function check(name, ok) {
        if (!ok) throw new Error(name + ' / ' + (document.querySelector('#toast')?.textContent || ''));
        checks.push(name);
      }
      const requests = [];
      const tick = () => new Promise(r => setTimeout(r, 0));
      const toastText = () => document.querySelector('#toast')?.textContent || '';
      const equal = (a, b) => JSON.stringify(a) === JSON.stringify(b);
      const tap = (id, surface = 'toggle') => document.querySelector('[data-' + surface + '="' + id + '"]').click();
      const swap = (a, b) => { tap(a); tap(b, 'pitch'); };
      const select = (id, next) => {
        const el = document.getElementById(id);
        el.value = next;
        el.dispatchEvent(new Event('change'));
      };
      const initial = freshState();
      initial.phase = 'season';
      initial.draft.order = initial.managers.map(m => m.id);
      for (const [pos, count] of [['GK', 2], ['DF', 5], ['MF', 5], ['FW', 2]]) {
        for (const q of PLAYERS.filter(x => x.pos === pos).slice(0, count)) {
          initial.draft.picks.push({ managerId: 1, playerId: q.id, n: initial.draft.picks.length + 1 });
        }
      }
      Date.now = () => Date.parse(GAMEWEEKS[0].from) - 3600000;
      window.WCSync = {
        league: 'the-league-sandbox',
        call: (action, data) => new Promise((resolve, reject) => requests.push({ action, data, resolve, reject })),
        auth: { user: () => ({ uid: 'u1' }), signOut: () => Promise.resolve() },
      };
      function echo(data, stamp) {
        const s = structuredClone(initial);
        if (data) {
          s.lineups[1] = { 0: data.xi.slice(), '0-t': stamp };
          s.benchOrders[1] = { 0: data.benchPids.slice() };
        }
        applySharedSnapshot(s);
      }
      echo();
      window.onAuthChanged({ uid: 'u1' });
      window.onMembershipSnapshot({ managerId: 1, role: 'manager' });
      state.view = 'team';
      teamView.mid = 1;
      teamView.gw = 0;
      render();
      const original = teamSheet(1, 0);
      const gk = id => PLAYER_BY_ID[id].pos === 'GK';
      const starter = original.xi.find(gk), sub = original.benchPids.find(gk);
      const [b, c] = original.benchPids.filter(id => !gk(id));
      const onPitch = id => !!document.querySelector('.pitch [data-pitch="' + id + '"]');
      const onBench = id => !!document.querySelector('.bench-strip [data-pitch="' + id + '"]');
      const beforeDeadline = Date.now;
      Date.now = () => Date.parse(GAMEWEEKS[0].from) + 3600000;
      render();
      tap(starter, 'pitch');
      check('locked team omits swap prompts and refuses the tap', !/tap two players/i.test(document.querySelector('#main').innerText)
        && !requests.length && /locked/.test(toastText()));
      demoMode = true;
      render();
      swap(starter, sub);
      check('demo still allows a local rehearsal with the round locked', !requests.length && onPitch(sub) && onBench(starter));
      demoMode = false;
      Date.now = beforeDeadline;
      echo();
      document.querySelector('[data-toggle="' + starter + '"] .lineup-name').click();
      check('a name selects the player without opening stats', !requests.length && teamView.pitchSel === starter
        && !document.querySelector('#pcardOverlay') && !!document.querySelector('.xi-chip[aria-pressed="true"]'));
      document.querySelector('[data-toggle="' + sub + '"] img.kit').click();
      await tick();
      check('a shirt still opens stats mid-swap without making a substitution',
        !!document.querySelector('#pcardOverlay') && !requests.length && teamView.pitchSel === starter);
      document.querySelector('#pcardOverlay').remove();
      const pick = () => document.querySelector('[data-toggle="' + starter + '"] button.xi-chip');
      pick().click();
      check('keyboard selection returns focus to the same swap button', document.activeElement === pick() && teamView.pitchSel == null);
      tap(starter);
      select('teamGw', 1);
      check('changing week clears the selection', teamView.pitchSel == null);
      select('teamGw', 0);
      tap(starter);
      select('teamMgr', 2);
      check('changing manager clears the selection', teamView.pitchSel == null);
      select('teamMgr', 1);
      tap(starter); tap(b);
      await tick();
      check('illegal swap makes no request', !requests.length && /shape/.test(toastText()));
      tap(starter); // cancel
      Object.defineProperty(navigator, 'onLine', { value: false, configurable: true });
      swap(starter, sub);
      await tick();
      check('offline swap never shows a saved receipt', !requests.length && /offline/i.test(toastText()) && !pendingLineups.size);
      check('offline restores XI and bench', equal(teamSheet(1, 0), original));
      delete navigator.onLine;
      tap(starter); tap(sub);
      await tick();
      const first = requests[0];
      check('list swap sends one valid XI and matching bench', requests.length === 1 && first.action === 'lineupSave'
        && xiValid(first.data.xi) && first.data.xi.includes(sub) && first.data.benchPids.length === 3
        && first.data.benchPids.includes(starter) && new Set([...first.data.xi, ...first.data.benchPids]).size === 14);
      check('pending preview has no success receipt or saved changes', /saving/i.test(toastText()) && !state.lineups[1]
        && !JSON.parse(localStorage.getItem(LS_KEY)).lineups[1]);
      check('pitch and bench both preview the swap', onPitch(sub) && onBench(starter));
      first.reject(new Error('That gameweek has kicked off'));
      await tick();
      check('refusal rolls back XI and bench and preserves the reason', equal(teamSheet(1, 0), original) && /kicked off/.test(toastText()));
      check('pitch and bench both restore the original side', onPitch(starter) && onBench(sub));

      swap(starter, sub);
      await tick();
      echo();
      check('intervening snapshot leaves the preview intact', teamSheet(1, 0).xi.includes(sub) && lineupFor(1, 0).includes(starter));
      tap(b, 'pitch'); tap(c, 'pitch');
      await tick();
      check('rapid bench reorder queues behind the first edit', requests.length === 2);
      const a = requests[1];
      a.resolve({ ok: true, benchSaved: true, savedAt: 100 });
      await tick();
      const second = requests[2];
      check('second edit builds on first without a premature receipt', requests.length === 3 && !/saved/i.test(toastText())
        && equal(second.data.xi, a.data.xi) && second.data.benchPids.indexOf(b) === a.data.benchPids.indexOf(c));
      echo();
      check('delayed pre-save snapshot cannot undo an accepted XI', lineupFor(1, 0).includes(sub));
      echo(a.data, 100);
      check('first echo does not hide the pending bench order', equal(teamSheet(1, 0).benchPids, second.data.benchPids));
      second.reject(new Error('Bench refused'));
      await tick();
      check('failed second edit goes back to the confirmed first', equal(teamSheet(1, 0).benchPids, a.data.benchPids)
        && lineupFor(1, 0).includes(sub) && /Bench refused/.test(toastText()));

      swap(b, c);
      await tick();
      const third = requests[3];
      echo(third.data, 200);
      third.resolve({ ok: true, benchSaved: true, savedAt: 200 });
      await tick();
      check('echo before receipt confirms both edits', /Lineup saved/.test(toastText()) && equal(teamSheet(1, 0).benchPids, third.data.benchPids));
      swap(b, c);
      await tick();
      requests[4].resolve({ ok: true });
      await tick();
      check('old server cannot confirm a bench change', /did not confirm/.test(toastText()) && equal(teamSheet(1, 0).benchPids, third.data.benchPids));

      swap(b, c);
      await tick();
      echo(original, 400);
      requests[5].resolve({ ok: true, benchSaved: true, savedAt: 300 });
      await tick();
      check('a newer edit elsewhere wins over an older receipt', equal(teamSheet(1, 0), original) && /changed while saving/.test(toastText()));
      swap(starter, sub);
      await tick();
      swap(b, c);
      window.onAuthChanged({ uid: 'u2' });
      window.onMembershipSnapshot({ managerId: 2, role: 'manager' });
      requests[6].resolve({ ok: true, benchSaved: true, savedAt: 500 });
      await tick();
      check('queued changes never follow a manager switch', requests.length === 7 && !pendingLineups.size && /Account changed/.test(toastText()));
      return checks;
    });
    for (const name of passes) console.log('PASS', name);
    if (errors.length) throw new Error(errors.join('\n'));
    console.log(passes.length + '/' + passes.length + ' passed');
  } finally {
    await browser.close();
  }
})().catch(e => { console.error(e); process.exitCode = 1; });
