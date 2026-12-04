/* The Transfer Wire, one line a deal (Toby, 27 Nov 2026, passing on the
 * rabble: "hard to keep up with all the trades and waivers. Not as easy as
 * the last site". Marc, the same afternoon: it is in three places already).
 *
 * Both right. Every move was on the History tab, three to a phone screen.
 * Each deal is now one line — who, who in, who out, when — and a tap opens
 * the rest. Pins:
 *   - every deal on the page is one closed line naming the club and both men
 *   - a tap opens that deal and only that deal, with the positions, the squad
 *     link and the report card inside
 *   - a redraw (a live refresh) leaves an opened deal open
 *   - "Full cards" is the page exactly as it was, and the switch goes back
 *   - on a phone a line is a fraction of the height of the old card
 *
 * Usage: python3 -m http.server 8125 (repo root) then node test/wireline.smoke.js
 */
'use strict';
const puppeteer = require('puppeteer-core');
const chromePath = process.env.CHROME_BIN || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const baseUrl = process.env.TEST_BASE_URL || 'http://localhost:8125';
const sleep = ms => new Promise(r => setTimeout(r, ms));

let pass = 0, fail = 0;
const chk = (name, ok, detail = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`);
  if (ok) pass++; else fail++;
};

(async () => {
  const browser = await puppeteer.launch({ executablePath: chromePath, headless: 'new' });
  const page = await browser.newPage();
  await page.setViewport({ width: 390, height: 844, deviceScaleFactor: 1, isMobile: true, hasTouch: true });
  const pageErrors = [];
  page.on('pageerror', e => pageErrors.push(e.message));
  page.on('dialog', d => d.accept());
  await page.goto(baseUrl + '?sandbox&nosync', { waitUntil: 'networkidle2' });
  await page.waitForFunction(() => typeof state !== 'undefined' && state.managers.length === 12);

  const first = await page.evaluate(() => {
    document.querySelectorAll('.overlay').forEach(o => o.remove());
    state = buildDemoState(); state.phase = 'season';
    whoami = state.managers[0].id;
    state.view = 'transfers';
    transfersView.tab = 'history'; transfersView.histKind = ''; transfersView.histPage = 0;
    transfersView.histFull = false; transfersView.histOpen = {};
    render();
    const lines = [...document.querySelectorAll('.hist-card .hist-line')];
    const t = [...state.transfers].reverse()[0];
    return {
      moves: state.transfers.length, lines: lines.length,
      open: document.querySelectorAll('.hist-card .hist-d[open]').length,
      text: lines[0]?.textContent.replace(/\s+/g, ' ').trim() || '',
      team: teamName(t.managerId), inName: playerDisplayName(PLAYER_BY_ID[t.inId]), outName: playerDisplayName(PLAYER_BY_ID[t.outId]),
      lineH: Math.round(lines[0]?.getBoundingClientRect().height || 0),
      wide: document.documentElement.scrollWidth > window.innerWidth + 1,
      switchLabel: document.querySelector('[data-histfull]')?.textContent.trim() || '',
    };
  });
  chk('the demo ledger has moves to show', first.moves >= 3, String(first.moves));
  chk('every deal is one line', first.lines === first.moves, `${first.lines} lines, ${first.moves} moves`);
  chk('and every line starts closed', first.open === 0, String(first.open));
  chk('the line names the club, the man in and the man out',
    first.text.includes(first.team) && first.text.includes(first.inName) && first.text.includes(first.outName), first.text);
  chk('a line is a short strip on a phone, not a card', first.lineH > 0 && first.lineH <= 64, `${first.lineH}px`);
  chk('the page does not scroll sideways on a phone', !first.wide);
  chk('the switch offers the old cards', first.switchLabel === 'Full cards', first.switchLabel);

  // tap the second line
  await page.evaluate(() => document.querySelectorAll('.hist-card .hist-line')[1].click());
  await sleep(250);
  const opened = await page.evaluate(() => {
    const ds = [...document.querySelectorAll('.hist-card .hist-d')];
    const d = ds[1];
    return { open: ds.map(x => x.open), flow: !!d.querySelector('.hist-body .hist-flow .pos-badge'),
      squad: !!d.querySelector('.hist-body [data-histteam]'), rc: !!d.querySelector('.hist-body [data-rc]'),
      rcVisible: !!d.querySelector('.hist-body [data-rc]')?.offsetParent };
  });
  chk('a tap opens that deal and only that deal', opened.open.filter(Boolean).length === 1 && opened.open[1] === true, JSON.stringify(opened.open));
  chk('inside: the positions, the squad link and the report card', opened.flow && opened.squad && opened.rc && opened.rcVisible, JSON.stringify(opened));

  const rc = await page.evaluate(async () => {
    const d = document.querySelectorAll('.hist-card .hist-d')[1];
    d.querySelector('[data-rc]').click();
    await new Promise(r => setTimeout(r, 150));
    const slot = d.querySelector('[data-rcslot]');
    return { shown: slot.style.display !== 'none', text: slot.textContent.trim().length };
  });
  chk('the report card opens under its own deal', rc.shown && rc.text > 0, JSON.stringify(rc));

  const redrawn = await page.evaluate(async () => {
    render();
    await new Promise(r => setTimeout(r, 250));
    return [...document.querySelectorAll('.hist-card .hist-d')].map(x => x.open);
  });
  chk('a redraw leaves the opened deal open and the others shut', redrawn.filter(Boolean).length === 1 && redrawn[1] === true, JSON.stringify(redrawn));

  // Full cards: the page as it was
  await page.evaluate(() => document.querySelector('[data-histfull]').click());
  await sleep(250);
  const full = await page.evaluate(() => ({
    details: document.querySelectorAll('.hist-card .hist-d').length,
    rows: document.querySelectorAll('.hist-card div.hist-row').length,
    rcBtns: [...document.querySelectorAll('.hist-card div.hist-row [data-rc]')].filter(b => b.offsetParent).length,
    flows: document.querySelectorAll('.hist-card div.hist-row .hist-flow').length,
    moves: state.transfers.length,
    cardH: Math.round(document.querySelector('.hist-card div.hist-row')?.getBoundingClientRect().height || 0),
    label: document.querySelector('[data-histfull]')?.textContent.trim() || '',
  }));
  chk('Full cards is the old page: a card a deal, each with its report card button',
    full.details === 0 && full.rows === full.moves && full.rcBtns === full.moves && full.flows === full.moves, JSON.stringify(full));
  chk('a line is well under half the height of the card it replaces', first.lineH * 2 < full.cardH, `${first.lineH}px line, ${full.cardH}px card`);
  chk('and the switch now offers the lines back', full.label === 'One line each', full.label);
  await page.evaluate(() => document.querySelector('[data-histfull]').click());
  await sleep(250);
  const back = await page.evaluate(() => ({ lines: document.querySelectorAll('.hist-card .hist-line').length, moves: state.transfers.length }));
  chk('switching back gives the lines again', back.lines === back.moves, JSON.stringify(back));

  // the kind filter still works on lines
  const filtered = await page.evaluate(async () => {
    document.querySelector('[data-histkind="waiver"]').click();
    await new Promise(r => setTimeout(r, 200));
    return { lines: document.querySelectorAll('.hist-card .hist-line').length, want: state.transfers.filter(t => t.waiver && !t.trade).length };
  });
  chk('the kind filter still filters', filtered.lines === filtered.want && filtered.want > 0, JSON.stringify(filtered));

  chk('no page errors', pageErrors.length === 0, pageErrors.join(' | '));
  await browser.close();
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
