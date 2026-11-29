/* Database rules v2, proven against the emulator:
 * deny by default; public subtree world-readable; private per-owner; server
 * membership self-only; and NO client write lands anywhere. */
'use strict';
const T = require('./testenv.js');

(async () => {
  const run = T.makeRunner('rules');
  const { chk } = run;
  const LG = 'the-league-2627';
  await T.wipe();

  const members = await T.provision(LG, [
    { managerId: 1, email: 'a@test.local', role: 'commissioner' },
    { managerId: 2, email: 'b@test.local' },
  ]);
  const tokA = await T.idTokenFor(members[1].uid);
  const tokB = await T.idTokenFor(members[2].uid);

  // seed some state with admin (bypasses rules, as the functions do)
  const db = T.initAdmin().database();
  await db.ref(`v2/leagues/${LG}/public`).set({ phase: 'season', managers: [{ id: 1, name: 'A', team: 'TA' }] });
  await db.ref(`v2/leagues/${LG}/private/${members[1].uid}/autolist`).set([101, 102]);
  await db.ref(`v2/leagues/${LG}/private/${members[2].uid}/claims/2`).set([{ in: 103, out: 104 }]);
  // Include an old recovery plan: tightening the rules must protect records
  // already written, not just plans made by the new function.
  await db.ref(`v2/leagues/${LG}/server/waiverRuns/r1`).set({
    status: 'done', plan: { consumed: { 2: { 2: [{ in: 103, out: 104 }] } } },
  });
  await db.ref('leagues/legacy-test').set({ phase: 'season', managers: [{ id: 1 }] });

  /* ---- anonymous ---- */
  chk('anon reads public', (await T.rest('GET', `v2/leagues/${LG}/public`)).status === 200);
  chk('anon CANNOT read legacy (sealed at cutover — old PIN hashes/claims stay private; sol 5.6)',
    [401, 403].includes((await T.rest('GET', 'leagues/legacy-test')).status));
  chk('anon read of private denied', (await T.rest('GET', `v2/leagues/${LG}/private/${members[1].uid}`)).status === 403 || (await T.rest('GET', `v2/leagues/${LG}/private/${members[1].uid}`)).status === 401);
  chk('anon read of whole league denied', [401, 403].includes((await T.rest('GET', `v2/leagues/${LG}`)).status));
  chk('anon read of membership denied', [401, 403].includes((await T.rest('GET', `v2/leagues/${LG}/server/membership`)).status));
  chk('anon write to public denied', [401, 403].includes((await T.rest('PUT', `v2/leagues/${LG}/public/phase`, { body: 'setup' })).status));
  chk('anon write to legacy denied', [401, 403].includes((await T.rest('PUT', 'leagues/legacy-test/phase', { body: 'setup' })).status));
  chk('anon write to random root denied', [401, 403].includes((await T.rest('PUT', 'junk', { body: { x: 1 } })).status));

  /* ---- manager A (authenticated) ---- */
  chk('A reads public', (await T.rest('GET', `v2/leagues/${LG}/public`, { token: tokA })).status === 200);
  chk('A reads own private', (await T.rest('GET', `v2/leagues/${LG}/private/${members[1].uid}`, { token: tokA })).status === 200);
  chk('A cannot read B private (blind claims stay blind)', [401, 403].includes((await T.rest('GET', `v2/leagues/${LG}/private/${members[2].uid}`, { token: tokA })).status));
  chk('A reads own membership', (await T.rest('GET', `v2/leagues/${LG}/server/membership/${members[1].uid}`, { token: tokA })).status === 200);
  chk('A cannot read B membership', [401, 403].includes((await T.rest('GET', `v2/leagues/${LG}/server/membership/${members[2].uid}`, { token: tokA })).status));
  for (const [label, token] of [['anon', null], ['commissioner', tokA], ['manager', tokB]]) {
    for (const suffix of ['', '/r1', '/r1/plan/consumed/2/2']) {
      chk(`${label} cannot read recovery ledger${suffix} (including historical claims)`,
        [401, 403].includes((await T.rest('GET', `v2/leagues/${LG}/server/waiverRuns${suffix}`, { token })).status));
    }
  }

  /* ---- no client writes, even as the commissioner's own uid ---- */
  chk('A (commissioner) cannot write public', [401, 403].includes((await T.rest('PUT', `v2/leagues/${LG}/public/phase`, { token: tokA, body: 'setup' })).status));
  chk('A cannot bypass the heckle function by writing public/heckles directly',
    [401, 403].includes((await T.rest('PUT', `v2/leagues/${LG}/public/heckles/1`, { token: tokA, body: { text: '<img src=x>', t: Date.now() } })).status));
  chk('A cannot write own private directly', [401, 403].includes((await T.rest('PUT', `v2/leagues/${LG}/private/${members[1].uid}/autolist`, { token: tokA, body: [1] })).status));
  chk('A cannot write B private', [401, 403].includes((await T.rest('PUT', `v2/leagues/${LG}/private/${members[2].uid}/autolist`, { token: tokA, body: [1] })).status));
  chk('A cannot write membership (role self-promotion)', [401, 403].includes((await T.rest('PUT', `v2/leagues/${LG}/server/membership/${members[1].uid}/role`, { token: tokA, body: 'commissioner' })).status));
  chk('B cannot write waiverRuns', [401, 403].includes((await T.rest('PUT', `v2/leagues/${LG}/server/waiverRuns/r2`, { token: tokB, body: { status: 'done' } })).status));
  chk('B cannot delete the league', [401, 403].includes((await T.rest('DELETE', `v2/leagues/${LG}`, { token: tokB })).status));

  /* ---- the usage counter (Ben, 29 Nov 2026): the one direct client write.
     A manager may write only their own day-and-device tally, in the one
     shape js/usage.js sends; nobody, not even the Chairman, can read it. ---- */
  const U = uid => `v2/leagues/${LG}/usage/${uid}`;
  const rec = (m, extra = {}) => ({ m, t: Date.now(), f: 'phone-app', v: { dash: 40, transfers: 95 }, o: { dash: 2, transfers: 1 }, k: { 'transfers:claim': 2, 'dash:player-card': 1 }, ...extra });
  const ok200 = r => r.status === 200;
  const no = r => [401, 403].includes(r.status);
  chk('B writes own usage tally', ok200(await T.rest('PUT', `${U(members[2].uid)}/2026-11-29/abc123def4`, { token: tokB, body: rec(2) })));
  chk('B overwrites own usage tally later the same day', ok200(await T.rest('PUT', `${U(members[2].uid)}/2026-11-29/abc123def4`, { token: tokB, body: rec(2, { v: { dash: 80 } }) })));
  chk('B writes a second device the same day', ok200(await T.rest('PUT', `${U(members[2].uid)}/2026-11-29/zz99yy88xx`, { token: tokB, body: rec(2, { f: 'desktop' }) })));
  chk('B cannot claim to be another manager in the tally', no(await T.rest('PUT', `${U(members[2].uid)}/2026-11-29/abc123def4`, { token: tokB, body: rec(1) })));
  chk('A cannot write B usage', no(await T.rest('PUT', `${U(members[2].uid)}/2026-11-29/abc123def4`, { token: tokA, body: rec(2) })));
  chk('anon cannot write usage', no(await T.rest('PUT', `${U(members[2].uid)}/2026-11-29/abc123def4`, { body: rec(2) })));
  const stranger = await T.initAdmin().auth().createUser({});
  const tokS = await T.idTokenFor(stranger.uid);
  chk('a signed-in stranger with no membership cannot write usage', no(await T.rest('PUT', `${U(stranger.uid)}/2026-11-29/abc123def4`, { token: tokS, body: rec(3) })));
  chk('usage day key must be a date', no(await T.rest('PUT', `${U(members[2].uid)}/tuesday/abc123def4`, { token: tokB, body: rec(2) })));
  chk('usage device key must be short lowercase', no(await T.rest('PUT', `${U(members[2].uid)}/2026-11-29/x`, { token: tokB, body: rec(2) })));
  chk('usage refuses extra fields', no(await T.rest('PUT', `${U(members[2].uid)}/2026-11-29/abc123def4`, { token: tokB, body: rec(2, { note: 'hello' }) })));
  chk('usage refuses a tap key with a name in it', no(await T.rest('PUT', `${U(members[2].uid)}/2026-11-29/abc123def4`, { token: tokB, body: rec(2, { k: { 'transfers:Vuskovic 2': 1 } }) })));
  chk('usage refuses negative seconds', no(await T.rest('PUT', `${U(members[2].uid)}/2026-11-29/abc123def4`, { token: tokB, body: rec(2, { v: { dash: -5 } }) })));
  chk('usage refuses a record without its manager', no(await T.rest('PUT', `${U(members[2].uid)}/2026-11-29/abc123def4`, { token: tokB, body: { t: Date.now(), f: 'phone' } })));
  chk('B cannot write usage anywhere above its own device record', no(await T.rest('PUT', U(members[2].uid), { token: tokB, body: { '2026-11-29': { abc123def4: rec(2) } } })));
  for (const [label, token] of [['anon', null], ['commissioner', tokA], ['owner of the tally', tokB]]) {
    chk(`${label} cannot read usage`, no(await T.rest('GET', `${U(members[2].uid)}/2026-11-29/abc123def4`, { token })));
    chk(`${label} cannot list usage`, no(await T.rest('GET', `v2/leagues/${LG}/usage`, { token })));
  }
  chk('usage opens no other write: B still cannot write public', no(await T.rest('PUT', `v2/leagues/${LG}/public/usage`, { token: tokB, body: rec(2) })));

  /* ---- admin path still works (functions/backups) ---- */
  chk('admin (owner) write works', (await T.rest('PUT', `v2/leagues/${LG}/server/waiverRuns/r2`, { owner: true, body: { status: 'done' } })).status === 200);

  run.done();
})().catch(e => { console.error(e); process.exit(1); });
