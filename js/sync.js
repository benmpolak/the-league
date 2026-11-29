// Realtime layer — Firebase RTDB reads + Auth + server-side mutations.
// Clients can no longer write the database directly: every consequential
// change goes through the `mutate` Cloud Function (see functions/index.js),
// which derives the actor from the verified sign-in token. The one exception
// is js/usage.js's write-only tally under usage/, which nothing in the game
// reads (Ben, 29 Nov 2026). This module owns
// the Firebase SDK; app.js talks to window.WCSync only.
import { initializeApp } from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js';
import { getDatabase, ref, onValue, set, connectDatabaseEmulator } from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-database.js';
import {
  getAuth, connectAuthEmulator, onAuthStateChanged, signOut,
  isSignInWithEmailLink, signInWithEmailLink,
} from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js';
import { getFunctions, connectFunctionsEmulator, httpsCallable } from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-functions.js';

// A stale "websockets failed here once" flag makes the SDK start on the
// long-polling fallback FOREVER — which this server 503s. One old wifi blip
// bricked a browser for good (Ben, 2 Aug, two hours of forensics). Always
// clear it: websocket-first every boot; in-session fallback still works.
try { localStorage.removeItem('firebase:previous_websocket_failure'); } catch { /* storage-less contexts */ }

const app = initializeApp({
  apiKey: 'AIzaSyCe9-VZep_3_2BWRPj9TMY0OLSbT8XxPk4',
  authDomain: 'calciopoli-wc26.firebaseapp.com',
  projectId: 'calciopoli-wc26',
  appId: '1:877245883022:web:ae9ed3ee31e6fd910cdfdf',
  databaseURL: 'https://calciopoli-wc26-default-rtdb.europe-west1.firebasedatabase.app',
});
const db = getDatabase(app);
const auth = getAuth(app);
const functions = getFunctions(app, 'europe-west1');

// ?emu=host runs the whole stack against local emulators (tests only)
const params = new URLSearchParams(location.search);
if (params.has('emu')) {
  const host = params.get('emu') || '127.0.0.1';
  connectDatabaseEmulator(db, host, 9000);
  connectAuthEmulator(auth, `http://${host}:9099`, { disableWarnings: true });
  connectFunctionsEmulator(functions, host, 5001);
}

// ?sandbox → separate practice league; the real one is never touched
const LEAGUE = params.has('sandbox') ? 'the-league-sandbox' : 'the-league-2627';
const base = `v2/leagues/${LEAGUE}`;
const EMAIL_KEY = 'tl-auth-email';
// Ben, 4 Nov: this is only a completion hint. Blocked browser storage must
// not report an already-sent email or completed sign-in as a failure. Keep
// failed writes/deletions in memory so a stale saved address cannot win back.
let emailHintFallback;
const readEmailHint = () => {
  if (emailHintFallback !== undefined) return emailHintFallback;
  try { return localStorage.getItem(EMAIL_KEY); } catch { return null; }
};
const writeEmailHint = email => {
  emailHintFallback = email;
  try {
    if (email === null) localStorage.removeItem(EMAIL_KEY);
    else localStorage.setItem(EMAIL_KEY, email);
    emailHintFallback = undefined;
  } catch { /* the in-memory hint remains usable for this page */ }
};

const mutateFn = httpsCallable(functions, 'mutate');

/* ---- email-link completion (AJ's prompt-on-every-refresh, fixed 22 Aug) ----
 * A URL still carrying the one-time sign-in code — bookmarked, saved to the
 * home screen, or simply never navigated away from — used to re-arm the
 * "confirm your email" prompt on EVERY load, forever, because the code was
 * only scrubbed from the address bar after a successful sign-in. Now every
 * exit that spends or refuses the code scrubs it; the one deliberate
 * exception is the user cancelling the prompt, so they can retry within the
 * session. */
const scrub = () => history.replaceState(null, '',
  location.pathname + (LEAGUE.endsWith('sandbox') ? '?sandbox' : '') + location.hash);
// The persisted session restores ASYNCHRONOUSLY: at module load
// auth.currentUser is still null even for a signed-in device, so deciding on
// it directly would prompt exactly the people who need nothing. Await the
// first auth callback — it fires with the restored user or a definitive null.
const firstAuth = new Promise(resolve => {
  const off = onAuthStateChanged(auth, user => { off(); resolve(user); });
});

window.WCSync = {
  league: LEAGUE,
  // the one write path: server-authoritative mutation
  call: (action, data = {}) => mutateFn({ league: LEAGUE, action, data }).then(r => r.data),

  // live fast lane self-heal (GW1 night): a client that sees a live match with
  // a stale overlay asks the server for one immediate fetch-and-write. Hard
  // rate-limited server-side; app.js calls it at most once per staleness
  // episode, never in a loop. Display-only — it can never touch a score.
  liveRefresh: () => httpsCallable(functions, 'liveRefresh')({}).then(r => r.data),

  // the usage counter's one direct write (js/usage.js, Ben 29 Nov 2026): a
  // signed-in manager's own tally for the day on this device. Write-only —
  // the rules let nobody read usage/ — and nothing in the game depends on it.
  usage: (day, dev, rec) => {
    const u = auth.currentUser;
    if (!u) return Promise.resolve(false);
    return set(ref(db, `${base}/usage/${u.uid}/${day}/${dev}`), rec).then(() => true);
  },

  auth: {
    user: () => auth.currentUser,
    async sendLink(email) {
      // Firebase's default mail relay never delivers for this project, so the
      // server generates the link and emails it itself (requestSignInLink —
      // see EMAIL-FALLBACK-DESIGN.md). Same link format, same completion flow.
      const requestFn = httpsCallable(functions, 'requestSignInLink');
      await requestFn({ league: LEAGUE, email, idempotencyKey: crypto.randomUUID() });
      writeEmailHint(email);
    },
    // completes a magic-link visit; returns true if this page load was one
    async completeLink(href = location.href) {
      const ownUrl = href === location.href;
      if (!isSignInWithEmailLink(auth, href)) {
        // the paste-a-link rescue path must keep its friendly error
        if (!ownUrl) throw new Error('That doesn’t look like a sign-in link — paste the whole link from the email.');
        return false;
      }
      // a device that is already signed in needs nothing from this link —
      // scrub the leftover code (AJ's bookmarked link) and say nothing
      if (ownUrl && await firstAuth) { scrub(); return false; }
      let email = readEmailHint();
      const fromStore = !!email; // a stored email is a guess, not the user's word
      if (!email) email = prompt('Confirm your email to finish signing in:');
      if (!email) return false; // cancelled — leave the URL so a retry this session can work
      const attempt = async addr => {
        try {
          await signInWithEmailLink(auth, addr.trim(), href);
        } catch (e) {
          // a spent or expired code can never succeed — it must stop nagging
          if (ownUrl && (e?.code === 'auth/invalid-action-code' || e?.code === 'auth/expired-action-code')) scrub();
          throw e;
        }
      };
      try {
        await attempt(email);
      } catch (e) {
        // sol P2 (22 Aug): a WRONG saved email used to trap a perfectly good
        // link in a silent retry loop — the failure kept the bad key and never
        // asked again. The code may still be fine, so if the email came from
        // storage (never from the user's own typing), drop the suspect key
        // and give them one prompt to put the right address to the same link.
        // A network failure proves nothing about the key, so it is spared.
        const codeSpent = e?.code === 'auth/invalid-action-code' || e?.code === 'auth/expired-action-code';
        if (!fromStore || codeSpent || e?.code === 'auth/network-request-failed') throw e;
        writeEmailHint(null);
        const again = prompt('That saved email doesn’t match this link. Confirm the email the link was sent to:');
        if (!again) return false; // cancelled — URL stays for another go
        await attempt(again);
      }
      writeEmailHint(null);
      if (ownUrl) scrub(); // the one-time code has been spent
      return true;
    },
    signOut: () => signOut(auth),
  },
};

// public game state — same callback contract the app has always had
onValue(ref(db, `${base}/public`), snap => window.onSharedSnapshot?.(snap.val()),
  err => console.warn('[sync] read error', err));
onValue(ref(db, '.info/connected'), snap => window.onSyncConnection?.(!!snap.val()));
// server-clock correction. The draft clock must NEVER run on a device's own
// watch: one phone 40s fast was instantly "expiring" every manager the moment
// they came on the clock (test draft, 18 Aug — Marc skipped twice, then Ian).
onValue(ref(db, '.info/serverTimeOffset'), snap => { window.__serverTimeOffset = Number(snap.val()) || 0; });

// per-user private data (autolist + blind claims) and membership follow auth
// state. A Firebase onValue that errors once (token/connection race right
// after a link sign-in) is CANCELLED silently and never retries — which
// leaves someone signed in but never recognised. So an errored listener
// re-attaches itself with backoff instead of dying.
let detachers = [];
let authEpoch = 0;
function attachUserRead(user, epoch, path, deliver, label, attempt = 0) {
  const off = onValue(ref(db, path), snap => deliver(snap.val()), err => {
    console.warn(`[sync] ${label} read error`, err);
    // surface it: the identity card shows this so a stuck user can literally
    // read us the reason instead of us guessing at their console
    window._lastSyncErr = { label, code: String(err?.code || err?.message || err), t: Date.now() };
    window.onSyncReadError?.(label);
    if (epoch !== authEpoch || auth.currentUser?.uid !== user.uid) return;
    if (attempt >= 5) { console.warn(`[sync] ${label} read gave up after ${attempt + 1} tries`); return; }
    setTimeout(() => {
      if (epoch !== authEpoch || auth.currentUser?.uid !== user.uid) return;
      // refresh the token first — a stale/unpropagated token is the usual culprit
      auth.currentUser.getIdToken(true).catch(() => {}).then(() => {
        if (epoch !== authEpoch || auth.currentUser?.uid !== user.uid) return;
        detachers.push(attachUserRead(user, epoch, path, deliver, label, attempt + 1));
      });
    }, 2000 * (attempt + 1));
  });
  return off;
}
onAuthStateChanged(auth, user => {
  for (const off of detachers) off();
  detachers = [];
  authEpoch++;
  // Tell app.js that the previous identity is gone BEFORE attaching the new
  // user's reads. Their membership then arrives as the second, authoritative
  // half of startup; no stale manager can render in between.
  window.onAuthChanged?.(user ? { uid: user.uid, email: user.email } : null);
  if (user) {
    detachers.push(attachUserRead(user, authEpoch, `${base}/private/${user.uid}`,
      v => window.onPrivateSnapshot?.(v), 'private'));
    detachers.push(attachUserRead(user, authEpoch, `${base}/server/membership/${user.uid}`,
      v => window.onMembershipSnapshot?.(v), 'membership'));
  } else {
    window.onPrivateSnapshot?.(null);
    window.onMembershipSnapshot?.(null);
  }
});

// finish a magic-link sign-in if this load is one — and if it goes wrong,
// SAY so; a silent console.warn left people signed out and none the wiser
WCSync.auth.completeLink()
  .then(ok => { if (ok) window.onAuthLinkResult?.(true); })
  .catch(e => { console.warn('[auth] link', e); window.onAuthLinkResult?.(false, e); });
