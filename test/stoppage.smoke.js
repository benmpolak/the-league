/* Ninety minutes up is not the whistle (Ben Levy, 2 Dec 2026).
 *
 * 22:08 on a Wednesday. Atlético Benfield 30, CF Iain FC 33. Konsa is in
 * Levy's eleven and has not got on; Arsenal are in stoppage time, so the feed
 * has not whistled them. Vuskovic is first on Levy's bench with 5 banked. The
 * bar said 0% v 100%, "0 v 0 still to play", and "Nobody left. This now
 * requires an official-stat correction." Levy won 35-32.
 *
 * The rules being pinned here:
 *   - a starter still on the bench at ninety minutes is treated by the
 *     PROJECTION as not coming on, and the bench man who has played is counted
 *   - the certain list (pendingSubs) and the settled score do not move until
 *     the whistle: Ben's UAT ruling and Marc's "not until it is confirmed"
 *   - the requirement line is measured from where the scores will stand, and
 *     says whose bench points it is counting
 *   - the bar never reads 100-0 while a game either side has a man in is
 *     still being played
 *   - with no bench points owed, every line is what it was before
 *
 * Usage: python3 -m http.server 8125 (repo root) then node test/stoppage.smoke.js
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
  const page = await browser.newPage();
  const pageErrors = [];
  page.on('pageerror', e => pageErrors.push(e.message));
  page.on('dialog', d => d.accept());
  await page.goto(baseUrl + '?nosync', { waitUntil: 'networkidle2' });
  await page.waitForFunction(() => typeof state !== 'undefined' && state.managers.length === 12);

  const log = await page.evaluate(() => {
    const log = [];
    const t = (name, ok, detail = '') => log.push(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`);

    const GW = 0;
    const played = () => ({ min: 90, st: 1, sub: 0, g: 0, a: 0, cs: 0, gc: 0, og: 0, ps: 0, pm: 0, yc: 0, rc: 0, sv: 0 });
    const fxOf = club => state.fixtures.filter(f => f.home === club || f.away === club);

    // Wednesday night, 22:08: every game whistled but one, which is in
    // stoppage time. `late` is the club still playing.
    function scene({ whistled = false } = {}) {
      state = buildDemoState();
      const g = GAMEWEEKS[GW];
      g.finished = false;
      g.from = new Date(Date.now() - 36e5).toISOString();
      g.to = new Date(Date.now() + 6 * 864e5).toISOString();
      const ev = state.matchStats['gw' + g.n];
      ev.final = false;
      ev.playerStats = {};
      state.adjustments = {};
      state.fixtures = [];
      for (let k = 0; k + 1 < TEAMS.length; k += 2) {
        state.fixtures.push({ gw: g.n, home: TEAMS[k].name, away: TEAMS[k + 1].name, started: true, minutes: 90, finished: true });
      }
      // everybody fit, or today's team news picks the scene. 7 Dec 2026:
      // Chalobah, just sold, was cast as the ghost, so the forecast rightly
      // had him replaced at sixty minutes and the last check went red.
      for (const p of Object.values(PLAYER_BY_ID)) { p.status = 'a'; p.chance = null; }
      const mid = state.managers[0].id;
      const opp = pairingsFor(GW).find(p => p.includes(mid)).find(x => x !== mid);
      const squad = squadAt(mid, GW);
      const xi = autoXI(squad);
      state.lineups[mid] = { [GW]: xi };
      const bench = squad.filter(p => !xi.includes(p.id));
      // the ghost: a starter with a same-position man on the bench from a
      // different club, so shape is never why a sub does or does not happen
      let dead = null, sub = null;
      for (const p of xi.map(id => PLAYER_BY_ID[id])) {
        const m = bench.find(b => b.pos === p.pos && b.team !== p.team && !fxOf(p.team).some(f => f.home === b.team || f.away === b.team));
        if (m) { dead = p; sub = m; break; }
      }
      state.benchOrders[mid] = { [GW]: [sub.id, ...bench.filter(b => b.id !== sub.id).map(b => b.id)] };
      for (const id of xi) if (id !== dead.id) ev.playerStats[id] = played();
      ev.playerStats[sub.id] = { ...played(), g: 1 };
      const oxi = autoXI(squadAt(opp, GW));
      state.lineups[opp] = { [GW]: oxi };
      for (const id of oxi) ev.playerStats[id] = played();
      // the ghost's club: ninety-four on the clock, no whistle from the feed
      if (!whistled) fxOf(dead.team).forEach(f => { f.finished = false; f.fp = false; f.minutes = 94; });
      return { mid, opp, dead, sub, ev, xi };
    }

    /* ----- the night itself ----- */
    const S = scene();
    const mine = gwManagerPoints(S.mid, GW), theirs = gwManagerPoints(S.opp, GW);
    const subPts = gwPlayerPoints(S.sub.id, GW);
    t('the scene is Levy\'s: behind on the settled score, ahead once the bench man is counted',
      mine < theirs && mine + subPts > theirs, `${mine} v ${theirs}, ${S.sub.name} on ${subPts}`);
    t('the certain list holds its fire: the ghost\'s club has not been whistled',
      pendingSubs(S.mid, GW).length === 0, JSON.stringify(pendingSubs(S.mid, GW)));
    t('the settled score has not moved', mine === lineupFor(S.mid, GW).reduce((n, id) => n + gwPlayerPoints(id, GW), 0), String(mine));
    t('the projection fields the bench man for the ghost',
      liveXI(S.mid, GW).xi.includes(S.sub.id) && !liveXI(S.mid, GW).xi.includes(S.dead.id));
    t('the projected score is the settled one plus his points',
      Math.round(teamOutlook(S.mid, GW).exp) === mine + subPts, `${Math.round(teamOutlook(S.mid, GW).exp)} vs ${mine + subPts}`);

    const needs = matchNeeds(S.mid, S.opp, GW, S.mid);
    const all = needs.lines.join(' ');
    t('no "official-stat correction" for a man who is about to win', !/official-stat correction/.test(all), all);
    t('it says he leads, by the true number', all.includes(`lead by ${mine + subPts - theirs}`), all);
    t('it names the bench points it is counting and what would undo them',
      /Counted off the bench/.test(all) && all.includes(S.sub.name) && all.includes(S.dead.name) && /unless he gets on/.test(all), all);
    t('the settled numbers on the sheet are still the settled numbers',
      needs.left.current === mine && needs.right.current === theirs && needs.left.pending === 0);
    const told = matchNeeds(S.mid, S.opp, GW, S.opp).lines.join(' ');
    t('the other dugout is told the same story from its side', !/lead by/.test(told) && /Counted off the bench/.test(told), told);

    const o = matchOdds(S.mid, S.opp, GW);
    t('the bar backs him heavily', o.win > 0.9, JSON.stringify(o));
    t('and stops short of certain while the game is still being played', o.win < 1 && o.loss > 0, JSON.stringify(o));
    t('the odds still total one', Math.abs(o.win + o.draw + o.loss - 1) < 1e-9, JSON.stringify(o));
    t('a ten-point lead in stoppage time does not start talking about a draw', !/point apiece/.test(all), all);

    /* ----- the whistle goes ----- */
    // every game in the round is now finished, so settlement makes the swap
    // itself and there is nothing left for the projection to count
    const W = scene({ whistled: true });
    const done = effectiveXI(W.mid, GW).subs;
    t('at the whistle the same sub is made for real', done.length === 1 && done[0].out === W.dead.id && done[0].in === W.sub.id, JSON.stringify(done));
    t('the settled score now carries his points, once', gwManagerPoints(W.mid, GW) === mine + subPts, `${gwManagerPoints(W.mid, GW)} vs ${mine + subPts}`);
    const ow = matchOdds(W.mid, W.opp, GW);
    t('and with every game finished the result is arithmetic again', ow.win === 1 && ow.loss === 0, JSON.stringify(ow));
    const wn = matchNeeds(W.mid, W.opp, GW, W.mid);
    t('nothing is owed and nothing is counted twice',
      wn.left.owed === 0 && wn.left.pending === 0 && !/Counted off the bench|Auto-subs still/.test(wn.lines.join(' ')), JSON.stringify(wn.lines));

    /* ----- nothing owed: every line is what it was ----- */
    const N = scene({ whistled: true });
    delete N.ev.playerStats[N.sub.id];           // nobody on the bench has played
    N.ev.playerStats[state.lineups[N.opp][GW][0]] = { ...played(), g: 1 }; // and the other lot are ahead
    const nl = matchNeeds(N.mid, N.opp, GW, N.mid);
    t('behind, nobody left and nothing owed is still an official-stat correction',
      /official-stat correction/.test(nl.lines[0]) && nl.left.owed === 0 && nl.right.owed === 0, JSON.stringify(nl.lines));
    const on = matchOdds(N.mid, N.opp, GW);
    t('and that one really is over', on.loss === 1 && on.win === 0, JSON.stringify(on));

    // a starter whose club is at the hour mark is nobody's ghost yet
    const H = scene();
    fxOf(H.dead.team).forEach(f => { f.minutes = 60; });
    t('at sixty minutes he is still expected on: no sub is forecast for him',
      !liveXI(H.mid, GW).forecast.some(s => s.out === H.dead.id) && liveXI(H.mid, GW).xi.includes(H.dead.id));

    return log;
  });

  for (const line of log) { console.log(line); if (line.startsWith('PASS')) pass++; else fail++; }
  chk('no page errors', pageErrors.length === 0, pageErrors.join(' | '));

  await browser.close();
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
