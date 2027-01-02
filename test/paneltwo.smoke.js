/* The second panel review's four (24 Dec 2026: Toby, Marc, Wilko and Lee's
 * habits, on the real squads, ranked by the usage counter).
 *
 * Pins, at 390x844 and 1440x900:
 *   - "who makes way?" lists the incoming man's position first, then keeper to
 *     forward, most points first, each with the Trough's own two numbers; the
 *     greyed men still say why; nothing runs off the side
 *   - Sign or Claim on a player card opened from the Trough asks who makes way
 *     there and then, and leaves the search box and the list alone; from any
 *     other page it still takes you to him in Transfers
 *   - Back works after a deal: one press, one page, by every route that shuts
 *     one sheet and opens another or turns the page behind it; Back on a sheet
 *     still cancels it and commits nothing
 *   - a line-up a deal has changed says so on My Team as it does on the
 *     Dashboard, and Keep this XI settles both
 *
 * Usage: python3 -m http.server 8125 (repo root) then node test/paneltwo.smoke.js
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

async function run(vp, tag) {
  const browser = await puppeteer.launch({ executablePath: chromePath, headless: 'new' });
  const errors = [];
  const page = await browser.newPage();
  await page.setViewport(vp);
  page.on('pageerror', e => errors.push(e.message));
  page.on('dialog', d => d.accept());
  await page.goto(baseUrl + '?demo&nosync', { waitUntil: 'networkidle2' });
  await page.waitForFunction(() => typeof state !== 'undefined' && state.managers.length === 12
    && Object.values(state.matchStats || {}).filter(ev => Object.keys(ev.playerStats || {}).length > 100).length >= 5, { timeout: 30000 });
  // the demo seats nobody, and a card only offers a deal to a manager
  await page.evaluate(() => { whoami = state.managers[0].id; });
  const ok = (name, good, detail) => chk(`${tag}: ${name}`, good, detail);
  // a sheet's own history.back() lands a moment later: wait for it, not just the clock
  const settled = async () => { await tick(300); await page.waitForFunction(() => !ovSkipClose, { timeout: 1500 }).catch(() => {}); };
  const at = () => page.evaluate(() => ({ view: state.view, hash: location.hash.slice(1), depth: ovDepth,
    sheets: document.querySelectorAll('.overlay').length, ov: !!(history.state && history.state.ov) }));
  const go = async v => { await page.evaluate(v => { state.view = v; render(); }, v); await settled(); };
  const back = async () => { await page.evaluate(() => history.back()); await settled(); };
  const press = async sel => { await page.evaluate(s => document.querySelector(s).click(), sel); await settled(); };
  // always from the same place: Dashboard, then the Trough with its list open
  const trough = async (pos = []) => {
    await go('dash');
    await page.evaluate(pos => {
      state.waiverMeta = { ...(state.waiverMeta || {}), control: 'open' };
      transfersView.tab = 'trough'; transfersView.scope = 'avail'; transfersView.owner = null; transfersView.sort = 'pts';
      transfersView.pos = pos; transfersView.club = ''; transfersView.q = ''; transfersView.limit = 20; transfersView.out = null;
      state.view = 'transfers'; render();
    }, pos);
    await settled();
  };
  // Back from My Team must land on Transfers, and again on the Dashboard
  const walk = async name => {
    await go('team'); await back(); const one = await at();
    await back(); const two = await at();
    ok(`${name}: Back goes to Transfers, then the Dashboard`,
      one.view === 'transfers' && one.hash === 'transfers' && two.view === 'dash' && two.hash === 'dash' && two.depth === 0,
      `${one.view}/${one.hash} then ${two.view}/${two.hash}, depth ${two.depth}`);
  };
  const signRow = '#trResults [data-trin][data-needout][data-waiv="0"]', claimRow = '#trResults [data-trin][data-needout][data-waiv="1"]';
  const legal = '#outPickSheet [data-outpick]:not([data-why])';

  /* ---- who makes way ---- */
  await trough(['MF']);
  await press(signRow);
  const sheet = await page.evaluate(() => {
    const el = document.querySelector('#outPickSheet'), rows = [...el.querySelectorAll('[data-outpick]')];
    const inPos = 'MF', tgw = transferGw();
    return {
      n: rows.length, squad: squadAt(state.managers.find(m => squadAt(m.id, tgw).some(p => p.id === +rows[0].dataset.outpick)).id, tgw).length,
      pos: rows.map(r => PLAYER_BY_ID[+r.dataset.outpick].pos),
      pts: rows.map(r => metricsFor(PLAYER_BY_ID[+r.dataset.outpick]).pts || 0),
      free: rows.filter(r => !r.dataset.why).length, right: rows.filter(r => !r.dataset.why).every(r => {
        const p = PLAYER_BY_ID[+r.dataset.outpick], x = landingProj(p, tgw);
        const [a, b] = [...(r.querySelector('.out-nums')?.children || [])].map(c => c.textContent);
        return a !== undefined && +a === metricsFor(p).pts && b === (x >= 0.05 ? x.toFixed(1) : '\u2013');
      }),
      why: rows.filter(r => r.dataset.why).every(r => { const w = r.querySelector('.out-why'); return w?.textContent.trim() && r.querySelector('b').getBoundingClientRect().right <= w.getBoundingClientRect().left; }),
      lined: (() => {
        const k = el.querySelectorAll('.out-key .out-nums > *'), v = rows.find(r => !r.dataset.why).querySelectorAll('.out-nums > *');
        return k.length === 2 && [0, 1].every(i => Math.abs(k[i].getBoundingClientRect().right - v[i].getBoundingClientRect().right) <= 2);
      })(),
      exit: el.querySelector('#opCancel').getBoundingClientRect().bottom <= el.querySelector('.card').getBoundingClientRect().bottom,
      wide: el.querySelector('.card').scrollWidth > el.querySelector('.card').clientWidth + 1 || rows.some(r => r.scrollWidth > r.clientWidth + 1), inPos,
    };
  });
  const lead = sheet.pos.lastIndexOf('MF'), rest = sheet.pos.slice(lead + 1);
  ok('the incoming man’s position comes first, then keeper to forward',
    sheet.pos.slice(0, lead + 1).every(p => p === 'MF') && lead >= 0
    && rest.join() === [...rest].sort((a, b) => 'GKDFMFFW'.indexOf(a) - 'GKDFMFFW'.indexOf(b)).join(), sheet.pos.join(' '));
  ok('most points first inside a position', sheet.pts.every((v, i) => !i || sheet.pos[i] !== sheet.pos[i - 1] || v <= sheet.pts[i - 1]), sheet.pts.join(' '));
  ok('every man who can go carries the Trough’s own two numbers', sheet.right && sheet.free > 0 && sheet.n === sheet.squad, `${sheet.free} can go, ${sheet.n} of ${sheet.squad} listed`);
  ok('greyed men still say why, clear of the name, and nothing runs off the side', sheet.why && !sheet.wide);
  ok('the headings sit over their own numbers', sheet.lined);
  if (vp.width > 700) ok('Cancel is in view without scrolling', sheet.exit);
  // and they are what his own card says, read off the page rather than worked out again
  const same = await page.evaluate(async () => {
    const row = document.querySelector('#outPickSheet [data-outpick]:not([data-why])');
    const [pts, proj] = [...(row.querySelector('.out-nums')?.children || [])].map(x => x.textContent);
    showPlayerCard(+row.dataset.outpick);
    const card = document.querySelector('#pcardOverlay')?.innerText.replace(/\s+/g, ' ') || '';
    closeOv(document.querySelector('#pcardOverlay'));
    return { pts, proj, card: (card.match(/League pts -?\d+/) || [''])[0], next: (card.match(/Proj GW\d+ \S+/) || [''])[0] };
  });
  await settled();
  ok('the same two numbers as on his own card', same.card === `League pts ${same.pts}` && same.next.endsWith(` ${same.proj}`), JSON.stringify(same));
  await back();
  const cancelled = await at();
  ok('Back on that sheet cancels it', cancelled.sheets === 0 && cancelled.view === 'transfers' && cancelled.depth === 0, JSON.stringify(cancelled));

  /* ---- Back, by every route ---- */
  const before = await page.evaluate(() => state.transfers.length);
  await trough(['MF']);
  await press(signRow); await press(legal);
  const conf = await at();
  ok('the confirm sheet has a history entry of its own', conf.sheets === 1 && conf.ov && conf.depth === 1, JSON.stringify(conf));
  await back();
  ok('Back on the confirm sheet cancels it and commits nothing',
    (await at()).sheets === 0 && await page.evaluate(() => state.transfers.length) === before);
  await walk('after a cancelled deal');

  await trough(['MF']);
  await press(signRow); await press(legal); await press('#cfYes');
  ok('the deal goes through', await page.evaluate(n => state.transfers.length === n + 1, before));
  await page.evaluate(() => { document.querySelector('#rcDone')?.click(); }); await settled();
  await walk('after a signing');

  await trough(['DF']);
  await press(signRow); await press(legal); await press('#cfYes');
  if (await page.$('#rcSquad')) {
    await press('#rcSquad'); // shuts the receipt and turns the page in one go
    const there = await at(); await back(); const home = await at();
    ok('the receipt’s way to My Team can be walked back', there.view === 'team' && there.hash === 'team' && home.view === 'transfers' && home.hash === 'transfers',
      `${there.view}/${there.hash} then ${home.view}/${home.hash}`);
  } else ok('the receipt’s way to My Team can be walked back', false, 'no receipt');

  // the same on waivers: claim, then a second line for the same man, then done
  // (a man another club has just dropped stays on waivers with the Trough open)
  await trough(['MF']);
  if (await page.$(claimRow)) {
    const lines = () => page.evaluate(() => myClaims(whoami).length);
    const had = await lines();
    await press(claimRow); await press(legal); await press('#cfAlt');
    const again = await page.evaluate(() => !!document.querySelector('#outPickSheet .op-done'));
    await press(legal); const two = await lines();
    await press('#outPickSheet #opCancel');
    ok('a claim for two men, one after the other, is still two taps', again && two === had + 2 && (await at()).depth === 0, `${had} then ${two}`);
    await walk('after a run of claims');
  } else ok('a claim for two men, one after the other, is still two taps', false, 'nobody to claim');

  /* ---- the card's own button ---- */
  await trough(['DF']);
  const pid = await page.evaluate(() => +document.querySelector('#trResults [data-trin][data-needout][data-waiv="0"]').dataset.trin);
  const listed = await page.evaluate(() => document.querySelectorAll('#trResults [data-trin]').length);
  await page.evaluate(id => document.querySelector(`#trResults [data-pcard="${id}"]`).click(), pid); await settled();
  const label = await page.evaluate(() => {
    const b = [...document.querySelectorAll('#pcardActions button')].find(x => /^(Sign|Claim)/.test(x.textContent.trim()));
    const t = b.textContent.trim(); b.click(); return t;
  });
  await settled();
  const asked = await page.evaluate(() => ({ title: document.querySelector('#outPickSheet h2')?.textContent || '', q: document.querySelector('#trSearch').value,
    rows: document.querySelectorAll('#trResults [data-trin]').length }));
  const name = await page.evaluate(id => PLAYER_BY_ID[id].name, pid);
  ok('Sign on the card asks who makes way, there and then', /^(Sign|Claim) him$/.test(label) && asked.title.includes(name), `${label} / ${asked.title}`);
  ok('the search box and the list are left alone', asked.q === '' && asked.rows === listed, `"${asked.q}", ${asked.rows} of ${listed}`);
  await press(legal); await press('#cfNo');
  await walk('after a card’s Sign');

  // greyed on the row, he is greyed for a reason: the card gives it and stays
  await trough(['MF']);
  const grey = await page.evaluate(async () => {
    const mid = whoami, gk = squadAt(mid, transferGw()).find(p => p.pos === 'GK');
    transfersView.out = gk.id; render();
    const row = [...document.querySelectorAll('#trResults [data-trin][data-why]')][0]; if (!row) return null;
    showPlayerCard(+row.dataset.trin);
    [...document.querySelectorAll('#pcardActions button')].find(x => /^(Sign|Claim)/.test(x.textContent.trim())).click();
    await new Promise(r => setTimeout(r, 200));
    const said = document.body.innerText.includes(row.dataset.why), open = !!document.querySelector('#pcardOverlay');
    transfersView.out = null; return { said, open, why: row.dataset.why, q: document.querySelector('#trSearch').value };
  });
  ok('a man who can’t come in: the card says why and stays open', !!grey && grey.said && grey.open && !grey.q, JSON.stringify(grey));
  await page.evaluate(() => { const o = document.querySelector('#pcardOverlay'); if (o) closeOv(o); }); await settled();

  await go('team');
  await page.evaluate(id => showPlayerCard(id), pid); await settled();
  await page.evaluate(() => [...document.querySelectorAll('#pcardActions button')].find(x => /in Transfers$/.test(x.textContent.trim()))?.click()); await settled();
  const sent = await page.evaluate(() => ({ view: state.view, hash: location.hash, q: document.querySelector('#trSearch')?.value, sheets: document.querySelectorAll('.overlay').length }));
  ok('from any other page it still takes you to him in Transfers', sent.view === 'transfers' && sent.hash === '#transfers' && sent.q === name && !sent.sheets, JSON.stringify(sent));
  await back(); const home = await at();
  ok('and Back returns to that page', home.view === 'team' && home.hash === 'team' && home.depth === 0, JSON.stringify(home));

  // the header search holds an entry of its own under the card's
  await go('dash'); await go('team');
  await page.evaluate(id => { openPlayerSearch(); showPlayerCard(id); }, pid); await settled();
  await page.evaluate(() => [...document.querySelectorAll('#pcardActions button')].find(x => /in Transfers$/.test(x.textContent.trim()))?.click()); await settled();
  const viaSearch = await at(); await back(); const undone = await at();
  ok('found through the header search, the same', viaSearch.view === 'transfers' && !viaSearch.sheets && viaSearch.depth === 0
    && undone.view === 'team' && undone.hash === 'team', `${viaSearch.view} depth ${viaSearch.depth}, then ${undone.view}/${undone.hash}`);

  // with a basket on the go the rows fill it, and so does the card
  await trough(['DF']);
  await press(signRow); await press(legal); await press('#cfAlt');
  const next = await page.evaluate(() => +document.querySelector('#trResults [data-trbasket]:not([disabled])[aria-label^="Add"]').dataset.trbasket);
  await page.evaluate(id => document.querySelector(`#trResults [data-pcard="${id}"]`).click(), next); await settled();
  const bk = await page.evaluate(() => { const b = [...document.querySelectorAll('#pcardActions button')].find(x => /basket/.test(x.textContent)); const t = b?.textContent || ''; b?.click(); return t; });
  await settled(); if (await page.$(legal)) await press(legal);
  const filled = await page.evaluate(id => ({ n: transfersView.basket.length, him: transfersView.basket.some(l => l.in === id), q: document.querySelector('#trSearch').value }), next);
  ok('with a basket on the go the card adds to it', bk === 'Add to basket' && filled.n === 2 && filled.him && !filled.q, `${bk} ${JSON.stringify(filled)}`);
  await walk('after filling a basket');
  await page.evaluate(() => { transfersView.basket = []; render(); });

  /* ---- the line-up stamp ---- */
  const stamp = await page.evaluate(() => {
    demoMode = false;
    const mid = whoami || state.managers[0].id; whoami = mid;
    const gw = nextEditableGw(); if (gw == null) return null;
    const xi = lineupFor(mid, gw);
    state.lineups[mid] = { ...(state.lineups[mid] || {}), [gw]: xi.slice(1), [`${gw}-t`]: Date.now() - 864e5 };
    teamView.mid = mid; teamView.gw = gw; state.view = 'team'; render();
    const read = () => ({ team: document.querySelector('.tm-controls [role=status]').textContent, keep: !!document.querySelector('#keepXi'), dash: deadlineCheck(mid, gw) });
    const a = read(); document.querySelector('#keepXi')?.click(); const b = read();
    return { a, b, stored: state.lineups[mid][gw].length, wide: document.documentElement.scrollWidth > innerWidth + 1 };
  });
  ok('My Team says a deal has changed the XI, as the Dashboard does', !!stamp && /changed since/.test(stamp.a.team) && stamp.a.keep && /XI unconfirmed/.test(stamp.a.dash), JSON.stringify(stamp?.a?.team));
  ok('Keep this XI settles both', !!stamp && !/changed since/.test(stamp.b.team) && !stamp.b.keep && /XI saved/.test(stamp.b.dash) && stamp.stored === 11 && !stamp.wide, JSON.stringify(stamp?.b?.team));
  ok('no page errors', errors.length === 0, errors.slice(0, 2).join(' | '));
  await browser.close();
}

(async () => {
  // a browser each, side by side: neither page is ever the hidden tab
  const one = (vp, tag) => run(vp, tag).catch(e => chk(`${tag}: the run finished`, false, e.message));
  await Promise.all([
    one({ width: 390, height: 844, isMobile: true, hasTouch: true, deviceScaleFactor: 1 }, 'phone'),
    one({ width: 1440, height: 900 }, 'laptop'),
  ]);
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})();
