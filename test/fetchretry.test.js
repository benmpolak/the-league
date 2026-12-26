/* The FPL refresh waits out a brief refusal instead of going red.
 *
 * 23 Nov to 13 Dec 2026: four refreshes failed on a single 403 from FPL, and
 * the next run went straight through every time. What is pinned: a refusal
 * that clears is absorbed, one that does not still fails the run, and the
 * waiting is over before the next five-minute refresh would cancel it.
 *
 * Drives the real python with a fake network and clock. Node only.
 * Usage: node test/fetchretry.test.js
 */
'use strict';
const { execFileSync } = require('child_process');
const path = require('path');

let pass = 0, fail = 0;
const chk = (name, ok, detail = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`);
  if (ok) pass++; else fail++;
};

// `codes` is what FPL answers, in order; 200 is a good reply
function run(codes) {
  const py = `
import sys, io, json, urllib.error
sys.path.insert(0, ${JSON.stringify(path.resolve(__dirname, '..', 'scripts'))})
sys.dont_write_bytecode = True
import fetch_fpl
codes = ${JSON.stringify(codes)}
slept, asked = [], []
def fake_open(req, timeout=None):
    code = codes[len(asked)]
    asked.append(code)
    if code != 200:
        raise urllib.error.HTTPError(req.full_url, code, 'no', {}, None)
    return io.BytesIO(b'{"ok": true}')
fetch_fpl.urllib.request.urlopen = fake_open
fetch_fpl.time.sleep = slept.append
try:
    got = fetch_fpl.get('https://example.test/feed')
except urllib.error.HTTPError as e:
    got = e.code
print(json.dumps({'got': got, 'asked': len(asked), 'slept': slept}))
`;
  return JSON.parse(execFileSync('python3', ['-c', py], { encoding: 'utf-8' }).trim().split('\n').pop());
}

const first = run([200]);
chk('a good first answer is used at once', first.got.ok === true && first.asked === 1 && first.slept.length === 0, JSON.stringify(first));
const blip = run([403, 403, 200]);
chk('a refusal that clears is waited out', blip.got.ok === true && blip.asked === 3, JSON.stringify(blip));
const down = run([503, 503, 503, 503, 200]);
chk('a feed that stays down still fails the run', down.got === 503 && down.asked === 4, JSON.stringify(down));
const total = down.slept.reduce((a, b) => a + b, 0);
chk('it waits at least a minute, and is done well before the next refresh', total >= 60 && total <= 120, `${total}s`);

/* GW14 and GW17, Dec 2026: 503 for the round that had just opened, for half an
   hour after the deadline. Harmless before the first kickoff, and only then. */
function live(code, { now = '2026-12-26T11:15:00+00:00', kickoffs = ['2026-12-26T12:30:00Z', '2026-12-26T15:00:00Z'], started = false, finished = false } = {}) {
  const py = `
import sys, json, datetime as dt, urllib.error
sys.path.insert(0, ${JSON.stringify(path.resolve(__dirname, '..', 'scripts'))})
sys.dont_write_bytecode = True
import fetch_fpl
def fake_open(req, timeout=None):
    raise urllib.error.HTTPError(req.full_url, ${code}, 'no', {}, None)
fetch_fpl.urllib.request.urlopen = fake_open
fetch_fpl.time.sleep = lambda s: None
o = json.loads(${JSON.stringify(JSON.stringify({ kickoffs, started, finished }))})
fx = [{'event': 17, 'kickoff_time': k, 'started': o['started']} for k in o['kickoffs']]
fx.append({'event': 16, 'kickoff_time': '2026-12-19T12:30:00Z', 'started': True})
try:
    got = fetch_fpl.round_live({'id': 17, 'finished': o['finished']}, fx, dt.datetime.fromisoformat('${now}'))
except urllib.error.HTTPError as e:
    got = e.code
print(json.dumps(got))
`;
  return JSON.parse(execFileSync('python3', ['-c', py], { encoding: 'utf-8' }).trim().split('\n').pop());
}
const empty = got => Array.isArray(got.elements) && got.elements.length === 0;
chk('after the deadline and before a kickoff, a 503 is an open round with no stats', empty(live(503)), JSON.stringify(live(503)));
chk('once the first match has kicked off, the same 503 fails the run', live(503, { now: '2026-12-26T12:31:00+00:00' }) === 503);
chk('a match the feed says has started fails it too, whatever the clock says', live(503, { started: true }) === 503);
chk('a finished round is never blanked', live(503, { finished: true }) === 503);
chk('a round with no fixtures, or one undated, is not assumed unplayed', live(503, { kickoffs: [] }) === 503 && live(503, { kickoffs: ['2026-12-26T12:30:00Z', null] }) === 503);
chk('a refusal (403) before kickoff still fails: that is not the round opening', live(403) === 403);

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
