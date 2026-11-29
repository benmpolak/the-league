#!/usr/bin/env node
/* The usage counter's report (Ben, 29 Nov 2026: "where people click and spend
   their time on the app"). Reads the write-only usage/ tallies js/usage.js
   leaves — which only an admin can read — and prints where the time goes.

     npx firebase-tools database:get /v2/leagues/the-league-2627/usage \
       --project calciopoli-wc26 > /tmp/usage.json
     node scripts/usage_report.js /tmp/usage.json [days]

   Reads only. Club names come from the public snapshot when it can be fetched;
   otherwise managers show by number. */
'use strict';
const fs = require('fs');

const PUBLIC = 'https://calciopoli-wc26-default-rtdb.europe-west1.firebasedatabase.app/v2/leagues/the-league-2627/public/managers.json';

// usage = { uid: { day: { dev: { m, t, f, v, o, k } } } } → plain rows and totals
function summarise(usage, { days = 0, today = new Date().toISOString().slice(0, 10) } = {}) {
  const since = days > 0 ? new Date(Date.parse(today) - (days - 1) * 864e5).toISOString().slice(0, 10) : '';
  const views = {}, taps = {}, people = {};
  const dayset = new Set();
  for (const byDay of Object.values(usage || {})) {
    for (const [day, byDev] of Object.entries(byDay || {})) {
      if (since && day < since) continue;
      for (const r of Object.values(byDev || {})) {
        if (!r || r.m == null) continue;
        dayset.add(day);
        const p = people[r.m] || (people[r.m] = { m: r.m, days: new Set(), secs: 0, forms: {}, views: {}, last: 0 });
        p.days.add(day);
        p.forms[r.f || 'unknown'] = (p.forms[r.f || 'unknown'] || 0) + 1;
        p.last = Math.max(p.last, r.t || 0);
        for (const [v, s] of Object.entries(r.v || {})) {
          const row = views[v] || (views[v] = { view: v, secs: 0, opens: 0, who: new Set() });
          row.secs += s; p.secs += s; p.views[v] = (p.views[v] || 0) + s; row.who.add(r.m);
        }
        for (const [v, n] of Object.entries(r.o || {})) {
          const row = views[v] || (views[v] = { view: v, secs: 0, opens: 0, who: new Set() });
          row.opens += n; row.who.add(r.m);
        }
        for (const [k, n] of Object.entries(r.k || {})) {
          const row = taps[k] || (taps[k] = { tap: k, n: 0, who: new Set() });
          row.n += n; row.who.add(r.m);
        }
      }
    }
  }
  const total = Object.values(views).reduce((a, r) => a + r.secs, 0);
  return {
    days: [...dayset].sort(),
    total,
    views: Object.values(views).sort((a, b) => b.secs - a.secs)
      .map(r => ({ view: r.view, mins: Math.round(r.secs / 60), share: total ? Math.round((100 * r.secs) / total) : 0, opens: r.opens, people: r.who.size })),
    taps: Object.values(taps).sort((a, b) => b.n - a.n).map(r => ({ tap: r.tap, n: r.n, people: r.who.size })),
    people: Object.values(people).sort((a, b) => b.secs - a.secs).map(p => ({
      m: p.m, days: p.days.size, mins: Math.round(p.secs / 60),
      forms: Object.entries(p.forms).sort((a, b) => b[1] - a[1]).map(([f]) => f),
      top: Object.entries(p.views).sort((a, b) => b[1] - a[1]).slice(0, 3).map(([v]) => v),
      last: p.last ? new Date(p.last).toISOString().slice(0, 16).replace('T', ' ') : '',
    })),
  };
}

function print(s, names = {}) {
  const name = m => names[m] || `manager ${m}`;
  const out = [];
  out.push(`Usage, ${s.days[0] || '-'} to ${s.days[s.days.length - 1] || '-'} (${s.days.length} days, ${Math.round(s.total / 60)} minutes in all)`, '');
  out.push('Where the time goes');
  for (const r of s.views) out.push(`  ${r.view.padEnd(12)} ${String(r.mins).padStart(5)} min  ${String(r.share).padStart(3)}%  ${String(r.opens).padStart(4)} opens  ${r.people} people`);
  out.push('', 'Who');
  for (const p of s.people) out.push(`  ${name(p.m).slice(0, 26).padEnd(26)} ${String(p.days).padStart(3)} days ${String(p.mins).padStart(5)} min  ${p.forms.join('/')}  mostly ${p.top.join(', ')}  last ${p.last}`);
  out.push('', 'Most tapped');
  for (const t of s.taps.slice(0, 40)) out.push(`  ${t.tap.padEnd(40)} ${String(t.n).padStart(5)}  ${t.people} people`);
  return out.join('\n');
}

async function main() {
  const file = process.argv[2];
  if (!file) { console.error('usage: node scripts/usage_report.js usage.json [days]'); process.exit(2); }
  const days = Number(process.argv[3]) || 0;
  const usage = JSON.parse(fs.readFileSync(file, 'utf8'));
  let names = {};
  try {
    const r = await fetch(PUBLIC);
    for (const m of (await r.json()) || []) if (m) names[m.id] = m.team;
  } catch { /* numbers will do */ }
  console.log(print(summarise(usage, { days }), names));
}

if (require.main === module) main();
module.exports = { summarise, print };
