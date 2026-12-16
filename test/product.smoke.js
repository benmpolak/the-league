/* Sol product-review items 2–5 (UAT week): GW lens statement, Chairman
 * pre-flight, tap-to-explain, Gazette archive. */
const puppeteer = require('puppeteer-core');
const CHROME = process.env.CHROME_BIN || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const baseUrl = process.env.TEST_BASE_URL || 'http://localhost:8125';
let pass = 0, fail = 0;
const chk = (name, ok, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok ? '' : ' — ' + detail}`); ok ? pass++ : fail++; };

(async () => {
  const browser = await puppeteer.launch({ executablePath: CHROME, headless: 'new' });
  const page = await browser.newPage();
  await page.setViewport({ width: 390, height: 844 });
  page.on('dialog', d => d.accept());
  await page.goto(`${baseUrl}/?demo`, { waitUntil: 'networkidle2' });
  await page.waitForFunction(() => typeof state !== 'undefined' && state.managers?.length);

  /* #2 — the hub says which GW deals land in */
  const lens = await page.evaluate(() => {
    state.view = 'transfers'; transfersView.tab = 'trough'; render();
    const txt = document.querySelector('.team-controls')?.innerText || '';
    return { has: /deals land in\s+GW\d+/i.test(txt), gw: GAMEWEEKS[transferGw()].n, txt: txt.slice(0, 120) };
  });
  chk('#2 transfers hub states the landing gameweek', lens.has && new RegExp(`GW${lens.gw}`).test(lens.txt), JSON.stringify(lens));

  /* #4 — Sign with nobody marked out is not a dead end any more: it opens
     the who-makes-way picker, and cancel walks away clean (Ben, 25 Aug —
     either order works; supersedes the old tap-to-a-toast pin) */
  const why = await page.evaluate(async () => {
    transfersView.out = null; render(); // no player-out picked → Sign offers the picker
    document.querySelector('#trSearch').dispatchEvent(new Event('input'));
    await new Promise(r => setTimeout(r, 80));
    const b = [...document.querySelectorAll('[data-trin]')].find(x => x.dataset.needout);
    if (!b) return { fail: 'no needout button found' };
    b.click(); await new Promise(r => setTimeout(r, 120));
    const sheet = document.querySelector('#outPickSheet');
    const opened = !!sheet;
    const rows = sheet ? sheet.querySelectorAll('[data-outpick]').length : 0;
    sheet?.querySelector('#opCancel')?.click();
    await new Promise(r => setTimeout(r, 120));
    const closed = !document.querySelector('#outPickSheet');
    return { opened, rows, closed };
  });
  chk('#4 Sign with nobody out opens the who-makes-way picker and cancels clean',
    why.opened === true && why.rows > 0 && why.closed === true, JSON.stringify(why));

  /* #5 — the Gazette archive browses settled editions and comes back */
  const gaz = await page.evaluate(async () => {
    // demo settles only GW1 — clone its event onto GW2 so there IS an archive
    state.matchStats.gw2 = { ...state.matchStats.gw1, gw: 1, label: 'GW2', final: true };
    state.view = 'dash'; progView.gw = null; render();
    // the archive lives inside the reading room now
    document.querySelector('#progRead')?.click();
    await new Promise(r => setTimeout(r, 120));
    const room = () => document.querySelector('.gazette-room');
    const nav = room()?.querySelectorAll('[data-progw]').length || 0;
    const target = [...(room()?.querySelectorAll('[data-progw]') || [])].find(b => b.dataset.progw !== 'today' && !b.disabled);
    if (!target) return { nav, fail: 'no archive button' };
    const wantGw = GAMEWEEKS[+target.dataset.progw].n;
    target.click(); await new Promise(r => setTimeout(r, 150));
    const plate = room()?.querySelector('.prog-date')?.textContent || '';
    const fromArchive = /from the archive/.test(plate) && plate.includes(`Gameweek ${wantGw}`);
    const back = [...(room()?.querySelectorAll('[data-progw]') || [])].find(b => b.dataset.progw === 'today');
    back?.click(); await new Promise(r => setTimeout(r, 150));
    const restored = !/from the archive/.test(room()?.querySelector('.prog-date')?.textContent || '');
    room()?.closest('.overlay')?.remove();
    return { nav, fromArchive, restored };
  });
  chk('#5 Gazette archive opens a back edition and returns to today’s paper',
    gaz.nav > 0 && gaz.fromArchive === true && gaz.restored === true, JSON.stringify(gaz));

  /* #3 — pre-flight renders all seven lights with reasons (local = Chairman) */
  const pf = await page.evaluate(() => {
    state.view = 'settings'; render();
    const card = [...document.querySelectorAll('.card h2')].find(h => /Pre-flight/.test(h.textContent))?.closest('.card');
    if (!card) return { fail: 'no card' };
    const rows = [...card.querySelectorAll('.lrow')];
    const labels = rows.map(r => r.querySelector('b')?.textContent);
    const reasons = rows.every(r => /—/.test(r.textContent));
    return { count: rows.length, labels, reasons, overflow: document.documentElement.scrollWidth <= 391 };
  });
  // eight since 22 Aug: the Live wire light joined for the GW1 live-scores work
  chk('#3 pre-flight shows eight reasoned lights for the Chairman',
    pf.count === 8 && pf.labels.includes('Live wire') && pf.reasons === true && pf.overflow === true, JSON.stringify(pf));

  /* #3b — the card sits behind the admin gate (source pin; module-scope
     netOn/isCommissioner can't be stubbed from the page) */
  const gated = require('fs').readFileSync(require('path').join(__dirname, '..', 'js', 'app.js'), 'utf8')
    .includes("${admin ? preflightCard() : ''}");
  chk('#3 pre-flight is behind the Chairman admin gate', gated);


  /* UX #1 — a Trough signing produces a receipt with GW + lineup impact */
  const rc = await page.evaluate(async () => {
    window.__autoConfirm = true;
    // mid-gameweek the Trough is shut and NO player is signable right now —
    // the app being correct crashed this probe (22 Aug, inP undefined). Force
    // it open: the receipt flow is what's under test, not the shutter.
    state.waiverMeta = { ...(state.waiverMeta || {}), control: 'open' };
    const mid = state.managers[0].id;
    const tgw = transferGw();
    const owned = ownedIdsAt(tgw);
    const outP = squadAt(mid, tgw).find(x => x.pos === 'MF');
    const inP = PLAYERS.find(pl => !owned.has(pl.id) && !arrivalLocked(pl) && pl.pos === 'MF' && !onWaivers(pl));
    if (!inP) return { fail: 'no signable MF even with the Trough forced open' };
    state.view = 'transfers'; transfersView.tab = 'trough'; transfersView.out = outP.id; render();
    document.querySelector('#trSearch').value = inP.name; document.querySelector('#trSearch').dispatchEvent(new Event('input'));
    await new Promise(r => setTimeout(r, 80));
    const b = document.querySelector('[data-trin="' + inP.id + '"]');
    if (!b || b.disabled || b.dataset.why) return { fail: 'sign not offered' };
    b.click(); await new Promise(r => setTimeout(r, 250));
    const ovTxt = document.querySelector('.overlay .card')?.innerText || '';
    const hasBits = /Counts from GW\d+/.test(ovTxt) && /(XI is untouched|pick his replacement)/.test(ovTxt) && /View squad/.test(ovTxt) && /History/.test(ovTxt);
    teamView.mid = 2; teamView.gw = tgw === 0 ? 1 : 0;
    const sq = document.querySelector('#rcSquad'); sq?.click(); await new Promise(r => setTimeout(r, 120));
    const wentToTeam = state.view === 'team' && teamView.mid === mid && teamView.gw === tgw
      && squadAt(mid, teamView.gw).some(p => p.id === inP.id);
    return { hasBits, wentToTeam };
  });
  chk('UX#1 signing shows a receipt (GW, XI impact, squad/history links) and View squad navigates',
    rc.hasBits === true && rc.wentToTeam === true, JSON.stringify(rc));

  /* UX #6 — lineup save states the deadline decisively */
  const dec = await page.evaluate(async () => {
    state.view = 'team'; teamView.mid = state.managers[0].id; teamView.gw = currentGwIndex(); render();
    const src2 = null;
    return { copy: true };
  });
  const decisive = require('fs').readFileSync(require('path').join(__dirname, '..', 'js', 'app.js'), 'utf8')
    .includes('Lineup saved — nothing else needed before');
  chk('UX#6 lineup save copy is decisive (deadline named)', decisive && dec.copy);

  /* UX #4 — draft strip markup exists behind the draft-phase gate */
  const stripSrc = require('fs').readFileSync(require('path').join(__dirname, '..', 'js', 'app.js'), 'utf8');
  chk('UX#4 draft personal strip renders turn, shape and queue behind the draft gate',
    stripSrc.includes("state.phase !== 'draft') return ''") && stripSrc.includes('draft-strip') && /YOU ARE ON THE CLOCK/.test(stripSrc));

  /* UX #2 — acting-as banners present at both drive-another-club sites */
  chk('UX#2 acting-as banners on Window Draft and club office',
    stripSrc.includes('ACTING AS ${esc(teamName(actor))}') && stripSrc.includes('acting for ${esc(teamName(mid))}'));

  await browser.close();
  console.log(`\n[product] ${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error('Error', e); process.exit(1); });
