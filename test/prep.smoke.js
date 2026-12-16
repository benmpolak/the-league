/* Pre-draft scouting floor (Marc's ask, 2 Aug): build and order your autopick
 * list BEFORE draft night, from the setup-phase Draft Console — DF parity
 * ("If your clock expires, Draft Fantasy selects the first valid player in
 * your auto-pick list", usable as a shortlist).
 *
 * Honesty rules:
 * - every negative assertion (no Draft buttons pre-draft) sits next to a
 *   positive one on the same surface (stars/pool rows ARE there);
 * - the carry-through check ends with a REAL local autoPick() taking the
 *   queue head, not just markup survival;
 * - reload persistence is checked against a fresh page load, not the same DOM.
 *
 * Usage: python3 -m http.server 8125 &   node test/prep.smoke.js */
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
  const errors = [];
  const ctx = await browser.createBrowserContext();
  const page = await ctx.newPage();
  await page.setViewport({ width: 1280, height: 800 });
  page.on('pageerror', e => errors.push(e.message));
  page.on('dialog', d => d.accept());
  await page.goto(baseUrl + '?nosync&prep-test=1', { waitUntil: 'networkidle2' });
  await page.waitForFunction(() => typeof state !== 'undefined' && state.managers.length);

  // ---- P1: setup phase exposes the Draft Console tab + waiting-room signpost
  const p1 = await page.evaluate(() => {
    window.__autoConfirm = true;
    state = freshState();
    state.view = 'home';
    whoami = state.managers[0].id;
    localStorage.setItem(WHO_KEY, whoami);
    state.autolists[whoami] = [];
    render();
    const tabs = [...document.querySelectorAll('#nav button[data-view]')].map(b => b.dataset.view);
    return { phase: state.phase, tabs, prepGo: !!document.getElementById('prepGo') };
  });
  chk('P1 setup nav carries the Draft Console + waiting room signposts it',
    // five tabs since the directory joined pre-season (Ben, 13 Aug)
    p1.phase === 'setup' && p1.tabs.includes('draft') && p1.tabs.includes('directory')
    && p1.tabs.length === 5 && p1.prepGo,
    JSON.stringify(p1));

  // ---- P2: signpost opens the scouting floor — one clean queue control per row
  await page.click('#prepGo');
  const p2 = await page.evaluate(() => ({
    view: state.view,
    pool: !!document.getElementById('poolCard'),
    rows: document.querySelectorAll('.pool-table tbody tr').length,
    stars: document.querySelectorAll('[data-auto]').length,
    bulkControls: document.querySelectorAll('[data-bulk-pid], [data-bulk-add], [data-bulk-all]').length,
    drags: document.querySelectorAll('tr[data-drag]').length,
    duplicateNames: document.querySelectorAll('.pool-table .pclub').length,
    sort: poolFilter.sort,
    rateDescending: [...document.querySelectorAll('.pool-table tbody tr')].slice(0, 8)
      .map(tr => rating(PLAYER_BY_ID[+tr.dataset.drag]))
      .every((n, i, a) => i === 0 || a[i - 1] >= n),
    draftBtns: document.querySelectorAll('[data-pick]').length,
    clock: !!document.querySelector('.on-clock'),
    introOpen: document.querySelector('.draft-intro')?.open,
    tools: document.querySelectorAll('.scout-tools').length,
    duplicateToolbars: document.querySelectorAll('.pool-toolbar, .col-toggle').length,
    columnsInsideTools: !!document.querySelector('.scout-tools [data-coltoggle="rate"]'),
    hash: location.hash,
  }));
  chk('P2 scouting floor: one name, star control, no bulk checkboxes, Rate order',
    p2.view === 'draft' && p2.pool && p2.rows > 3 && p2.stars > 3 && p2.drags > 3 &&
    p2.bulkControls === 0 && p2.duplicateNames === 0 && p2.sort === 'rate' && p2.rateDescending &&
    p2.draftBtns === 0 && !p2.clock && p2.introOpen && p2.tools === 1 &&
    p2.duplicateToolbars === 0 && p2.columnsInsideTools && p2.hash === '#draft',
    JSON.stringify(p2));

  // ---- P2b: only duplicate short names gain an initial; full names still search
  const p2b = await page.evaluate(() => {
    const dup = PLAYERS.find(p => PLAYERS.some(x => x.id !== p.id && normName(x.name) === normName(p.name)));
    const unique = PLAYERS.find(p => !PLAYERS.some(x => x.id !== p.id && normName(x.name) === normName(p.name)));
    const labels = PLAYERS.map(playerDisplayName);
    poolFilter.q = dup.full;
    refreshPool();
    const result = document.querySelector('.pool-table .pn-txt')?.textContent;
    const resultCount = document.querySelectorAll('.pool-table tbody tr').length;
    poolFilter.q = '';
    refreshPool();
    return {
      duplicate: { short: dup.name, shown: playerDisplayName(dup), result, resultCount },
      unique: { short: unique.name, shown: playerDisplayName(unique) },
      labelsUnique: new Set(labels).size === labels.length,
    };
  });
  chk('P2b duplicate names gain one initial; unique names stay short and full-name search works',
    p2b.duplicate.shown !== p2b.duplicate.short && p2b.duplicate.result === p2b.duplicate.shown
      && p2b.duplicate.resultCount === 1 && p2b.unique.shown === p2b.unique.short && p2b.labelsUnique,
    JSON.stringify(p2b));

  // ---- P2c: the written name opens the same stats card as the headshot
  const p2c = await page.evaluate(() => {
    const name = document.querySelector('.pool-table .player-name-btn');
    if (!name) return { name: false };
    const pid = +name.dataset.pcard;
    name.click();
    const card = document.getElementById('pcardOverlay');
    const heading = card?.querySelector('h2')?.textContent || '';
    card?.remove();
    return { name: true, button: name.tagName === 'BUTTON', pid, opened: !!card, heading };
  });
  chk('P2c clicking a player name opens his stats card',
    p2c.name && p2c.button && p2c.pid > 0 && p2c.opened && p2c.heading.length > 0,
    JSON.stringify(p2c));

  // ---- P2d: Pts stays official FPL output; Rate is the board's own blend
  const p2d = await page.evaluate(() => {
    const candidates = PLAYERS.filter(p => {
      const official = FPL_WIPED ? lastSeasonOf(p)?.pts : p.pts;
      return Number.isFinite(official) && official !== rating(p);
    });
    const p = candidates[0];
    if (!p) return { player: false };
    const official = FPL_WIPED ? lastSeasonOf(p).pts : p.pts;
    const m = metricsFor(p);
    return { player: p.name, pts: m.pts, official, rate: rating(p) };
  });
  chk('P2d Pts and Rate are separate numbers in the pre-season pool',
    !!p2d.player && p2d.pts === p2d.official && p2d.rate !== p2d.pts,
    JSON.stringify(p2d));

  // ---- P3: star two players -> ranked queue in added order
  const p3 = await page.evaluate(() => {
    const stars = [...document.querySelectorAll('[data-auto]')];
    const ids = stars.slice(0, 2).map(b => +b.dataset.auto);
    stars[0].click();
    const second = document.querySelector(`[data-auto="${ids[1]}"]`); // re-render replaced nodes
    second.click();
    return { ids, list: toArr(state.autolists[whoami]), rows: document.querySelectorAll('.qrow').length };
  });
  chk('P3 starring builds the ranked list in added order',
    p3.list.length === 2 && p3.list[0] === p3.ids[0] && p3.list[1] === p3.ids[1] && p3.rows >= 2,
    JSON.stringify(p3));

  // ---- P4: reorder with the arrows; ends disabled
  const p4 = await page.evaluate(() => {
    const before = [...toArr(state.autolists[whoami])];
    const firstUp = document.querySelector('[data-autoup="0"]');
    const lastDown = document.querySelector(`[data-autodown="${before.length - 1}"]`);
    document.querySelector('[data-autodown="0"]').click();
    const after = [...toArr(state.autolists[whoami])];
    document.querySelector('[data-autoup="1"]').click();
    return {
      endsDisabled: firstUp?.disabled && lastDown?.disabled,
      swapped: after[0] === before[1] && after[1] === before[0],
      restored: JSON.stringify(toArr(state.autolists[whoami])) === JSON.stringify(before),
    };
  });
  chk('P4 arrows reorder both ways, end buttons disabled',
    p4.endsDisabled && p4.swapped && p4.restored, JSON.stringify(p4));

  // ---- P4c: the filter is a LENS — ranks stay absolute, and typing one moves
  // a player there (Marc, 13 Aug: "I want Joao Pedro 4th and it pushes
  // everyone else down"), including while filtered to one position
  const p4e = await page.evaluate(() => {
    const byPos = pos => PLAYERS.filter(p => p.pos === pos).sort((a, b) => rating(b) - rating(a));
    const fw = byPos('FW'), mf = byPos('MF'), df = byPos('DF');
    // strikers deliberately scattered among other positions
    setAutolist(whoami, [fw[0], mf[0], df[0], mf[1], fw[1], df[1], fw[2]].map(p => p.id));
    const names = () => toArr(state.autolists[whoami]).map(id => PLAYER_BY_ID[id].name);
    const before = names();

    autoFilter = { pos: ['FW'], club: '' };
    render();
    // the queue renders twice — side card and phone drawer — so read one copy
    const card = document.querySelector('.queue-card') || document;
    const shownRanks = [...card.querySelectorAll('[data-autorank]')].map(i => +i.value);
    const shownAreStrikers = [...card.querySelectorAll('.qrow .pos-badge')].every(b => b.textContent === 'FW');

    // the last striker sits at #7; type 2 and he should become second overall
    const lastFw = visibleAutoIdx()[2];
    const moved = PLAYER_BY_ID[toArr(state.autolists[whoami])[lastFw]].name;
    moveAuto(lastFw, 1);
    const afterType = names();

    // up while filtered steps over the hidden midfielder to the striker above
    autoFilter = { pos: ['FW'], club: '' };
    const vis = visibleAutoIdx();
    const bottom = vis[vis.length - 1];
    const bottomName = PLAYER_BY_ID[toArr(state.autolists[whoami])[bottom]].name;
    const above = PLAYER_BY_ID[toArr(state.autolists[whoami])[vis[vis.length - 2]]].name;
    moveAuto(bottom, vis[vis.length - 2]);
    const afterUp = names();

    // two positions at once — forwards AND midfielders (Marc, 13 Aug)
    autoFilter = { pos: ['FW', 'MF'], club: '' };
    render();
    const bothPos = [...(document.querySelector('.queue-card') || document).querySelectorAll('.qrow .pos-badge')]
      .map(b => b.textContent);
    const twoPositions = bothPos.length === 5 && bothPos.every(t => t === 'FW' || t === 'MF')
      && bothPos.includes('FW') && bothPos.includes('MF');

    autoFilter = { pos: [], club: '' };
    render();
    return {
      shownRanks, shownAreStrikers, twoPositions, bothPos,
      ranksMatchTruth: JSON.stringify(shownRanks) === JSON.stringify([1, 5, 7]),
      movedTo: afterType.indexOf(moved) + 1,
      everyoneElseShifted: afterType.length === before.length && new Set(afterType).size === before.length,
      upSteppedOverHidden: afterUp.indexOf(bottomName) + 1 < afterUp.indexOf(above) + 1,
      rowsBackWhenCleared: (document.querySelector('.queue-card') || document).querySelectorAll('.qrow').length === before.length,
    };
  });
  chk('P4e queue filters by one or several positions, keeps true ranks, and a typed rank moves a player',
    p4e.shownAreStrikers && p4e.ranksMatchTruth && p4e.movedTo === 2
    && p4e.everyoneElseShifted && p4e.upSteppedOverHidden && p4e.rowsBackWhenCleared && p4e.twoPositions,
    JSON.stringify(p4e));

  // ---- P4f: a club filter whose club leaves the list self-heals — it used to
  // linger invisibly (selector said "All clubs", lens stayed shut) until Clear
  // was pressed (sol launch-verify P3, 13 Aug)
  const p4f = await page.evaluate(() => {
    const byClub = {};
    for (const p of PLAYERS) (byClub[p.team] = byClub[p.team] || []).push(p);
    const [clubA, clubB] = Object.keys(byClub).filter(c => byClub[c].length >= 2);
    setAutolist(whoami, [byClub[clubA][0].id, byClub[clubB][0].id]);
    autoFilter = { pos: [], club: clubA };
    render();
    const rowsWhileFiltered = (document.querySelector('.queue-card') || document).querySelectorAll('.qrow').length;
    // the filtered club's last man leaves the list
    setAutolist(whoami, [byClub[clubB][0].id, byClub[clubB][1].id]);
    render();
    const card = document.querySelector('.queue-card') || document;
    return {
      rowsWhileFiltered,
      filterHealed: autoFilter.club === '',
      rowsBack: card.querySelectorAll('.qrow').length === 2,
    };
  });
  chk('P4f club filter self-heals when its club leaves the list',
    p4f.rowsWhileFiltered === 1 && p4f.filterHealed && p4f.rowsBack, JSON.stringify(p4f));

  // ---- P4b: drag a pool player into the queue card (synthetic HTML5 DnD)
  const p4b = await page.evaluate(() => {
    const before = [...toArr(state.autolists[whoami])];
    const tr = [...document.querySelectorAll('tr[data-drag]')].find(t => !before.includes(+t.dataset.drag));
    const pid = +tr.dataset.drag;
    const started = typeof tr.ondragstart === 'function';
    const dt = new DataTransfer();
    dt.setData('text/plain', `pool:${pid}`);
    document.querySelector('.queue-card').dispatchEvent(new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true }));
    const after = toArr(state.autolists[whoami]);
    return { started, pid, appended: after[after.length - 1] === pid && after.length === before.length + 1 };
  });
  chk('P4b dragging a pool player into the list appends him',
    p4b.started && p4b.appended, JSON.stringify(p4b));

  // ---- P4c: drag a queue row onto the top row's upper half -> moves to #1
  const p4c = await page.evaluate(() => {
    const before = [...toArr(state.autolists[whoami])];
    const rows = document.querySelectorAll('.queue-card [data-qdrag]');
    const target = rows[0], r = target.getBoundingClientRect();
    const dt = new DataTransfer();
    dt.setData('text/plain', `queue:${before.length - 1}`);
    target.dispatchEvent(new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true, clientY: r.top + 1 }));
    const after = toArr(state.autolists[whoami]);
    return { moved: after[0] === before[before.length - 1], intact: after.length === before.length };
  });
  chk('P4c dragging the last queue row onto the top slot reorders to #1',
    p4c.moved && p4c.intact, JSON.stringify(p4c));

  // ---- P4d: the star is a toggle — second tap removes, filled state shown
  const p4d = await page.evaluate(() => {
    const head = toArr(state.autolists[whoami])[0];
    const btn = document.querySelector(`[data-auto="${head}"]`);
    const filled = btn && btn.classList.contains('star-on');
    btn.click();
    const after = toArr(state.autolists[whoami]);
    const btn2 = document.querySelector(`[data-auto="${head}"]`);
    const cleared = btn2 && !btn2.classList.contains('star-on');
    btn2.click(); // put him back for the later checks
    return { filled, removed: !after.includes(head), cleared };
  });
  chk('P4d star toggles: filled when listed, second tap removes',
    p4d.filled && p4d.removed && p4d.cleared, JSON.stringify(p4d));

  // ---- P5: the redundant checkbox/bulk route stays gone after rerenders
  const p5 = await page.evaluate(() => {
    refreshPool();
    return {
      bulkControls: document.querySelectorAll('[data-bulk-pid], [data-bulk-add], [data-bulk-all]').length,
      stars: document.querySelectorAll('[data-auto]').length,
      draggable: document.querySelectorAll('tr[data-drag]').length,
    };
  });
  chk('P5 queue UI keeps the star and desktop drag, without bulk controls',
    p5.bulkControls === 0 && p5.stars > 10 && p5.draggable > 10, JSON.stringify(p5));

  // ---- P6: compare works on the scouting floor
  const p6 = await page.evaluate(() => {
    const btns = [...document.querySelectorAll('[data-compare]')].slice(0, 2);
    btns.forEach(b => b.click());
    return { fab: !!document.getElementById('scoutCompareFab'), n: scoutCompare.length };
  });
  chk('P6 player comparison available pre-draft', p6.fab && p6.n === 2, JSON.stringify(p6));
  await page.evaluate(() => { scoutCompare = []; paintScoutCompare(); });

  // ---- P7: the list survives a reload (fresh page, saved local state)
  const savedList = await page.evaluate(() => { save(); return toArr(state.autolists[whoami]); });
  await page.reload({ waitUntil: 'networkidle2' });
  await page.waitForFunction(() => typeof state !== 'undefined' && state.managers.length);
  const p7 = await page.evaluate(() => ({
    phase: state.phase, view: state.view,
    list: toArr(state.autolists[whoami]),
    rows: document.querySelectorAll('.qrow').length,
    introCollapsed: document.querySelector('.draft-intro')?.open === false,
  }));
  chk('P7 list + scouting floor survive a reload',
    p7.phase === 'setup' && p7.view === 'draft' && p7.list.length >= 3 && p7.rows >= p7.list.length && p7.introCollapsed &&
    JSON.stringify(p7.list) === JSON.stringify(savedList),
    `rows=${p7.rows} list=${p7.list.length}/${savedList.length}`);

  // ---- P8: draft night — the prep list drives the real autopick
  const p8 = await page.evaluate(() => {
    window.__autoConfirm = true;
    const head = toArr(state.autolists[whoami])[0];
    state.phase = 'draft';
    state.view = 'draft';
    state.settings.pickTimer = 0;
    state.draft.order = state.managers.map(m => m.id); // whoami picks first
    render();
    const queueIntact = document.querySelectorAll('.qrow').length >= toArr(state.autolists[whoami]).length;
    const draftBtns = document.querySelectorAll('[data-pick]').length;
    autoPick();
    return { head, queueIntact, draftBtns, picked: state.draft.picks[0]?.playerId };
  });
  chk('P8 on the night: queue intact, Draft buttons back, autopick takes the prep head',
    p8.queueIntact && p8.draftBtns > 3 && p8.picked === p8.head, JSON.stringify(p8));

  // ---- P8b: heckle desk — sheet opens, random barb flashes, cooldown holds,
  // custom text goes through verbatim (mock-draft round: sheet replaced the
  // one-shot button)
  const p8b = await page.evaluate(async () => {
    const btn = document.getElementById('heckleBtn');
    if (!btn) return { btn: false };
    btn.click();
    const sheet = !!document.getElementById('heckleSheet');
    document.getElementById('hkRandom')?.click();
    await new Promise(r => setTimeout(r, 100));
    const flash = !!document.querySelector('.heckle-flash');
    const stamp = state.heckles?.[whoami]?.t;
    btn.click(); // sheet again, inside the cooldown — send must not restamp
    document.getElementById('hkRandom')?.click();
    const stamp2 = state.heckles?.[whoami]?.t;
    const closed = !document.getElementById('heckleSheet');
    return { btn: true, sheet, flash, stamped: !!stamp, cooled: stamp === stamp2, closed };
  });
  chk('P8b heckle desk: sheet opens, barb flashes, cooldown holds', p8b.btn && p8b.sheet && p8b.flash && p8b.stamped && p8b.cooled && p8b.closed, JSON.stringify(p8b));
  // custom words render escaped through the flash
  const p8hx = await page.evaluate(async () => {
    state.heckles = {}; window._hecklesSeen = {};
    document.querySelectorAll('.heckle-flash').forEach(el => el.remove()); // p8b's flash may still be up
    // and drain the RAIL, not just the DOM: p8b's barb can still be QUEUED
    // behind P8's pick billboard (both wear .heckle-flash, so p8b's own read
    // matched the billboard while the barb waited). Left queued, it goes up
    // ahead of the custom line and this check reads a stale random barb —
    // exactly what happened when the timings drifted on 30 Aug. The rail's
    // own stale-element guard blesses direct cleanup like this.
    _draftShoutQueue.length = 0; clearTimeout(_draftShoutTimer); _draftShoutTimer = null;
    _draftShoutEl = null; _draftShoutCurrent = null;
    document.getElementById('heckleBtn')?.click();
    const inp = document.getElementById('hkText');
    if (!inp) return { inp: false };
    inp.value = 'GET ON WITH IT <b>x</b>';
    document.getElementById('hkSend')?.click();
    await new Promise(r => setTimeout(r, 100));
    const fl = document.querySelector('.heckle-flash');
    return { inp: true, fired: !!fl, text: fl?.textContent || '', safe: !fl?.querySelector('b') };
  });
  chk('P8hx custom heckle: text lands, HTML stays escaped', p8hx.inp && p8hx.fired && p8hx.text.includes('GET ON WITH IT') && p8hx.safe, JSON.stringify(p8hx));

  // ---- P8e: the Ben Levy DM klaxon fires on a listed sitter
  const p8e = await page.evaluate(async () => {
    const dm = PLAYERS.find(p => p.pos === 'MF' && /rice|caicedo|rodri|mac allister|tielemans|enzo fern/i.test((p.full || '') + p.name));
    if (!dm) return { dm: false };
    state.draft.picks.push({ n: state.draft.picks.length + 1, managerId: 3, playerId: dm.id });
    render();
    await new Promise(r => setTimeout(r, 80));
    const queued = _draftShoutQueue.some(x => x.kind === 'klaxon');
    // The pick billboard owns the room first. Clear it, then the interrupted
    // heckle, to prove the commissioned klaxon is retained and fires next.
    document.querySelector('.pick-flash')?.remove(); clearTimeout(_pickFlashTimer); _pickFlashTimer = null; pumpDraftShouts();
    _draftShoutEl?.remove(); pumpDraftShouts();
    const flash = document.querySelector('.klaxon-flash');
    return { dm: dm.name, queued, fired: !!flash, label: flash?.textContent?.includes('KLAXON') };
  });
  chk('P8e Ben Levy DM klaxon queues behind a heckle, then fires on a listed sitter', !!p8e.dm && p8e.queued && p8e.fired && p8e.label, JSON.stringify(p8e));

  // ---- P8f: projected points columns are fixture-count aware and optional
  const p8f = await page.evaluate(() => {
    // fixtures pinned to the projection's OWN window, not to GW1 — the hard-
    // coded gw:1 rows went stale the afternoon the feed settled GW1 and
    // projPts (correctly) started counting from GW2 (CI, 25 Aug)
    const curI = currentGwIndex();
    const fromN = GAMEWEEKS[curI].n + (gwIsOver(curI) ? 1 : 0);
    state.fixtures = [
      { gw: fromN, home: 'Liverpool', away: 'Everton', date: '2026-08-21', finished: false },
      { gw: fromN + 1, home: 'Arsenal', away: 'Liverpool', date: '2026-08-28', finished: false },
      { gw: fromN + 2, home: 'Liverpool', away: 'Chelsea', date: '2026-09-04', finished: false },
    ];
    const p = PLAYERS.find(x => x.team === 'Liverpool' && x.pos === 'MF');
    const m = metricsFor(p);
    const one = projPts(p, 1), three = projPts(p, 3);
    const cols = ALL_STAT_COLS(false).map(c => c.k);
    return { one, ratio: one > 0 && Math.abs(three - 3 * one) < 0.001, inMenu: cols.includes('xp1') && cols.includes('xp3') && cols.includes('xp6'), inMetrics: typeof m.xp6 === 'number' };
  });
  chk('P8f projected points: fixture-count aware, in the column menu', p8f.one > 0 && p8f.ratio && p8f.inMenu && p8f.inMetrics, JSON.stringify(p8f));

  // ---- P8c: fixture-difficulty tints read the new 1–5 strength scale
  // Hull moved from 2 to 3 in December. A change in form should change the
  // colour, not break the build. Exercise both sides of each threshold.
  const p8c = await page.evaluate(() => {
    const club = '__fixture_colour_probe__';
    try {
      return [0, 1, 2, 3, 4, 5, 1100, 1180, 1240].map(str => {
        TEAM_BY_NAME[club] = { str };
        return fdrCls(club);
      });
    } finally { delete TEAM_BY_NAME[club]; }
  });
  chk('P8c FDR tints follow the 26/27 strength scale and legacy cut-offs',
    JSON.stringify(p8c) === JSON.stringify(['', 'fdr-easy', 'fdr-easy', '', 'fdr-hard', 'fdr-hard', 'fdr-easy', '', 'fdr-hard']), JSON.stringify(p8c));

  // ---- P8d: the projected playoff bracket lives under the League Table
  // (Marc, 9 Aug: it is seeded straight off the table, so it belongs beside it
  // — and the Data Room is being freed up for research rather than narrative.
  // It sits BELOW the table: Lee asked twice that the table come first.)
  const p8d = await page.evaluate(() => {
    state = buildDemoState();
    state.view = 'table';
    whoami = state.managers[0].id;
    render();
    const card = [...document.querySelectorAll('.card h2')].find(h => h.textContent.includes('Playoff Bracket'));
    const ties = document.querySelectorAll('.br-tie').length;
    const seeds = [...document.querySelectorAll('.br-col:first-child .br-seed')].map(e => e.textContent);
    return {
      card: !!card, projected: card ? /projected/i.test(card.textContent) : false,
      ties, hcaps: document.querySelectorAll('.br-hcap').length,
      topSeed: seeds[0], tbd: document.querySelectorAll('.br-tbd').length,
    };
  });
  chk('P8d projected bracket: 7 ties, seeds from the table, handicaps shown',
    p8d.card && p8d.projected && p8d.ties === 7 && p8d.topSeed === '1' && p8d.hcaps >= 1 && p8d.tbd === 6,
    JSON.stringify(p8d));

  // ---- P8g: the Matchday Programme prints an article on the demo dashboard
  const p8g = await page.evaluate(() => {
    // Make the dashboard news stack non-vacuous, and pin aggregation of a
    // two-player trade into one readable item per club.
    vidiFeed = [{ ts: Date.now(), gw: 1, txt: 'TEST WIRE — goal' }];
    const [m1, m2] = state.managers;
    const a = squadAt(m1.id, 0).slice(0, 2), b = squadAt(m2.id, 0).slice(0, 2);
    state.transfers = [
      ...a.map((p, i) => ({ managerId: m1.id, outId: p.id, inId: b[i].id, gw: 0, t: 1000, trade: 'dash-trade' })),
      ...b.map((p, i) => ({ managerId: m2.id, outId: p.id, inId: a[i].id, gw: 0, t: 1000, trade: 'dash-trade' })),
      { managerId: m1.id, outId: a[0].id, inId: b[0].id, gw: 0, t: 2000, waiver: true },
    ];
    state.waiverMeta = { ...state.waiverMeta, lastRun: new Date(2000).toISOString() };
    state.view = 'dash';
    render();
    const card = document.querySelector('.prog-card');
    const attention = document.querySelector('.dash-attention');
    const business = document.querySelector('.business-card');
    const follows = (a, b) => !!(a && b && (a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING));
    // the dash shows a front page; the full edition lives in the reading room
    card?.querySelector('#progRead')?.click();
    const room = document.querySelector('.gazette-room');
    const art = room?.querySelector('.prog-art');
    const out = {
      // the paper is a Cunthanger Media title now (4 Sep): the card carries the
      // group's wordmark and the Gazette tile's label, not the old nameplate
      card: !!card, mast: !!card?.querySelector('.ch-tile-label-paper') && /Gazette/i.test(card.querySelector('.ch-tile-label-paper').textContent),
      teaser: !!card?.querySelector('.prog-head-lead'), room: !!room,
      words: art ? art.textContent.trim().split(/\s+/).length : 0,
      edition: room?.querySelector('.prog-date')?.textContent || '',
      // Ben, 28 Sept: specials are valid editions too; check the actual title.
      expectedEdition: progTodays()?.edition || '',
      noPriceGag: !/your dignity|price:/i.test(room?.querySelector('.prog-date')?.textContent || ''),
      frontDesign: !!card?.querySelector('.ch-wordmark') && /CUNTHANGER MEDIA/.test(card.querySelector('.ch-wordmark').textContent)
        && !!card?.querySelector('.prog-front-by') && !!card?.querySelector('.prog-read'),
      order: follows(attention, business) && business?.parentElement?.classList.contains('dash-side-stack'),
      compact: business?.classList.contains('business-compact'),
      businessRows: business?.querySelectorAll('.business-row').length || 0,
      groupedTradeRows: [...(business?.querySelectorAll('.business-row') || [])].filter(r => /trade/i.test(r.textContent)).length,
      duplicateAttentionMoves: /Latest moves/i.test([...document.querySelectorAll('.card h2')].find(h => /Needs your attention/i.test(h.textContent))?.closest('.card')?.textContent || ''),
      explicitFlow: [...(business?.querySelectorAll('.business-row') || [])].every(r => /\bIN\b/.test(r.textContent) && /\bOUT\b/.test(r.textContent)),
      caps: /LATEST BUSINESS/.test(business?.textContent || '') && /COMPLETED DEALS ONLY/.test(business?.textContent || ''),
      waiverPublished: /WAIVER RESULTS\s+1 CLAIM LANDED/.test(business?.textContent || ''),
    };
    room?.closest('.overlay')?.remove();
    return out;
  });
  chk('P8g Gazette front page teases; the reading room prints the real article',
    p8g.card && p8g.mast && p8g.teaser && p8g.room && p8g.words > 40 && p8g.expectedEdition && p8g.edition.startsWith(p8g.expectedEdition)
      && p8g.noPriceGag && p8g.frontDesign, JSON.stringify(p8g));
  chk('P8g Latest Business fills the dashboard attention-column gap',
    p8g.order === true && p8g.compact === true, JSON.stringify(p8g));
  chk('P8g Latest Business groups a 2-for-2 trade into one item per club',
    p8g.businessRows === 3 && p8g.groupedTradeRows === 2, JSON.stringify(p8g));
  chk('P8g business wire removes the duplicate attention list and makes IN/OUT unmistakable',
    !p8g.duplicateAttentionMoves && p8g.explicitFlow && p8g.caps && p8g.waiverPublished, JSON.stringify(p8g));
  await page.setViewport({ width: 320, height: 780 });
  const p8gPhone = await page.evaluate(() => {
    render();
    const card = document.querySelector('.business-card');
    return {
      card: !!card, rows: card?.querySelectorAll('.business-row').length || 0,
      stacked: card?.parentElement?.classList.contains('dash-side-stack') || false,
      afterAttention: !!(document.querySelector('.dash-attention')?.compareDocumentPosition(card) & Node.DOCUMENT_POSITION_FOLLOWING),
      docW: document.documentElement.scrollWidth,
    };
  });
  chk('P8g dashboard news stack and business wire fit at 320px',
    p8gPhone.card && p8gPhone.rows === 3 && p8gPhone.stacked && p8gPhone.afterAttention && p8gPhone.docW <= 320,
    JSON.stringify(p8gPhone));
  const p8gNilWaivers = await page.evaluate(() => {
    state.transfers = [];
    state.waiverMeta = { ...state.waiverMeta, lastRun: new Date(3000).toISOString() };
    render();
    const card = document.querySelector('.business-card');
    return { card: !!card, rows: card?.querySelectorAll('.business-row').length || 0, text: card?.textContent || '' };
  });
  chk('P8g an empty waiver round is still published, even with no transfer history',
    p8gNilWaivers.card && p8gNilWaivers.rows === 0 && /WAIVER RESULTS\s+NO CLAIMS LANDED/.test(p8gNilWaivers.text),
    JSON.stringify(p8gNilWaivers));
  const p8gAssistant = await page.evaluate(() => {
    state.view = 'team';
    render();
    const card = document.querySelector('.assistant-card');
    const face = card?.querySelector('.assistant-pop');
    return {
      card: !!card,
      face: face?.textContent.trim() || '',
      person: face?.querySelector('.assistant-person')?.textContent || '',
      badge: face?.querySelector('small')?.textContent || '',
      oldDisclaimer: document.body.textContent.includes('He does not do chat'),
      docW: document.documentElement.scrollWidth,
      animated: face ? getComputedStyle(face).animationName === 'assistant-arrives' : false,
      reducedMotion: matchMedia('(prefers-reduced-motion: reduce)').matches,
    };
  });
  chk('P8g assistant arrives as his club character; the old chat disclaimer is gone',
    p8gAssistant.card && p8gAssistant.person.includes('🧑') && !!p8gAssistant.badge
      && !p8gAssistant.oldDisclaimer && p8gAssistant.docW <= 320
      && (p8gAssistant.animated || p8gAssistant.reducedMotion),
    JSON.stringify(p8gAssistant));
  await page.setViewport({ width: 390, height: 844 });

  // ---- P8h: multiple rivals — mutual clásico, one-sided mockery, legacy field honoured
  const p8h = await page.evaluate(() => {
    const [m1, m2, m3, m4] = state.managers;
    m1.rivals = [m2.id, m3.id]; m2.rivals = [m1.id]; m3.rivals = null; m3.rival = null;
    m4.rival = m1.id; m4.rivals = null;
    return {
      both: rivalsOf(m1.id).length === 2,
      clasico: /CL/.test(derbyTag(m1.id, m2.id)),
      oneSided: /one/.test(derbyTag(m1.id, m3.id)),
      legacy: rivalsOf(m4.id)[0] === m1.id && /one/.test(derbyTag(m4.id, m1.id)),
    };
  });
  chk('P8h multi-rivals: clásico both ways, one-sided mocked, legacy single honoured',
    p8h.both && p8h.clasico && p8h.oneSided && p8h.legacy, JSON.stringify(p8h));

  // ---- P9: signed-out visitor still SEES the list card (with the how-to),
  // but gets no live queue controls
  const p9 = await page.evaluate(() => {
    state = freshState();
    state.view = 'draft';
    whoami = null;
    localStorage.removeItem(WHO_KEY);
    render();
    const qc = document.querySelector('.queue-card');
    return {
      rows: document.querySelectorAll('.pool-table tbody tr').length,
      stars: document.querySelectorAll('[data-auto]').length,
      checks: document.querySelectorAll('[data-bulk-pid]').length,
      fab: !!document.getElementById('queueFab'),
      card: !!qc,
      pitch: qc ? /start yours/.test(qc.textContent) : false,
      qrows: document.querySelectorAll('.qrow').length,
    };
  });
  chk('P9 signed-out visitor sees the list card + pitch, no live controls',
    p9.rows > 3 && p9.stars === 0 && p9.checks === 0 && !p9.fab && p9.card && p9.pitch && p9.qrows === 0,
    JSON.stringify(p9));

  // ---- same-session group-chat fixes (Marc + Toby, 2 Aug) ----

  // P10: transfer list — list YOUR OWN player straight from the card
  const p10 = await page.evaluate(() => {
    state = buildDemoState();
    state.view = 'transfers';
    transfersView.tab = 'trades';
    whoami = state.managers[0].id;
    localStorage.setItem(WHO_KEY, whoami);
    render();
    const addBtn = document.getElementById('blockAdd');
    if (!addBtn) return { addBtn: false };
    addBtn.click();
    const rows = document.querySelectorAll('[data-blockpick]').length;
    const before = toArr(state.tradeBlock?.[whoami]).length;
    const first = document.querySelector('[data-blockpick]');
    const pid = +first.dataset.blockpick;
    first.click();
    const after = toArr(state.tradeBlock?.[whoami]);
    const delist = !!document.querySelector(`[data-unblock="${pid}"]`);
    return { addBtn: true, rows, before, listed: after.includes(pid), grew: after.length === before + 1, delist, pickerClosed: !document.querySelector('[data-blockpick]') };
  });
  chk('P10 own player listable from the Transfer List card, delist appears',
    p10.addBtn && p10.rows > 10 && p10.listed && p10.grew && p10.delist && p10.pickerClosed,
    JSON.stringify(p10));

  // P11: search palette — flag emoji never clipped mid-glyph by the name ellipsis
  await page.setViewport({ width: 320, height: 700, isMobile: true, hasTouch: true });
  const p11 = await page.evaluate(() => {
    openPlayerSearch();
    const q = document.getElementById('gsq');
    q.value = 'tonali';
    q.dispatchEvent(new Event('input'));
    const flags = [...document.querySelectorAll('.gs-name .nat-flag')];
    if (!flags.length) return { flags: 0 };
    const bad = flags.filter(f => {
      const fr = f.getBoundingClientRect(), pr = f.parentElement.getBoundingClientRect();
      return fr.width < 10 || fr.right > pr.right + 0.5;
    }).length;
    const nm = !!document.querySelector('.gs-name .gs-nm');
    document.getElementById('searchOverlay')?.remove();
    return { flags: flags.length, bad, nm };
  });
  chk('P11 search flags laid out whole at 320px (no half-Italy Algeria)',
    p11.flags > 0 && p11.bad === 0 && p11.nm, JSON.stringify(p11));

  // P11b: trough pool at 320 — flag leads the name and clears the sticky action column
  const p11b = await page.evaluate(() => {
    transfersView = { ...transfersView, tab: 'trough', scope: 'free' };
    // "Free agents" means signable RIGHT NOW, so once a gameweek is underway
    // and the Trough has shut, this pool is legitimately empty and there is
    // no row to measure — the app being correct starved the check (GW1 night
    // 21 Aug, and again on GW1 morning when the skip's own w:0 failed the
    // w>10 assertion). Force the Trough open for the probe instead: the
    // LAYOUT is what's under test, and it must be measurable year-round.
    const keepCtl = state.waiverMeta?.control;
    state.waiverMeta = { ...(state.waiverMeta || {}), control: 'open' };
    state.view = 'transfers'; render();
    const flag = document.querySelector('.pool-table .nat-flag');
    const out = (() => {
      if (!flag) return { flag: false, skipped: 'no rows even with the Trough forced open' };
      const fr = flag.getBoundingClientRect();
      const act = flag.closest('tr').querySelector('td.act').getBoundingClientRect();
      const txt = flag.closest('.pname').querySelector('.pn-txt');
      return { flag: true, clear: fr.right < act.left, first: fr.left <= txt.getBoundingClientRect().left, w: fr.width };
    })();
    state.waiverMeta = { ...(state.waiverMeta || {}), control: keepCtl };
    render();
    return out;
  });
  chk('P11b trough flags lead the name and clear the sticky Sign column at 320px',
    p11b.flag && p11b.clear && p11b.first && p11b.w > 10, JSON.stringify(p11b));

  // P11c: the clean mobile draft default keeps the decision row on one screen
  const p11c = await page.evaluate(() => {
    state = freshState(); state.view = 'draft'; whoami = state.managers[0].id; render();
    const table = document.querySelector('.draft-pool');
    const wrap = table?.parentElement;
    const row = table?.querySelector('tbody tr');
    const player = row?.querySelector('td.pcol')?.getBoundingClientRect();
    const rate = row?.querySelector('td[data-stat="rate"]')?.getBoundingClientRect();
    const act = row?.querySelector('td.act')?.getBoundingClientRect();
    const visibleStats = [...table.querySelectorAll('thead [data-stat]')].filter(el => getComputedStyle(el).display !== 'none').map(el => el.dataset.stat);
    return {
      table: !!table, visibleStats,
      fits: wrap.scrollWidth <= wrap.clientWidth + 1,
      ordered: player && rate && act ? player.right <= rate.left + 1 && rate.right <= act.left + 1 : false,
      docW: document.documentElement.scrollWidth, viewport: innerWidth,
      duplicateQueue: document.querySelector('.draft-prep-layout .draft-side')?.offsetParent !== null,
    };
  });
  chk('P11c 320px draft keeps Player, Rate and action together without a duplicate queue',
    p11c.table && JSON.stringify(p11c.visibleStats) === JSON.stringify(['rate']) && p11c.fits && p11c.ordered &&
    p11c.docW <= p11c.viewport && !p11c.duplicateQueue, JSON.stringify(p11c));

  /* ---- P13: men who have left the league. Marc, 18 Aug: "can we do something
     about the players out on loan/transferred out."

     FPL status 'u' is not an injury — "Has joined Como permanently" means he
     will never score again for anybody. Ranked on last season's points he sits
     high on the board (Chalobah #42 on 136), so this is a pick-costing trap,
     not just clutter. ---- */
  const p13 = await page.evaluate(() => {
    whoami = state.managers[0].id; syncNow = async () => {};
    const departed = PLAYERS.filter(hasLeft);
    if (!departed.length) return { none: true };
    state.view = 'draft'; poolFilter.scope = 'avail'; poolFilter.limit = 700; save(); render();
    // by id, not name — "Uche" and "Burns" are substrings of other men once
    // the whole pool renders, which quietly turns this check green
    const ids = () => new Set([...document.querySelectorAll('[data-pcard]')].map(x => +x.dataset.pcard));
    const shownNow = ids();
    poolFilter.scope = 'all'; render();
    const shownAll = ids();
    const tags = document.querySelectorAll('.left-tag').length;
    poolFilter.scope = 'avail'; render();

    // autopick must refuse them even when they sit at the top of a list
    state.draft.order = state.managers.map(m => m.id);
    state.phase = 'draft'; state.draft.picks = [];
    const alive = PLAYERS.find(x => !hasLeft(x));
    state.autolists[whoami] = [departed[0].id, alive.id];
    const eng = Engine.make({
      players: PLAYERS, gameweeks: GAMEWEEKS, fixtures: state.fixtures || [],
      lastSeasonByCode: (typeof LAST_SEASON !== 'undefined' && LAST_SEASON.byCode) || {},
    });
    const choice = eng.autoPickChoice(state, whoami);

    // ...and Big Al calls it a transfer, not an injury
    const line = pundComment({ n: 1, managerId: whoami, playerId: departed[0].id }).line;
    // the way to SEE them has to exist where you are standing. This control
    // used to render only during the draft, so on the Scouting Floor the men
    // were hidden with no way to reveal them (Marc, 18 Aug)
    state.phase = 'setup'; state.draft.picks = []; render();
    const sel = document.querySelector('#poolScope');
    const revealable = !!sel && [...sel.options].some(o => o.value === 'all' && /departed/i.test(o.textContent));
    return {
      revealable,
      count: departed.length,
      hiddenByDefault: departed.every(d => !shownNow.has(d.id)),
      shownWhenAsked: departed.every(d => shownAll.has(d.id)),
      tagged: tags === departed.length,
      autopickSkips: choice === alive.id,
      alSaysGone: /GONE OUT ON LOAN|BEEN SOLD/.test(line) && !/INJURED/.test(line),
      // a squad must never quietly lose a man it already owns
      stillResolvable: !!PLAYER_BY_ID[departed[0].id],
    };
  });
  chk('P13 departed players stay out of the pool, out of autopick, and are called what they are',
    p13.none || Object.values(p13).every(v => v !== false), JSON.stringify(p13));

  /* ---- P14: flags. Marc, 18 Aug: "the northern ireland flag is wrong, it is
     showing the union jack, also some players dont have the nationality at
     all." Unicode has no Northern Ireland flag, so it is drawn; and every
     country code the feed actually sends must be mapped, so a missing flag is
     only ever the feed's own null. ---- */
  const p14 = await page.evaluate(() => {
    const ni = PLAYERS.filter(x => x.nat === 242);
    const UNION = '\u{1F1EC}\u{1F1E7}';
    const someone = PLAYERS.find(x => x.nat === 200);
    NAT_OVERRIDE[someone.code] = 242;
    const overridden = natFlag(someone), overName = natOf(someone)[0];
    delete NAT_OVERRIDE[someone.code];
    return {
      hasNiPlayers: ni.length > 0,
      // drawn, named, and never the Union flag standing in
      niDrawn: ni.every(p => /nat-svg/.test(natFlag(p)) && /Northern Ireland/.test(natFlag(p))),
      noUnionJack: !PLAYERS.some(p => natFlag(p).includes(UNION)),
      // every code the feed sends is mapped — a blank flag means the feed sent none
      everyCodeMapped: PLAYERS.every(p => p.nat == null || !!NATIONS[p.nat]),
      blanksAreFeedNulls: PLAYERS.filter(p => !natOf(p)).every(p => p.nat == null),
      // the manual override beats the feed, and reaches the drawn flags too
      overrideWins: overName === 'Northern Ireland' && /nat-svg/.test(overridden),
    };
  });
  chk('P14 Northern Ireland is drawn, not the Union flag, and every fed code is mapped',
    Object.values(p14).every(Boolean), JSON.stringify(p14));

  chk('P12 no page errors across the run', errors.length === 0, errors.join(' | '));

  await browser.close();
  console.log(`\nprep.smoke: ${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
