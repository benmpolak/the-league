/* The Trough shows this season, the card steps, and Show opponent is
 * remembered (usage counter, 30 Nov to 18 Dec 2026: Transfers is 45% of all
 * time on the site, three quarters of it on a phone; opening a card from the
 * Trough was the most-pressed thing in the app, 1,033 times, and 820 of them
 * were shut again by hand; five managers pressed Show opponent 137 times
 * because every visit began with it off. Ian, 18 Dec: "I need a one weeker
 * ideally a mid").
 *
 * On a phone the list opened in points order and printed Rate, which is three
 * parts last season. Pins, at 390x844 and 1440x900:
 *   - phone: the lone number column is this season's points, the one the list
 *     is ranked by; Rate is on the card and still a Scouting tools column
 *   - phone: under his points each row carries the projection for the round
 *     the deal lands in, and it is the match predictor's own sum (points a
 *     game x chance of playing x fixtures), so a man ruled out projects
 *     nothing
 *   - phone: the column's heading ranks by either number, tap and tap again
 *   - nothing scrolls sideways and the rows are no taller
 *   - saved columns still win; before the season has numbers, Rate is back;
 *     the Data Room and the Draft Console are left as they were
 *   - a laptop's columns are exactly as before
 *   - the card steps through the list it was opened from, by button and by
 *     arrow key, on one history entry: Back shuts it in ONE press
 *   - the step bar does not move as the cards change height
 *   - stepping leaves the page underneath where it was (it once scrolled My
 *     Team off its pitch), and the browser's own Back keys are left alone
 *   - a saved scouting view never stores the projection ranking as Rate
 *   - Show opponent survives a reload; looking in on another club's pitch
 *     starts without one, a press there is not remembered, and home restores it
 *
 * Usage: python3 -m http.server 8125 (repo root) then node test/troughnow.smoke.js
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
const tick = (ms = 250) => new Promise(r => setTimeout(r, ms));

(async () => {
  const browser = await puppeteer.launch({ executablePath: chromePath, headless: 'new' });
  const pageErrors = [];
  // the demo season with the real year's numbers in it, the Trough open: the
  // same scene on every screen (a bare buildDemoState has no points to rank)
  const loaded = page => page.waitForFunction(() => typeof state !== 'undefined' && state.managers.length === 12
    && Object.values(state.matchStats || {}).filter(ev => Object.keys(ev.playerStats || {}).length > 100).length >= 5, { timeout: 30000 });
  const scene = page => page.evaluate(() => {
    document.querySelectorAll('.overlay').forEach(o => o.remove());
    state.view = 'transfers';
    transfersView.tab = 'trough'; transfersView.scope = 'avail'; transfersView.owner = null;
    transfersView.sort = 'pts'; transfersView.pos = []; transfersView.club = ''; transfersView.q = ''; transfersView.limit = 20;
    render(); window.scrollTo(0, 0);
  });
  const open = async vp => {
    const page = await browser.newPage();
    await page.setViewport(vp);
    page.on('pageerror', e => pageErrors.push(e.message));
    page.on('dialog', d => d.accept());
    await page.goto(baseUrl + '?demo&nosync', { waitUntil: 'networkidle2' });
    await loaded(page);
    await page.evaluate(() => {
      try { localStorage.removeItem(COL_PREFS_KEY); localStorage.removeItem(SHOW_OPP_KEY); } catch {}
      _colPrefs = undefined;
    });
    await scene(page);
    return page;
  };
  // what the Trough's table says, and what the app's own sums say it should
  const read = page => page.evaluate(() => {
    const t = document.querySelector('#trResults table');
    const shown = el => !!el && getComputedStyle(el).display !== 'none';
    const idx = transferGw(), gwN = GAMEWEEKS[idx]?.n;
    const rows = [...t.querySelectorAll('tbody tr')].map(tr => {
      const p = PLAYER_BY_ID[+tr.querySelector('.player-name-btn').dataset.pcard];
      const px = tr.querySelector('td[data-stat="pts"] .pxp');
      const want = teamFixturesInGw(p.team, gwN).length * playerXp(p) * playChance(p, idx);
      return {
        id: p.id, name: p.name, h: Math.round(tr.getBoundingClientRect().height),
        pts: metricsFor(p).pts, cell: tr.querySelector('td[data-stat="pts"]')?.childNodes[0]?.textContent.trim() ?? null,
        proj: shown(px) && /\d/.test(px.textContent) ? px.textContent.trim() : null, dash: shown(px) && px.textContent.trim() === '\u2013',
        want: want >= 0.05 ? want.toFixed(1) : null, wantRaw: want,
      };
    });
    return {
      cols: [...t.querySelectorAll('thead [data-stat]')].filter(shown).map(th => th.dataset.stat),
      heads: [...t.querySelectorAll('thead th')].map(th => th.textContent.replace(/\s+/g, ' ').trim()),
      handle: shown(t.querySelector('thead .th-proj')), on: !!t.querySelector('thead .th-proj.on'),
      // the heading and both numbers sit inside their column, clear of the Sign column
      fits: (() => {
        const th = t.querySelector('thead th[data-stat="pts"]'), pill = t.querySelector('thead .th-proj'), act = t.querySelector('tbody td.act');
        if (!th || !pill || !act) return null;
        const a = th.getBoundingClientRect(), b = pill.getBoundingClientRect(), edge = act.getBoundingClientRect().left;
        const nums = [...t.querySelectorAll('tbody td[data-stat="pts"]')].slice(0, 8).map(td => { const r = document.createRange(); r.selectNodeContents(td); return r.getBoundingClientRect().right; });
        return b.left >= a.left - 0.5 && b.right <= a.right + 0.5 && nums.every(x => x <= edge - 3);
      })(),
      projShown: [...t.querySelectorAll('.pxp')].some(shown),
      rows, sort: transfersView.sort, gwN,
      sideways: t.scrollWidth > t.parentElement.clientWidth + 1 || document.documentElement.scrollWidth > innerWidth + 1,
      rateInTools: !!document.querySelector('.scout-tools [data-coltoggle="rate"]'),
    };
  });
  const falling = a => a.every((v, i) => i === 0 || a[i - 1] >= v);
  const card = page => page.evaluate(() => {
    const ov = document.querySelector('#pcardOverlay');
    if (!ov) return null;
    const nav = ov.querySelector('.pcard-nav'), c = ov.querySelector('.card');
    const r = el => el ? el.getBoundingClientRect() : null;
    return {
      name: ov.querySelector('h2').childNodes[0].textContent.trim(),
      count: nav?.querySelector('.pcard-nav-count')?.textContent.trim() ?? null,
      prevOff: nav?.querySelector('#pcardPrev')?.disabled ?? null, nextOff: nav?.querySelector('#pcardNext')?.disabled ?? null,
      navTop: nav ? Math.round(r(nav).top) : null, navBottom: nav ? Math.round(r(nav).bottom) : null,
      cardBottom: Math.round(r(c).bottom), vh: innerHeight,
      pills: [...ov.querySelectorAll('.quota-bar')][0]?.textContent.replace(/\s+/g, ' ').trim(),
      overlays: document.querySelectorAll('.overlay').length, ov: history.state?.ov ?? null,
      top: ov === [...document.querySelectorAll('.overlay')].at(-1), focus: document.activeElement?.id || '',
    };
  });

  /* ---------------- phone ---------------- */
  const phone = await open({ width: 390, height: 844, isMobile: true, hasTouch: true });
  const p0 = await read(phone);
  chk('phone: the lone number column is this season\'s points, marked as the ranking', p0.cols.join() === 'pts' && p0.heads[0] === 'Player' && /^Pts ▾ ?Proj$/.test(p0.heads[1]) && p0.handle && !p0.on, JSON.stringify(p0.heads));
  chk('phone: the heading and both numbers sit inside their column', p0.fits === true, String(p0.fits));
  chk('phone: the number on each row is the one the list is ranked by', p0.rows.length === 20 && p0.rows.every(r => r.cell === String(r.pts)) && falling(p0.rows.map(r => r.pts)), p0.rows.slice(0, 5).map(r => r.cell).join(','));
  chk('phone: under his points each row carries the landing round\'s projection, the predictor\'s own sum', p0.projShown && p0.rows.filter(r => r.proj).length >= 10 && p0.rows.every(r => r.proj === r.want && r.dash === (r.want === null)), JSON.stringify(p0.rows.filter(r => r.proj !== r.want).slice(0, 3)));
  chk('phone: nothing scrolls sideways and no row is taller than before', !p0.sideways && p0.rows.every(r => r.h <= 96), `tallest ${Math.max(...p0.rows.map(r => r.h))}px`);
  chk('phone: Rate is still a column in Scouting tools', p0.rateInTools);

  const tapHead = page => page.evaluate(() => document.querySelector('#trResults thead th[data-stat="pts"]').click());
  await tapHead(phone);
  const p1 = await read(phone);
  chk('phone: a tap on the heading ranks by the projection, and it still fits', p1.handle && p1.on && p1.sort === 'next' && falling(p1.rows.map(r => r.wantRaw)) && /^Pts ?Proj ▾$/.test(p1.heads[1]) && p1.fits === true, JSON.stringify([p1.heads, p1.fits]));
  // a man ruled out projects nothing, and falls out of the top of that ranking
  const struck = await phone.evaluate(() => {
    const id = +document.querySelector('#trResults tbody .player-name-btn').dataset.pcard;
    // the demo sits at a round the real calendar has played, and a man who
    // appeared in it is past selection: take his afternoon away first
    const ev = state.matchStats[`gw${GAMEWEEKS[transferGw()].n}`];
    window.__kept = ev?.playerStats?.[id];
    if (ev?.playerStats) delete ev.playerStats[id];
    PLAYER_BY_ID[id].status = 'i';
    render();
    const tr = [...document.querySelectorAll('#trResults tbody tr')].find(r => +r.querySelector('.player-name-btn').dataset.pcard === id);
    return { id, cap: availabilityCap(PLAYER_BY_ID[id], transferGw()), stillTop: +document.querySelector('#trResults tbody .player-name-btn').dataset.pcard === id, proj: tr ? /\d/.test(tr.querySelector('.pxp')?.textContent || '') : false };
  });
  chk('phone: a man ruled out projects nothing and leaves the top of the ranking', struck.cap === 0 && !struck.stillTop && !struck.proj, JSON.stringify(struck));
  await phone.evaluate(id => {
    PLAYER_BY_ID[id].status = 'a';
    const ev = state.matchStats[`gw${GAMEWEEKS[transferGw()].n}`];
    if (ev?.playerStats && window.__kept) ev.playerStats[id] = window.__kept;
    render();
  }, struck.id);
  await tapHead(phone);
  const p2 = await read(phone);
  chk('phone: a second tap hands the list back to points', p2.sort === 'pts' && !p2.on && falling(p2.rows.map(r => r.pts)) && /^Pts ▾ ?Proj$/.test(p2.heads[1]), JSON.stringify(p2.heads));
  // the Proj label is a button in its own right: one tap on it is one change, not two
  const pill = await phone.evaluate(() => {
    const tap = () => { document.querySelector('#trSortProj').click(); return transfersView.sort; };
    return [tap(), tap()];
  });
  chk('phone: a tap on the Proj label itself changes the ranking once', pill.join() === 'next,pts', pill.join());

  // the card: Rate is on it, and it steps through the list on one history entry
  const y0 = await phone.evaluate(() => { document.querySelector('#trResults table').scrollIntoView({ block: 'start' }); return Math.round(scrollY); });
  await phone.evaluate(() => document.querySelector('#trResults tbody .player-name-btn').click());
  await tick();
  const c1 = await card(phone);
  chk('phone: the card carries Rate and the same projection as his row, and knows its place in the list', !!c1 && /Rate \d+/.test(c1.pills) && c1.pills.includes(`Proj GW${p2.gwN} ${p2.rows[0].want ?? '\u2013'}`) && c1.name === p2.rows[0].name && c1.count === '1 of 20' && c1.prevOff === true && c1.nextOff === false, JSON.stringify(c1));
  await phone.evaluate(() => document.querySelector('#pcardNext').click());
  await tick();
  const c2 = await card(phone);
  await phone.evaluate(() => document.querySelector('#pcardNext').click());
  await tick();
  const c3 = await card(phone);
  chk('phone: Next steps to the next man in the list, in place', c2.name === p2.rows[1].name && c2.count === '2 of 20' && c3.name === p2.rows[2].name && c3.count === '3 of 20' && c3.overlays === 1 && c3.ov === c1.ov && c3.focus === 'pcardNext', JSON.stringify([c2.name, c3.name, c3.overlays, c1.ov, c3.ov, c3.focus]));
  chk('phone: the step bar stays where it is, inside the screen and clear of the card', c1.navTop === c2.navTop && c2.navTop === c3.navTop && c3.navBottom <= c3.vh && [c1, c2, c3].every(c => c.cardBottom <= c.navTop), JSON.stringify([c1.navTop, c2.navTop, c3.navTop, c3.cardBottom, c3.vh]));
  const y1 = await phone.evaluate(() => Math.round(scrollY));
  chk('phone: stepping leaves the list underneath where it was', y0 > 0 && y1 === y0, `${y0} then ${y1}`);
  // a saved scouting view cannot name the projection ranking: it is kept as points, never as Rate
  const snap = await phone.evaluate(() => { const was = transfersView.sort; transfersView.sort = 'next'; const s = scoutSnapshot('transfers').sort; transfersView.sort = was; return s; });
  chk('phone: a view saved while ranked by Proj is kept as points', snap === 'pts', snap);
  await phone.evaluate(() => history.back());
  await tick(400);
  const gone = await phone.evaluate(() => ({ card: !!document.querySelector('#pcardOverlay'), view: state.view, hash: location.hash, list: !!document.querySelector('#trResults table'), ov: history.state?.ov ?? null }));
  chk('phone: Back shuts a stepped card in ONE press, and stays on Transfers', !gone.card && gone.view === 'transfers' && gone.hash === '#transfers' && gone.list && gone.ov === null, JSON.stringify(gone));

  // saved columns still win; before the season has numbers, Rate is back; only Player Explorer follows the Trough
  const others = await phone.evaluate(() => {
    const cols = () => [...document.querySelectorAll('#trResults thead [data-stat]')].filter(th => getComputedStyle(th).display !== 'none').map(th => th.dataset.stat);
    const out = {};
    transfersView.sort = 'next';
    localStorage.setItem(COL_PREFS_KEY, JSON.stringify(['rate', 'min'])); _colPrefs = undefined; render();
    out.saved = cols(); out.savedProj = !!document.querySelector('#trResults .pxp, #trResults .th-proj'); out.savedSort = transfersView.sort;
    localStorage.removeItem(COL_PREFS_KEY); _colPrefs = undefined; render();
    out.backToDefault = cols();
    const kept = state.matchStats; state.matchStats = {}; render();
    out.preSeason = cols();
    state.matchStats = kept; render();
    state.view = 'data'; out.dataRoom = MOBILE_COL_KEYS(true); out.earlyData = MOBILE_COL_KEYS(false);
    state.view = 'draft'; out.draft = MOBILE_COL_KEYS(true);
    state.view = 'transfers'; render();
    return out;
  });
  chk('phone: saved columns still win, untouched, and clearing them returns the points default', others.saved.join() === 'rate,min' && !others.savedProj && others.savedSort === 'pts' && others.backToDefault.join() === 'pts', JSON.stringify(others));
  chk('phone: pre-season and Draft keep Rate, Player Explorer uses points once play starts', others.preSeason.join() === 'rate' && others.dataRoom.join() === 'pts' && others.earlyData.join() === 'rate' && others.draft.join() === 'rate', JSON.stringify(others));

  // Show opponent: off on a fresh device, remembered once pressed
  const team = page => page.evaluate(() => {
    state.view = 'team'; teamView.mid = state.managers[0].id; teamView.gw = 0; render();
    const b = document.querySelector('#showOpp');
    return { label: b ? b.textContent.trim() : null, pref: localStorage.getItem(SHOW_OPP_KEY), on: teamView.showOpp, pitches: document.querySelectorAll('.duel-grid .pitch').length };
  });
  const s0 = await team(phone);
  chk('Show opponent: off on a fresh device', s0.label === 'Show opponent' && s0.pref === null && s0.on === false, JSON.stringify(s0));
  await phone.evaluate(() => document.querySelector('#showOpp').click());
  const s1 = await phone.evaluate(() => ({ label: document.querySelector('#showOpp').textContent.trim(), pref: localStorage.getItem(SHOW_OPP_KEY), pitches: document.querySelectorAll('.duel-grid .pitch').length }));
  chk('Show opponent: one press shows him and saves the choice', s1.label === 'Hide opponent' && s1.pref === '1' && s1.pitches >= 1, JSON.stringify(s1));
  await phone.reload({ waitUntil: 'networkidle2' });
  await loaded(phone);
  await scene(phone);
  const s2 = await team(phone);
  chk('Show opponent: still on after a reload', s2.label === 'Hide opponent' && s2.on === true, JSON.stringify(s2));
  const s3 = await phone.evaluate(() => {
    state.view = 'table'; render();
    const home = state.managers[0].id;
    const link = [...document.querySelectorAll('[data-pitchview]')].find(b => +b.dataset.pitchview !== home);
    if (!link) return { link: false };
    link.click();
    const away = { view: state.view, mid: teamView.mid, on: teamView.showOpp, pref: localStorage.getItem(SHOW_OPP_KEY) };
    // pressed on, then off, over there: neither press is this device's standing choice
    document.querySelector('#showOpp').click();
    const shown = teamView.showOpp;
    document.querySelector('#showOpp').click();
    const pressed = { shown, hidden: teamView.showOpp === false, pref: localStorage.getItem(SHOW_OPP_KEY) };
    // home by the manager picker (Back to mine and the search palette set the same field)
    teamView.mid = home; render();
    return { link: true, away, pressed, mid: teamView.mid, on: teamView.showOpp, label: document.querySelector('#showOpp')?.textContent.trim() };
  });
  chk('Show opponent: another club\'s pitch starts without one, a press there is not remembered, and home restores it', s3.link && s3.away.view === 'team' && s3.away.mid !== s3.mid && s3.away.on === false && s3.away.pref === '1' && s3.pressed.shown && s3.pressed.hidden && s3.pressed.pref === '1' && s3.on === true && s3.label === 'Hide opponent', JSON.stringify(s3));
  await phone.evaluate(() => document.querySelector('#showOpp').click());
  await phone.reload({ waitUntil: 'networkidle2' });
  await loaded(phone);
  await scene(phone);
  const s4 = await team(phone);
  chk('Show opponent: switched off, it stays off after a reload', s4.label === 'Show opponent' && s4.pref === '0' && s4.on === false, JSON.stringify(s4));
  // the card steps along a pitch as it does a list
  const pitch = await phone.evaluate(async () => {
    document.querySelector('#showOpp').click();
    const box = document.querySelector('.duel-grid .pitch');
    const ids = [...new Set([...box.querySelectorAll('[data-pcard]')].map(x => +x.dataset.pcard))];
    box.querySelector('[data-pcard]').dispatchEvent(new MouseEvent('click', { bubbles: true }));
    const ov = document.querySelector('#pcardOverlay');
    const count = ov?.querySelector('.pcard-nav-count')?.textContent.trim();
    ov?.querySelector('#pcardNext')?.click();
    const second = +Object.keys(PLAYER_BY_ID).find(id => PLAYER_BY_ID[id].name === document.querySelector('#pcardOverlay h2').childNodes[0].textContent.trim() && ids.includes(+id));
    document.querySelector('#pcardClose').click();
    document.querySelector('#showOpp').click();
    return { n: ids.length, count, stepped: second === ids[1] };
  });
  await tick(300);
  chk('the card steps along a pitch as it does a list', pitch.count === `1 of ${pitch.n}` && pitch.stepped, JSON.stringify(pitch));
  await phone.close();

  // the narrowest phone the site is pinned on
  const small = await open({ width: 320, height: 700, isMobile: true, hasTouch: true });
  const z0 = await read(small);
  await small.evaluate(() => document.querySelector('#trResults thead th[data-stat="pts"]').click());
  const z1 = await read(small);
  chk('320px: points and projection fit their column either way round, nothing scrolls sideways', z0.cols.join() === 'pts' && z0.fits === true && !z0.sideways && z1.on && z1.fits === true && !z1.sideways && z0.rows.every(r => r.h <= 96), JSON.stringify([z0.fits, z0.sideways, z1.fits, z1.sideways, Math.max(...z0.rows.map(r => r.h))]));
  await small.close();

  /* ---------------- laptop ---------------- */
  const lap = await open({ width: 1440, height: 900 });
  const l0 = await read(lap);
  chk('laptop: the columns are exactly as before, ranked by points', l0.cols.join() === 'vs,ppg,pts,rate' && !l0.handle && !l0.projShown && l0.sort === 'pts' && falling(l0.rows.map(r => r.pts)) && !l0.sideways, JSON.stringify(l0.heads));
  await lap.evaluate(() => document.querySelector('#trResults tbody .player-name-btn').click());
  await tick();
  const k1 = await card(lap);
  await lap.keyboard.press('ArrowRight');
  await tick();
  const k2 = await card(lap);
  await lap.keyboard.press('ArrowLeft');
  await tick();
  const k3 = await card(lap);
  chk('laptop: the arrow keys step the card, on one history entry', k1.name === l0.rows[0].name && k2.name === l0.rows[1].name && k3.name === l0.rows[0].name && k3.overlays === 1 && k3.ov === k1.ov && k3.prevOff === true, JSON.stringify([k1.name, k2.name, k3.name, k1.ov, k3.ov]));
  chk('laptop: the step bar sits inside the screen, clear of the card', k1.navTop === k2.navTop && k2.navBottom <= k2.vh && k1.cardBottom <= k1.navTop && k2.cardBottom <= k2.navTop, JSON.stringify([k1.navTop, k2.navTop, k2.cardBottom, k2.vh]));
  // Alt+Left and Cmd+Left are the browser's own Back: the card must not take them
  const mods = await lap.evaluate(() => {
    document.querySelector('#pcardNext').click();
    const at = () => document.querySelector('#pcardOverlay .pcard-nav-count').textContent.trim();
    const before = at();
    const taken = ['altKey', 'metaKey', 'ctrlKey', 'shiftKey'].map(m => {
      const e = new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true, cancelable: true, [m]: true });
      document.dispatchEvent(e);
      return e.defaultPrevented;
    });
    const after = at();
    document.querySelector('#pcardPrev').click();
    return { before, after, taken };
  });
  chk('laptop: the browser\'s own Back keys are left alone', mods.before === '2 of 20' && mods.after === '2 of 20' && mods.taken.every(t => t === false), JSON.stringify(mods));
  await lap.evaluate(() => history.back());
  await tick(400);
  chk('laptop: Back shuts it in one press', await lap.evaluate(() => !document.querySelector('#pcardOverlay') && state.view === 'transfers' && (history.state?.ov ?? null) === null));
  // My Team: stepping a card opened from the pitch must not move the page (the
  // same men sit in the Next Six table further down, and it used to scroll there)
  const pitchStay = await lap.evaluate(async () => {
    state.view = 'team'; teamView.mid = state.managers[0].id; teamView.gw = 0; render();
    window.scrollTo(0, 0);
    const box = document.querySelector('.pitch');
    const ids = [...new Set([...box.querySelectorAll('[data-pcard]')].map(x => +x.dataset.pcard))];
    const below = ids.filter(id => [...document.querySelectorAll('.pool-table tbody [data-pcard]')].some(x => +x.dataset.pcard === id && !box.contains(x))).length;
    box.querySelector('[data-pcard]').dispatchEvent(new MouseEvent('click', { bubbles: true }));
    document.querySelector('#pcardNext').click();
    document.querySelector('#pcardNext').click();
    await new Promise(r => setTimeout(r, 300));
    const out = { below, y: Math.round(scrollY), count: document.querySelector('#pcardOverlay .pcard-nav-count').textContent.trim(), pitchTop: Math.round(box.getBoundingClientRect().top) };
    document.querySelector('#pcardClose').click();
    state.view = 'transfers'; render();
    return out;
  });
  await tick(300);
  chk('laptop: stepping a card from the pitch leaves My Team where it was', pitchStay.below > 0 && pitchStay.y === 0 && /^3 of /.test(pitchStay.count) && pitchStay.pitchTop > 0 && pitchStay.pitchTop < 900, JSON.stringify(pitchStay));
  // a card opened from the search palette has no list to step through
  const lone = await lap.evaluate(() => {
    showPlayerCard(+document.querySelector('#trResults tbody .player-name-btn').dataset.pcard);
    const nav = !!document.querySelector('#pcardOverlay .pcard-nav');
    document.querySelector('#pcardClose').click();
    return nav;
  });
  await tick(300);
  chk('a card opened on its own has no step bar', lone === false);
  await lap.close();

  chk('no uncaught page errors', pageErrors.length === 0, pageErrors.slice(0, 3).join(' | '));
  await browser.close();
  console.log(`\ntroughnow.smoke: ${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
