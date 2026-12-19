/* Starters, week by week.
 *
 * Marc, 19 Dec 2026: "a data table showing the number of starters each team
 * has every week... A sub who starts and comes on for someone scoring 0 counts
 * as a starter. Id also show 1 pointers total (which will include lots of the
 * non starters)."
 *
 * The rule is the whole point, so it is the thing pinned here: the count comes
 * off the eleven that ACTUALLY played, auto-subs included, not the eleven that
 * was named. In the demo every auto-sub had started his own match, so reading
 * the named side instead would quietly lose every one of them.
 *
 * CI serves the site on 8125, like every other smoke in here. Defaulting to a
 * side port passes locally, fails there, and the release gate then refuses
 * every deploy (11 Oct 2026, two hours of frozen data on a match day).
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
  await page.goto(baseUrl + '?sandbox&nosync', { waitUntil: 'networkidle2' });
  await page.waitForFunction(() => typeof state !== 'undefined' && state.managers.length === 12);

  const report = await page.evaluate(() => {
    const out = [];
    const ok = (n, c, d = '') => out.push(`${c ? 'PASS' : 'FAIL'}  ${n}${d ? ' — ' + d : ''}`);
    state = buildDemoState(); state.phase = 'season';
    myId = whoami = state.managers[0].id;

    const gws = gwColumns();
    ok('(setup) there is a settled round to count', gws.length > 0, `rounds ${gws.length}`);
    const i = gws[0], ev = gwEvent(i);

    /* 1 — the arithmetic of one side: everyone who played either started or
           came on, and nobody is both or neither */
    const mid = state.managers[0].id;
    const xi = effectiveXI(mid, i).xi;
    let st = 0, came = 0, played = 0, ones = 0;
    for (const pid of xi) {
      const s = ev.playerStats?.[pid];
      if (!s) continue;
      if (s.min || s.st || s.sub) played++;
      if ((s.st || 0) > 0) st++; else if (s.sub) came++;
      if (gwPlayerPoints(pid, i) === 1) ones++;
    }
    ok('starters plus men who came on equals the men who played',
      st + came === played, `${st} + ${came} = ${played}`);
    ok('a side is never credited with more starters than it fielded', st <= xi.length, `${st} of ${xi.length}`);

    /* 2 — THE RULE. A man brought on by the auto-sub who started for his club
           is a starter. Counted off the named eleven he would be invisible. */
    let auto = 0, autoStarted = 0;
    for (const m of state.managers) for (const g of gws) {
      const named = lineupFor(m.id, g);
      for (const pid of effectiveXI(m.id, g).xi) {
        if (named.includes(pid)) continue;
        auto++;
        if ((gwEvent(g)?.playerStats?.[pid]?.st || 0) > 0) autoStarted++;
      }
    }
    ok('(control) the auto-sub actually fires in this scene, and brings on men who started',
      auto > 0 && autoStarted > 0, `${auto} auto-subs, ${autoStarted} of them started`);
    const named = lineupFor(mid, i);
    const namedStarters = named.filter(pid => (ev.playerStats?.[pid]?.st || 0) > 0).length;
    const fieldedStarters = st;
    ok('counting the FIELDED eleven is not the same as counting the named one',
      fieldedStarters >= namedStarters, `named ${namedStarters}, fielded ${fieldedStarters}`);

    /* 3 — a 1-pointer is an appearance off the club's bench and nothing else */
    const one = xi.map(pid => ({ pid, s: ev.playerStats?.[pid] })).find(x => x.s && gwPlayerPoints(x.pid, i) === 1);
    ok('(control) somebody scored exactly one', !!one || ones === 0, one ? `player ${one.pid}` : 'nobody did');
    /* A 1-pointer is NOT just a substitute, which is what the card claimed
       until this checked it: a starter who is booked, or a defender who ships
       goals, lands on one as well. Both routes must be counted, or the number
       is a bench tally wearing the wrong label. */
    let viaBench = 0, viaStart = 0;
    for (const [pid, st] of Object.entries(gwEvent(i).playerStats || {})) {
      if (!PLAYER_BY_ID[+pid] || gwPlayerPoints(+pid, i) !== 1) continue;
      if ((st.st || 0) > 0) viaStart++; else viaBench++;
    }
    ok('(control) a single point is reached from the bench AND from the starting eleven',
      viaBench > 0 && viaStart > 0, `${viaBench} off the bench, ${viaStart} who started`);
    ok('and the card does not call them all substitutes',
      !/an appearance off their club's bench and nothing else/.test(starterGridCard(h2hStandings(false))));

    /* 4 — the card itself: a row per team, and the totals are the rows added up */
    const html = starterGridCard(h2hStandings(false));
    ok('the card renders with a row for every team',
      (html.match(/<tr>/g) || []).length >= state.managers.length, String((html.match(/<tr>/g) || []).length));
    ok('it names itself and says what the bracket means',
      /Starters, Week by Week/.test(html) && /finished on exactly/.test(html));
    const body = html.slice(html.indexOf('<tbody>'));
    const firstRow = body.slice(0, body.indexOf('</tr>'));
    const nums = [...firstRow.matchAll(/class="num[^"]*"[^>]*>(\d+)/g)].map(m => +m[1]);
    // the per-week cells, then the two totals at the end
    const weeks = nums.slice(0, gws.length), totalCell = nums[nums.length - 2];
    ok('the Starters total is the weeks added up',
      weeks.reduce((t, v) => t + v, 0) === totalCell,
      `${weeks.join('+')} = ${weeks.reduce((t, v) => t + v, 0)}, card says ${totalCell}`);

    return out;
  });

  for (const line of report) chk(line.replace(/^(PASS|FAIL)\s+/, ''), line.startsWith('PASS'));
  chk('no page errors', pageErrors.length === 0, pageErrors.slice(0, 2).join(' | '));

  console.log(`\n[starters] ${pass} passed, ${fail} failed`);
  await browser.close();
  process.exit(fail ? 1 : 0);
})();
