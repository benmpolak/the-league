/* The usage counter (Ben, 29 Nov 2026), offline. Proves the pure parts of
 * js/usage.js and scripts/usage_report.js: the page a hash means, the London
 * day, that a tap key never carries a name and always fits the database
 * rule's shape, the key caps, and the report's sums. The write path and the
 * rules themselves are proved against the emulator in test/rules.test.js. */
'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const U = require('../js/usage.js');
const { summarise, print } = require('../scripts/usage_report.js');

let pass = 0, fail = 0;
const check = (name, fn) => {
  try { fn(); pass++; } catch (e) { fail++; console.log(`FAIL  ${name} — ${e.message}`); }
};

// a stand-in for a DOM element: closest() walks parents by a tiny matcher
function el(tag, { id = '', data = {}, text = '', parent = null, role = '' } = {}) {
  const node = { nodeType: 1, tagName: tag.toUpperCase(), id, dataset: data, textContent: text, parentElement: parent, role };
  node.closest = function () {
    for (let n = this; n; n = n.parentElement) {
      const t = n.tagName.toLowerCase();
      if (['button', 'a', 'summary', 'select', 'input', 'textarea', 'label'].includes(t)) return n;
      if (n.role === 'button' || n.role === 'tab') return n;
      if ('pcard' in n.dataset || 'pitchview' in n.dataset || 'view' in n.dataset) return n;
    }
    return null;
  };
  return node;
}
// the database rule for a tap key (database.rules.v2.json)
const ruleOk = k => /^[a-z][a-z0-9]*:[a-zA-Z_-]+$/.test(k) && k.length <= 48;

check('a hash names the page; empty is home; junk is "other"', () => {
  assert.strictEqual(U.viewOf('#transfers'), 'transfers');
  assert.strictEqual(U.viewOf(''), 'dash');
  assert.strictEqual(U.viewOf('#'), 'dash');
  assert.strictEqual(U.viewOf('#team?gw=3'), 'team');
  assert.strictEqual(U.viewOf('#Team'), 'other');
  assert.strictEqual(U.viewOf('#<img>'), 'other');
});

check('the day is London\'s, across both clock changes', () => {
  assert.strictEqual(U.londonDay(Date.parse('2026-06-30T23:30:00Z')), '2026-07-01'); // BST: already tomorrow
  assert.strictEqual(U.londonDay(Date.parse('2026-12-31T23:30:00Z')), '2026-12-31'); // GMT: still today
});

check('tap keys: data handles, ids and nav buttons', () => {
  assert.strictEqual(U.tapKey('team', el('img', { data: { pcard: '12' } })), 'team:player-card');
  assert.strictEqual(U.tapKey('table', el('div', { data: { pitchview: '4' } })), 'table:pitch');
  assert.strictEqual(U.tapKey('dash', el('button', { data: { view: 'transfers' }, text: 'Transfers' })), 'dash:go-transfers');
  assert.strictEqual(U.tapKey('team', el('button', { id: 'showOpp', text: 'Show opponent' })), 'team:showOpp');
  // a span inside a button counts as the button
  const btn = el('button', { id: 'gwNext', text: 'Next ›' });
  assert.strictEqual(U.tapKey('h2h', el('span', { parent: btn })), 'h2h:gwNext');
});

check('tap keys: generic labels by name, names never', () => {
  assert.strictEqual(U.tapKey('transfers', el('button', { text: ' Claim ' })), 'transfers:claim');
  assert.strictEqual(U.tapKey('transfers', el('button', { text: 'The Trough & Waivers' })), 'transfers:the-trough-and-waivers');
  assert.strictEqual(U.tapKey('transfers', el('button', { text: '👁 Watchlist' })), 'transfers:watchlist');
  assert.strictEqual(U.tapKey('transfers', el('button', { text: '👁' })), 'transfers:icon');
  assert.strictEqual(U.tapKey('transfers', el('button', { text: '🇭🇷 Vuskovic' })), 'transfers:other');
  assert.strictEqual(U.tapKey('table', el('button', { text: 'Celta Leigh-Go', data: { mid: '10' } })), 'table:data-mid');
  assert.strictEqual(U.tapKey('dash', el('div', { text: 'just a card' })), null);
});

check('every tap key fits the database rule', () => {
  const cases = [
    U.tapKey('transfers', el('button', { id: 'row-123-claim', text: 'x' })),
    U.tapKey('transfers', el('button', { id: '1234', text: 'Ollie Watkins' })),
    U.tapKey('media', el('a', { text: 'READ FULL EDITION →' })),
    U.tapKey('weird#hash', el('button', { text: 'Claim' })),
    U.tapKey('transfers', el('button', { text: 'Face the press', data: { 'x-y': '1' } })),
    U.tapKey('transfers', el('button', { id: 'a'.repeat(80), text: 'x' })),
  ];
  for (const k of cases) assert.ok(k && ruleOk(k), `bad key ${JSON.stringify(k)}`);
});

check('caps: a full map sends new keys to "other"', () => {
  const m = {};
  for (let i = 0; i < 5; i++) U.bump(m, 'k' + i, 1, 3);
  assert.deepStrictEqual(m, { k0: 1, k1: 1, k2: 1, other: 2 });
  // taps pool in a key the rule accepts, so a busy day never stops the count
  const k = {};
  for (let i = 0; i < 5; i++) U.bump(k, 'transfers:k' + 'abcde'[i], 1, 3, 'other:other');
  assert.ok(k['other:other'] === 2 && Object.keys(k).every(ruleOk), JSON.stringify(k));
});

check('form factor reads phone/desktop and installed app, and survives a bad window', () => {
  const win = (phone, app) => ({ matchMedia: q => ({ matches: q.includes('700') ? phone : app }), navigator: {} });
  assert.strictEqual(U.formFactor(win(true, true)), 'phone-app');
  assert.strictEqual(U.formFactor(win(false, false)), 'desktop');
  assert.strictEqual(U.formFactor({}), 'unknown');
});

check('the report adds up across people, devices and days', () => {
  const usage = {
    uidA: {
      '2026-11-28': { dev1: { m: 2, t: 1, f: 'phone-app', v: { dash: 120, transfers: 300 }, o: { dash: 3, transfers: 2 }, k: { 'transfers:claim': 4 } } },
      '2026-11-29': {
        dev1: { m: 2, t: 2, f: 'phone-app', v: { team: 60 }, o: { team: 1 }, k: {} },
        dev2: { m: 2, t: 3, f: 'desktop', v: { transfers: 60 }, o: { transfers: 1 }, k: { 'transfers:claim': 1 } },
      },
    },
    uidB: { '2026-11-29': { devx: { m: 8, t: 4, f: 'desktop', v: { table: 120 }, o: { table: 2 }, k: { 'table:pitch': 2 } } } },
  };
  const s = summarise(usage);
  assert.deepStrictEqual(s.days, ['2026-11-28', '2026-11-29']);
  assert.strictEqual(s.total, 660);
  assert.deepStrictEqual(s.views[0], { view: 'transfers', mins: 6, share: 55, opens: 3, people: 1 });
  assert.deepStrictEqual(s.taps[0], { tap: 'transfers:claim', n: 5, people: 1 });
  const a = s.people.find(p => p.m === 2);
  assert.strictEqual(a.days, 2);
  assert.strictEqual(a.mins, 9);
  assert.deepStrictEqual(a.forms, ['phone-app', 'desktop']);
  const last1 = summarise(usage, { days: 1, today: '2026-11-29' });
  assert.deepStrictEqual(last1.days, ['2026-11-29']);
  assert.ok(print(s, { 2: 'Chairman Mao' }).includes('Chairman Mao'));
});

check('the page loads the counter after sync, and the offline shell carries it', () => {
  const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
  assert.ok(html.indexOf('js/usage.js') > html.indexOf('js/sync.js'), 'usage.js should load after sync.js');
  const sw = fs.readFileSync(path.join(__dirname, '..', 'sw.js'), 'utf8');
  assert.ok(sw.includes("'./js/usage.js'"), 'sw.js shell should list usage.js');
});

check('the counter stays off wherever the game is not the real league', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'js', 'usage.js'), 'utf8');
  for (const flag of ['nosync', 'sandbox', 'demo', 'emu']) assert.ok(src.includes(flag), `missing off-switch for ${flag}`);
  assert.ok(/demoMode/.test(src), 'the demo entered by button must switch it off too');
});

console.log(`usage: ${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
