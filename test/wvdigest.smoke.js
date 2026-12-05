/* The waiver round, ready for the group chat (Toby, 27 Nov 2026: "hard to
 * keep up with all the trades and waivers"; Ben, 4 Dec: yes, "if done well
 * and not clunky or taking up more space").
 *
 * One small button on the Waiver Results strip the Dashboard already has. It
 * copies the round as plain lines. Pins:
 *   - the button is on the strip when claims landed, and the strip is no
 *     taller for it, on a phone or a laptop
 *   - the text says the day, the count, and one line a claim: the club, who
 *     came in, who made way, in the order the claims landed
 *   - a run where nothing landed has no button (there is nothing to pass on)
 *   - a browser that will not hand over its clipboard still gets the text
 *
 * Usage: python3 -m http.server 8125 (repo root) then node test/wvdigest.smoke.js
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
  const pageErrors = [];
  for (const [tag, vp] of [['phone', { width: 390, height: 844, deviceScaleFactor: 1, isMobile: true, hasTouch: true }], ['laptop', { width: 1280, height: 800, deviceScaleFactor: 1 }]]) {
    const page = await browser.newPage();
    await page.setViewport(vp);
    page.on('pageerror', e => pageErrors.push(e.message));
    page.on('dialog', d => d.accept());
    await page.goto(baseUrl + '?sandbox&nosync', { waitUntil: 'networkidle2' });
    await page.waitForFunction(() => typeof state !== 'undefined' && state.managers.length === 12);

    // three claims land in one run, for two clubs, in a known order
    const S = await page.evaluate(() => {
      document.querySelectorAll('.overlay').forEach(o => o.remove());
      state = buildDemoState(); state.phase = 'season'; state.transfers = [];
      whoami = state.managers[0].id;
      const tgw = transferGw(), run = Date.now() - 3600e3;
      const owned = new Set(state.managers.flatMap(m => squadAt(m.id, tgw).map(p => p.id)));
      const free = pos => { const p = PLAYERS.find(x => x.pos === pos && !owned.has(x.id)); owned.add(p.id); return p; };
      const want = [];
      [[state.managers[3].id, 'MF'], [state.managers[5].id, 'DF'], [state.managers[3].id, 'FW']].forEach(([mid, pos], k) => {
        const out = squadAt(mid, tgw).filter(p => p.pos === pos)[k === 2 ? 0 : 0], inn = free(pos);
        state.transfers.push({ managerId: mid, outId: out.id, inId: inn.id, gw: tgw, n: k + 1, t: run, waiver: true });
        want.push({ team: teamName(mid), inn: playerDisplayName(inn), out: playerDisplayName(out) });
      });
      state.waiverMeta = { ...(state.waiverMeta || {}), lastRun: run };
      window.__copied = null;
      Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: t => { window.__copied = t; return Promise.resolve(); } } });
      state.view = 'dash'; render();
      const strip = document.querySelector('.business-run'), btn = strip?.querySelector('[data-wvcopy]');
      const h = strip ? Math.round(strip.getBoundingClientRect().height) : 0;
      if (btn) btn.style.display = 'none';
      const bare = strip ? Math.round(strip.getBoundingClientRect().height) : 0;
      if (btn) btn.style.display = '';
      return { want, strip: !!strip, btn: !!btn, h, bare, label: btn?.getAttribute('aria-label') || '', sideways: document.documentElement.scrollWidth > innerWidth + 1,
        text: (strip?.textContent || '').replace(/\s+/g, ' ').trim() };
    });
    chk(`${tag}: the strip is there with three claims landed`, S.strip && /3 CLAIMS LANDED/.test(S.text), S.text);
    chk(`${tag}: it carries the copy button, named for a reader`, S.btn && /group chat/.test(S.label), S.label);
    chk(`${tag}: and is no taller for it`, S.h > 0 && S.h === S.bare, `${S.h}px with, ${S.bare}px without`);
    chk(`${tag}: no sideways scroll`, !S.sideways);

    const copied = await page.evaluate(async () => { document.querySelector('[data-wvcopy]').click(); await new Promise(r => setTimeout(r, 150)); return window.__copied; });
    const lines = String(copied || '').split('\n');
    chk(`${tag}: the first line says what it is, the day and the count`, /^WAIVER RESULTS — \w{3},? \d{1,2} \w{3} — 3 claims landed$/.test(lines[0]), lines[0]);
    const body = lines.filter(l => / for /.test(l));
    chk(`${tag}: one line a claim: the club, who came in, who made way`,
      body.length === 3 && S.want.every((w, k) => body[k] === `${w.team}: ${w.inn} for ${w.out}`), JSON.stringify(body));
    chk(`${tag}: plain text only: nothing a chat would mangle`, !/[<>]|&amp;|&#/.test(copied || ''), copied);
    chk(`${tag}: and it says where the rest is`, /theleaguehq\.co\.uk/.test(lines[lines.length - 1]), lines[lines.length - 1]);

    if (tag === 'phone') {
      // a browser that refuses the clipboard hands the text over another way
      const fallback = await page.evaluate(async () => {
        Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: () => Promise.reject(new Error('no')) } });
        let shown = null; window.prompt = (m, t) => { shown = t; return null; };
        document.querySelector('[data-wvcopy]').click(); await new Promise(r => setTimeout(r, 150));
        return shown;
      });
      chk('a refused clipboard still gets the text', fallback === copied && !!fallback);
      // a run where nothing landed
      const nil = await page.evaluate(() => {
        state.transfers = []; state.waiverMeta = { ...(state.waiverMeta || {}), lastRun: Date.now() - 3600e3 };
        render();
        const strip = document.querySelector('.business-run');
        return { strip: !!strip, text: (strip?.textContent || '').replace(/\s+/g, ' ').trim(), btn: !!strip?.querySelector('[data-wvcopy]') };
      });
      chk('nothing landed: the strip says so and offers nothing to copy', !nil.strip || (/NO CLAIMS LANDED/.test(nil.text) && !nil.btn), JSON.stringify(nil));
    }
    await page.close();
  }
  chk('no page errors', pageErrors.length === 0, pageErrors.join(' | '));
  await browser.close();
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
