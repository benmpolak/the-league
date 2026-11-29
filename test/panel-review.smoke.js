'use strict';
/* The panel review fixes (Toby, Marc, Wilko, Lee, 29 Nov 2026), pinned on a
 * phone and a laptop in the demo season:
 *   - the Trough says Claim when the buttons do, and never "0 players"
 *   - a man already claimed reads "Claimed #1"
 *   - More is not lit on Home
 *   - a bare server fault reads as words; the league's refusals pass through
 *   - Rules explain Points and points and the Trough; the table caption too
 *   - the table's tap-a-club panel fits a phone
 *   - what's new since the last visit: the line in Needs your attention, NEW
 *     tags and counts on the Wire and in History
 *   - phone Trough: squad folded, one help line, no waiver line per row;
 *     desktop Trough unchanged
 *   - the who-makes-way sheet says why each greyed man can't go
 *   - Media opens with the edition */
const puppeteer = require('puppeteer-core');

const BASE = process.env.TEST_BASE_URL || 'http://localhost:8125';
let pass = 0, fail = 0;
const chk = (name, ok, detail = '') => {
  if (ok) pass++; else { fail++; console.log(`FAIL  ${name}${detail ? ' — ' + detail : ''}`); }
};
const sleep = ms => new Promise(r => setTimeout(r, ms));

(async () => {
  const browser = await puppeteer.launch({ executablePath: process.env.CHROME_BIN || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: 'new' });
  try {
    for (const [label, vp] of [
      ['phone', { width: 390, height: 844, isMobile: true, hasTouch: true, deviceScaleFactor: 1 }],
      ['desktop', { width: 1440, height: 900 }],
    ]) {
      const ctx = await browser.createBrowserContext();
      const page = await ctx.newPage();
      const errors = [];
      page.on('pageerror', e => errors.push(e.message));
      await page.setViewport(vp);
      await page.goto(BASE + '/?nosync&demo', { waitUntil: 'networkidle2' });
      await page.waitForFunction(() => typeof demoMode !== 'undefined' && demoMode && state.phase === 'season' && state.transfers.length > 0, { timeout: 20000 });
      await page.evaluate(() => { window.confirm = () => true; window.__autoConfirm = false; });
      await sleep(800);

      // what's new since you last looked: a visit three hours ago, then back
      await page.evaluate(() => { const x = Date.now() - 3 * 3600e3; seenSince = x; localStorage.setItem('tl2627-seen', JSON.stringify({ since: x, last: x })); });
      await page.reload({ waitUntil: 'networkidle2' });
      await page.waitForFunction(() => typeof demoMode !== 'undefined' && demoMode && state.phase === 'season' && state.transfers.length > 0, { timeout: 20000 });
      await page.evaluate(() => { window.confirm = () => true; });
      await sleep(800);
      const fresh = await page.evaluate(() => ({
        nudge: (document.querySelector('.since-nudge')?.textContent || '').replace(/\s+/g, ' '),
        wireNew: document.querySelectorAll('.business-card .business-row.is-new').length,
        expected: state.transfers.filter(t => +t.t > seenSince).length,
        // the mark carries NEW; nothing is added to the name line
        markWord: (() => { const m = document.querySelector('.business-card .is-new > .business-mark'); return m ? getComputedStyle(m, '::after').content : ''; })(),
        inNameLine: document.querySelectorAll('.business-card .business-who .tag').length - document.querySelectorAll('.business-card .business-row').length,
      }));
      chk(`${label}: NEW sits on the deal's mark, not in the name line`, fresh.markWord === '"NEW"' && fresh.inNameLine === 0, JSON.stringify(fresh));
      chk(`${label}: Needs your attention says what's new since the last visit`, /SINCE/.test(fresh.nudge) && /\d+ (deal|trade)/.test(fresh.nudge), JSON.stringify(fresh));
      chk(`${label}: the Wire marks the new deals`, fresh.expected > 0 && fresh.wireNew > 0, JSON.stringify(fresh));

      const home = await page.evaluate(() => ({ view: state.view, moreLit: !!document.querySelector('.nav-more.active') }));
      chk(`${label}: More is not lit on Home`, home.view === 'dash' && !home.moreLit, JSON.stringify(home));

      // a two-club trade on the Wire: "with <club>" on its own line, the
      // club that did the deal keeps its whole name
      const trade = await page.evaluate(async () => {
        const tr = state.transfers.find(t => t.trade);
        if (!tr) return { skipped: true };
        const other = state.managers.find(m => m.id !== tr.managerId && /Champagne/.test(m.team))?.id ?? state.managers.find(m => m.id !== tr.managerId).id;
        tr.trade = 'tSmoke';
        state.trades = [...(state.trades || []), { id: 'tSmoke', from: tr.managerId, to: other, status: 'done', give: [], get: [] }];
        render();
        await new Promise(r => setTimeout(r, 400));
        const w = document.querySelector('.business-card .business-with');
        const row = w && w.closest('.business-row');
        const b = row && row.querySelector('.business-who b');
        return { withText: w && w.textContent, whole: b ? b.scrollWidth <= b.clientWidth + 1 : false, own: w ? w.parentElement.classList.contains('business-main') : false };
      });
      chk(`${label}: a trade on the Wire says who with, and keeps the dealing club's name`, trade.skipped || (/^with /.test(trade.withText || '') && trade.whole && trade.own), JSON.stringify(trade));

      const errs = await page.evaluate(() => [
        serverErrorText({ code: 'functions/internal', message: 'internal' }),
        serverErrorText({ code: 'functions/unavailable', message: 'unavailable' }),
        serverErrorText({ code: 'functions/failed-precondition', message: 'Lineup is locked for this gameweek' }),
        serverErrorText({}),
        serverErrorText({ code: 'functions/aborted', message: 'the box moved — try again' }),
        serverErrorText({ code: 'functions/resource-exhausted', message: 'one post every five seconds — let it land' }),
      ]);
      chk(`${label}: refusals sent as aborted or resource-exhausted keep their words`, errs[4] === 'the box moved — try again' && errs[5] === 'one post every five seconds — let it land', JSON.stringify(errs));
      chk(`${label}: a bare server fault reads as words`, /didn.t answer/.test(errs[0]) && /didn.t answer/.test(errs[1]), JSON.stringify(errs));
      chk(`${label}: the league's own refusal passes through untouched`, errs[2] === 'Lineup is locked for this gameweek' && /did not save/.test(errs[3]), JSON.stringify(errs));

      // the Trough: the words follow the buttons, the count is never a lie
      await page.evaluate(() => { state.view = 'transfers'; transfersView.tab = 'trough'; render(); });
      await sleep(900);
      const trough = await page.evaluate(() => {
        const buttons = [...document.querySelectorAll('button[data-trin]')].map(b => b.textContent.trim());
        const help = [...document.querySelectorAll('p, div.muted')].map(e => e.textContent).filter(t => /tap .*(Sign|Claim) on the man/i.test(t));
        return { buttons: buttons.slice(0, 8), anySign: buttons.includes('Sign'), help, ph: document.getElementById('trSearch')?.placeholder || '' };
      });
      chk(`${label}: the search box never says "0 players sniffing about"`, trough.ph && !/— 0 players/.test(trough.ph), trough.ph);
      chk(`${label}: the help says Claim when every button does`, trough.anySign || (trough.help.length > 0 && trough.help.every(t => !/tap (<b>)?Sign/i.test(t) && /Claim/.test(t))), JSON.stringify(trough));
      const layout = await page.evaluate(() => {
        const lh = document.querySelector('.trough-help-long');
        const fold = document.getElementById('trMyPitch');
        return {
          longHelp: lh ? getComputedStyle(lh).display : 'absent',
          fold: !!fold, foldOpen: fold ? fold.open : null,
          pitch: !!document.querySelector('.mu-pitch'),
          banner: /every free agent is on waivers/i.test(document.body.innerText),
          rowsRepeat: [...document.querySelectorAll('.pool-table tbody tr')].filter(r => /on waivers ·/.test(r.textContent)).length,
        };
      });
      if (label === 'phone') chk('phone: the Trough squad folds and the long help goes', layout.fold && layout.foldOpen === false && layout.longHelp === 'none', JSON.stringify(layout));
      else chk('desktop: the Trough pitch and the full help are unchanged', layout.pitch && !layout.fold && layout.longHelp !== 'none' && layout.longHelp !== 'absent', JSON.stringify(layout));
      chk(`${label}: the waiver line isn't on every row when the banner says it`, !layout.banner || layout.rowsRepeat === 0, JSON.stringify(layout));
      // thrown open or closed by the Chairman, the banner doesn't say it, so
      // either the rows or the line above the list must
      const ruled = await page.evaluate(async () => {
        const out = {};
        for (const ctl of ['open', 'closed']) {
          state.waiverMeta = { ...(state.waiverMeta || {}), control: ctl };
          render();
          await new Promise(r => setTimeout(r, 300));
          const rows = [...document.querySelectorAll('.pool-table tbody tr')];
          const waivRows = rows.filter(r => r.querySelector('button[data-trin][data-waiv="1"]'));
          const said = waivRows.length === 0 || waivRows.every(r => /on waivers/.test(r.textContent))
            || [...document.querySelectorAll('div.muted')].some(d => /Everyone here is on waivers/.test(d.textContent))
            || /every free agent is on waivers/i.test(document.body.innerText);
          out[ctl] = { waivRows: waivRows.length, said };
        }
        state.waiverMeta = { ...(state.waiverMeta || {}), control: 'auto' };
        render();
        return out;
      });
      chk(`${label}: with the Chairman's hand on the Trough, waiver men still say so`, Object.values(ruled).every(x => x.said), JSON.stringify(ruled));
      if (label === 'phone') {
        const fold = await page.evaluate(async () => {
          const d = document.getElementById('trMyPitch');
          if (!d) return { none: true };
          d.open = true;
          await new Promise(r => setTimeout(r, 200));
          const row = d.querySelector('[data-trout]');
          row.click();
          await new Promise(r => setTimeout(r, 200));
          const note = d.querySelector('summary > .muted').textContent;
          row.click(); // put him back
          return { note, name: PLAYER_BY_ID[+row.dataset.trout]?.name };
        });
        chk('phone: the folded squad names the man making way', fold.none || fold.note === `${fold.name} making way`, JSON.stringify(fold));
      }

      // lodge one claim and his row reads his place on the list
      const claimed = await page.evaluate(async () => {
        const b = [...document.querySelectorAll('button[data-trin]')].find(x => !x.classList.contains('dim') && /^Claim$/.test(x.textContent.trim()));
        if (!b) return { skipped: true };
        const pid = b.dataset.trin;
        b.click();
        await new Promise(r => setTimeout(r, 700));
        const dims = [...document.querySelectorAll('#outPickSheet button.dim')].map(x => x.querySelector('.out-why')?.textContent.trim() || '');
        window.__dims = dims;
        const out = document.querySelector('#outPickSheet button[data-outpick]:not(.dim)');
        if (!out) return { noOut: true, dims };
        out.click();
        await new Promise(r => setTimeout(r, 700));
        document.getElementById('cfYes')?.click();
        await new Promise(r => setTimeout(r, 1200));
        const row = document.querySelector(`button[data-trin="${pid}"]`);
        return { label: row && row.textContent.trim(), dims: window.__dims };
      });
      chk(`${label}: a claimed man's row reads "Claimed #1"`, claimed.skipped || claimed.label === 'Claimed #1', JSON.stringify(claimed));
      chk(`${label}: every greyed man in the who-makes-way sheet says why`, claimed.skipped || (claimed.dims || []).every(d => d.length > 0), JSON.stringify(claimed.dims));

      // History counts and marks what's new
      await page.evaluate(() => { state.view = 'transfers'; transfersView.tab = 'history'; render(); });
      await sleep(600);
      const hist = await page.evaluate(() => ({
        head: (document.querySelector('.hist-card .business-head')?.textContent || '').replace(/\s+/g, ' '),
        tags: document.querySelectorAll('.hist-card .hist-row.is-new').length,
      }));
      chk(`${label}: History counts and marks what's new`, /NEW SINCE/.test(hist.head) && hist.tags > 0, JSON.stringify(hist));

      // Media leads with the paper, the feed below
      await page.evaluate(() => { state.view = 'media'; render(); });
      await sleep(700);
      const media = await page.evaluate(() => {
        const top = el => el ? el.getBoundingClientRect().top + scrollY : null;
        return { edition: top(document.getElementById('progRead')), feed: top(document.querySelector('.ch-room-inline')), mastheads: document.querySelectorAll('.ch-wordmark').length };
      });
      chk(`${label}: Media opens with the edition above the feed`, media.edition != null && media.feed != null && media.edition < media.feed, JSON.stringify(media));
      chk(`${label}: Media prints its masthead once`, media.mastheads === 1, JSON.stringify(media));

      // Rules and the table say what Points and points are
      await page.evaluate(() => { state.view = 'rules'; render(); });
      await sleep(500);
      const rules = await page.evaluate(() => document.body.innerText);
      chk(`${label}: Rules explain Points and points`, /Points and points/.test(rules) && /tiebreak/.test(rules), '');
      chk(`${label}: Rules say what the Trough is, once`, (rules.match(/every Premier League player nobody owns/g) || []).length === 1, '');
      await page.evaluate(() => { state.view = 'table'; render(); });
      await sleep(600);
      const caption = await page.evaluate(() => [...document.querySelectorAll('p.muted')].map(p => p.textContent).find(t => /Tap a row for where/.test(t)) || '');
      chk(`${label}: the table caption says what Pts and Ovr are`, /Pts is table Points/.test(caption) && /Ovr is points scored/.test(caption), caption);

      if (label === 'phone') {
        const panel = await page.evaluate(async () => {
          document.querySelector('tr[data-mgr-row]').click();
          await new Promise(r => setTimeout(r, 500));
          const td = document.querySelector('.bd-tr:not([style*="none"]) td');
          const wrap = td.closest('div[style*="overflow"]').getBoundingClientRect();
          const over = [...td.children].map(k => { const r = k.getBoundingClientRect(); return Math.round(r.right - wrap.right); });
          const cut = [...td.querySelectorAll('.squad-row > span:not([class]):not([style])')].filter(s => s.scrollWidth > s.clientWidth + 1).map(s => s.textContent);
          // the Draft board and Season Ledger share .bd-tr and must keep their own layout
          const t = document.createElement('table');
          t.innerHTML = '<tr class="bd-tr" id="db-x"><td><div>x</div></td></tr><tr class="bd-tr" id="sq-x"><td><div>x</div></td></tr>';
          document.body.appendChild(t);
          const others = [...t.querySelectorAll('td > div')].map(d => getComputedStyle(d).position);
          t.remove();
          return { over, cut, others };
        });
        chk('phone: the table\'s club panel fits the screen', panel.over.length > 0 && panel.over.every(d => d <= 1), JSON.stringify(panel));
        chk('phone: player names in the club panel stay whole', panel.cut.length === 0, JSON.stringify(panel.cut));
        chk('phone: the Draft board and Season Ledger panels are left alone', panel.others.every(p => p === 'static'), JSON.stringify(panel.others));
      }

      chk(`${label}: no page errors`, errors.length === 0, errors.join(' | '));
      await ctx.close();
    }
  } finally {
    await browser.close();
  }
  console.log(`[panel-review] ${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
