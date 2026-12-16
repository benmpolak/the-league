/* Waivergate (Lee, 8 Sept 2026). Thirteen claims lodged on an offline laptop;
 * every one answered "Claim lodged"; none reached the league. Pins:
 *   1. a lodged list is PROVISIONAL on screen until the private node echoes it
 *   2. a failed write rolls the screen back and reports false to the caller
 *   3. a confirmed list shows a tick per request
 *   4. a browser that KNOWS it is offline is refused before any request
 *   5. the claim flow waits for the league before printing a receipt
 * Same stubbed-sync harness as offline.ux.test.js. */
const puppeteer = require('puppeteer-core');
const fs = require('fs');
const CHROME = process.env.CHROME_BIN || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const baseUrl = process.env.TEST_BASE_URL || 'http://localhost:8125';
const sleep = ms => new Promise(r => setTimeout(r, ms));
let fail = 0, n = 0;
const chk = (name, cond, extra = '') => { n++; console.log(`${cond ? 'PASS' : 'FAIL'} ${name}${cond || !extra ? '' : ' — ' + extra}`); if (!cond) fail++; };
(async () => {
  const browser = await puppeteer.launch({ executablePath: CHROME, headless: 'new' });
  const p = await browser.newPage();
  p.on('pageerror', e => { fail++; console.log('PAGEERROR', e.message.split('\n')[0]); });
  await p.setRequestInterception(true);
  p.on('request', req => req.url().endsWith('/js/sync.js') ? req.abort() : req.continue());
  await p.goto(baseUrl + '/index.html', { waitUntil: 'domcontentloaded' });
  await p.waitForFunction(() => typeof state !== 'undefined');
  await p.evaluate(() => {
    window._calls = []; window._resolvers = [];
    window.WCSync = {
      league: 'the-league-2627',
      call: (action, data) => new Promise((resolve, reject) => { window._calls.push({ action, data }); window._resolvers.push({ resolve, reject }); }),
      auth: { user: () => ({ uid: 'u-test', email: 'ben@example.com' }), sendLink: () => Promise.resolve(), completeLink: () => Promise.resolve(false), signOut: () => Promise.resolve() },
    };
    const s = freshState(); s.phase = 'season'; s.draft.order = s.managers.map(m => m.id);
    // A real squad for manager 1. Since 16 Sept a claim whose drop man is not
    // in your squad is recognised as dead and pruned before it is sent, so a
    // fixture with no squads at all would have every line below dropped and
    // this file would be testing the save plumbing against an empty list.
    let n = 0;
    for (const [pos, want] of [['GK', 2], ['DF', 5], ['MF', 5], ['FW', 2]]) {
      for (const q of PLAYERS.filter(x => x.pos === pos).slice(0, want)) {
        s.draft.picks.push({ managerId: 1, playerId: q.id, code: q.code ?? null, n: ++n });
      }
    }
    window.onSharedSnapshot(JSON.parse(JSON.stringify({ phase: s.phase, managers: s.managers, settings: s.settings, draft: s.draft, lineups: {}, transfers: [], trades: [], covenants: [], waiverMeta: s.waiverMeta, adjustments: {}, shirtNums: {}, draftPool: null, windowDraft: null, tradeBlock: {}, benchOrders: {}, lobus: {}, hamCup: null })));
    window.onAuthChanged({ uid: 'u-test', email: 'ben@example.com' });
    window.onMembershipSnapshot({ managerId: 1, role: 'commissioner' });
    window.onPrivateSnapshot({});
    window.__autoConfirm = true;
  });
  await sleep(300);
  // in = somebody free, out = somebody actually his, so the lines are ones the
  // desk would take and the plumbing below is what is on trial
  const ids = await p.evaluate(() => {
    const sq = squadAt(1, transferGw());
    const owned = new Set(sq.map(x => x.id));
    const freeOf = pos => PLAYERS.filter(x => x.pos === pos && !owned.has(x.id))[0];
    const mine = pos => sq.filter(x => x.pos === pos);
    // like for like, twice over, so neither line trips the squad-shape rule
    return [freeOf('DF').id, mine('DF')[0].id, freeOf('MF').id, mine('MF')[0].id];
  });

  const dashStatus = () => p.evaluate(() => {
    const wrap = document.createElement('div');
    wrap.innerHTML = viewDash();
    return wrap.querySelector('#wvClock')?.parentElement.textContent || '';
  });
  /* 1 — provisional until echoed */
  await p.evaluate(ids => { window._save1 = setClaims(1, [{ in: ids[0], out: ids[1] }]); }, ids);
  await sleep(50);
  const prov = await p.evaluate(() => ({ calls: window._calls.filter(c => c.action === 'claimSet').length, pend: myClaims(1).map(c => !!c.pending), payloadClean: !('pending' in (window._calls.at(-1).data.claims[0] || {})) }));
  chk('a claimSet request is dispatched', prov.calls === 1, JSON.stringify(prov));
  chk('the list on screen is marked provisional meanwhile', prov.pend.length === 1 && prov.pend[0] === true, JSON.stringify(prov));
  chk('the provisional mark never travels to the server', prov.payloadClean);
  const saving = await dashStatus();
  chk('the dashboard reports a save in progress without claiming it is lodged', saving.includes('Saving your waiver list') && !saving.includes('lodged'), saving);
  await p.evaluate(() => { transfersView.tab = 'claims'; state.view = 'transfers'; render(); });
  const html1 = await p.evaluate(() => document.body.innerHTML);
  chk('Waiver list shows "saving…" and an amber warning while unconfirmed', /claim-unsaved/.test(html1) && /not yet confirmed by the league/.test(html1));

  /* 2 — failure rolls back and reports false */
  await p.evaluate(() => window._resolvers.shift().reject(new Error('Failed to fetch')));
  await sleep(100);
  const after = await p.evaluate(async () => ({ res: await window._save1, left: myClaims(1).length, toast: document.querySelector('#toast')?.textContent || '' }));
  // { ok, why } rather than a bare false: a boolean could not carry the desk's
  // reason, so every refusal was shown as a dropped connection (Tom, 16 Sept)
  chk('a failed write reports the failure to the caller', after.res && after.res.ok === false, JSON.stringify(after));
  chk('and hands back the reason the league gave', /fetch/i.test(after.res?.why || ''), after.res?.why);
  chk('and the list on screen rolls back to what the league holds (nothing)', after.left === 0, JSON.stringify(after));
  chk('the failure is toasted', /fetch|did not save/i.test(after.toast), after.toast);

  chk('the dashboard rolls back after rejection', (await dashStatus()).includes('No claims lodged.'));
  /* 3 — success + echo = ticks */
  await p.evaluate(ids => { window._save2 = setClaims(1, [{ in: ids[0], out: ids[1] }, { in: ids[2], out: ids[3] }]); }, ids);
  await sleep(50);
  await p.evaluate(() => window._resolvers.shift().resolve({ ok: true }));
  const res2 = await p.evaluate(() => window._save2);
  chk('a confirmed write reports success', res2 && res2.ok === true, JSON.stringify(res2));
  await p.evaluate(ids => window.onPrivateSnapshot({ claims: { [currentGwIndex()]: [{ in: ids[0], out: ids[1], t: 1 }, { in: ids[2], out: ids[3], t: 2 }] } }), ids);
  await sleep(50);
  const html3 = await p.evaluate(() => document.body.innerHTML);
  chk('once echoed, every request carries a saved tick', (html3.match(/claim-saved/g) || []).length === 2 && !/claim-unsaved/.test(html3));
  chk('and the status line says all are saved with the league', /All 2 on this list are saved with the league/.test(html3));

  chk('the dashboard counts the confirmed list', (await dashStatus()).includes('2 claims lodged.'));
  const privateOrder = await p.evaluate(() => {
    const previous = transfersView.tab;
    transfersView.tab = 'order';
    const html = viewTransfers();
    transfersView.tab = previous;
    return html.includes('Waiver lists are private') && !/Claims in|LODGED LEAGUE-WIDE/.test(html);
  });
  chk('private claims never appear as a league total', privateOrder);
  /* 4 — a browser that knows it is offline is refused before any request */
  const before = await p.evaluate(() => window._calls.length);
  await p.setOfflineMode(true);
  const off = await p.evaluate(() => serverAct('claimSet', { gwIndex: 0, claims: [] }).then(() => 'ok', e => e.message));
  await p.setOfflineMode(false);
  chk('offline browser is refused with a plain message', /offline/i.test(off), off);
  chk('and no request is even attempted', (await p.evaluate(() => window._calls.length)) === before);

  /* A rollover is ONE save, even when a late refusal lands after the
     manager has already changed the order a second time. */
  const rollover = await p.evaluate(async ids => {
    const tick = () => new Promise(r => setTimeout(r, 0));
    const gw = currentGwIndex();
    const a = { in: ids[0], out: ids[1], t: 61 };
    const b = { in: ids[2], out: ids[3], t: 62 };
    const old = { claims: { [gw - 1]: [a], [gw]: [b] } };
    window.onPrivateSnapshot(old);
    const initial = window._calls.length;
    const attempted = setClaims(1, [b, a]);
    await tick();
    const data = window._calls.at(-1).data;
    const one = data.gwIndex === gw && data.replaceList === true && data.claims.length === 2
      && data.claims.every(c => !('pending' in c) && !('t' in c));
    const preview = document.querySelectorAll('.claim-unsaved').length === 2
      && !document.querySelector('.claim-saved') && myClaims(1)[0].in === b.in;
    window._resolvers.shift().reject(new Error('Refused the replacement'));
    const failed = await attempted;
    await tick();
    const restored = !failed.ok && myClaims(1)[0].t === 61 && myClaims(1)[1].t === 62
      && window._calls.length === initial + 1 && !window._resolvers.length;
    if (!restored) return { one, preview, restored };
    const first = setClaims(1, [b, a]);
    const latest = setClaims(1, [a]);
    await tick();
    const accepted = [{ ...b, t: 64 }, { ...a, t: 65 }];
    window.onPrivateSnapshot({ claims: { [gw]: accepted }, claimsSavedAt: 66 });
    window._resolvers.shift().resolve({ ok: true, savedClaims: accepted, replacedThrough: gw, savedAt: 66 });
    await first;
    await tick();
    const held = myClaims(1).length === 1 && myClaims(1)[0].in === a.in && myClaims(1)[0].pending;
    window._resolvers.shift().reject(new Error('Refused the second change'));
    await latest;
    const latestSaved = myClaims(1).length === 2 && myClaims(1)[0].t === 64 && !myClaims(1)[0].pending;
    const clear = setClaims(1, []);
    await tick();
    const clearing = /Withdrawing/.test(document.querySelector('.claim-status')?.textContent || '');
    window._resolvers.shift().resolve({ ok: true, savedClaims: [], replacedThrough: gw, savedAt: 74 });
    await clear;
    window.onPrivateSnapshot({ claims: { [gw]: accepted }, claimsSavedAt: 66 });
    const cleared = !myClaims(1).length && !document.querySelector('.claim-status');
    window.onPrivateSnapshot({ claimsSavedAt: 74 });
    window.onPrivateSnapshot({ claims: { [gw]: [b] }, claimsSavedAt: 81 });
    const later = myClaims(1)[0]?.t === b.t;
    return { one, preview, restored, held, latestSaved, clearing, cleared, later };
  }, ids);
  chk('rollover sends one complete unstamped replacement', rollover.one);
  chk('a reordered list never keeps old saved ticks', rollover.preview);
  chk('a refused replacement leaves the carried list in order with no follow-up clear', rollover.restored);
  chk('an old echo cannot remove a newer preview', rollover.held);
  chk('a refused second edit reveals the accepted first edit', rollover.latestSaved);
  chk('a delayed snapshot cannot undo an acknowledged withdrawal', rollover.clearing && rollover.cleared);
  chk('a newer edit from another device still comes through', rollover.later);

  /* 5 — the claim flow itself waits for the league before any receipt */
  const src = fs.readFileSync(require('path').join(__dirname, '..', 'js', 'app.js'), 'utf8');
  const flow = src.slice(src.indexOf("title: 'Lodge this claim?'"), src.indexOf("title: 'Lodge this claim?'") + 900);
  // since 15 Oct 2026 the success is a toast, not a receipt sheet — the
  // order that matters is unchanged: league first, then any word of success
  chk('the Claim button awaits setClaims and shows the red sheet on failure before any success message',
    /const saved = await setClaims\(/.test(flow) && /if \(!saved\.ok\) \{ claimFailedSheet\(inP, outP, saved\.why\)/.test(flow) && flow.indexOf('claimFailedSheet(') > -1 && flow.indexOf('claimFailedSheet(') < flow.indexOf('Saved with the league'));
  chk('the red sheet exists and says NOT lodged', /function claimFailedSheet/.test(src) && /Claim NOT lodged/.test(src));

  await browser.close();
  console.log(`\n${n - fail}/${n} passed`);
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
