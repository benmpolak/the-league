/* The usage counter (Ben, 29 Nov 2026: "might be worth seeing where people
   click and spend their time on the app ... to even better understand any
   problems in ux or features").

   One small record per manager, per device, per London day: which pages were
   opened, the seconds spent on each while the app was on screen and in use,
   and taps on the controls. Written only for a signed-in manager of the real
   league. Never in the demo, the sandbox, ?nosync or emulator runs, and never
   for spectators. Write-only: the rules let a manager write their own record
   and nobody read any (database.rules.v2.json). The Chairman reads them with
   the admin CLI and scripts/usage_report.js.

   Nothing here can block, throw into or change anything the app does: it only
   listens, every path is wrapped, and a refused write switches it off for the
   rest of the visit. Tap keys never carry a player's or manager's name. */
(function () {
  'use strict';

  const IDLE_MS = 120e3;   // no touch, click, key or scroll for 2 min = not in use
  const FLUSH_MS = 180e3;  // at most one write every 3 min while on screen
  const SAVE_MS = 15e3;    // local copy, so a reload keeps the day's tally
  const MAX_VIEWS = 30;
  const MAX_TAPS = 80;

  // generic button labels worth counting by name; anything else is "other",
  // so a row button carrying a player's name never becomes a key
  const LABELS = new Set([
    'claim', 'compare', 'compare player', 'watchlist', 'the trough & waivers', 'waiver list',
    'trade desk', 'history', 'waiver order', 'save current', 'show the pitches',
    'hide the pitches', 'maybe later', 'full table', 'face the press', 'post', 'open',
    'overall', 'form', 'all', 'gk', 'df', 'mf', 'fw', 'available', 'free agents',
    'on waivers', 'everyone', 'set my lineup', 'transfers', 'matches', 'more',
    'open the club office', 'show opponent', 'hide opponent', 'open transfers', 'clear',
    'view owner', 'propose trade', 'accept', 'reject', 'withdraw', 'drop', 'sign',
    'scouting tools', 'my team', 'league table', 'table', 'dashboard', 'home',
  ]);
  const CONTROL = 'button, a, summary, select, input, textarea, label, [role="button"], [role="tab"], [data-pcard], [data-pitchview], [data-view]';

  /* ---------------- pure core (test/usage.test.js) ---------------- */

  function londonDay(ms) {
    try {
      return new Intl.DateTimeFormat('en-CA', {
        timeZone: 'Europe/London', year: 'numeric', month: '2-digit', day: '2-digit',
      }).format(new Date(ms));
    } catch {
      return new Date(ms).toISOString().slice(0, 10);
    }
  }

  function viewOf(hash) {
    const v = String(hash || '').replace(/^#/, '').split(/[?&/=]/)[0];
    if (!v) return 'dash';
    return /^[a-z][a-z0-9]{0,15}$/.test(v) ? v : 'other';
  }

  const clean = (s, max) => String(s || '').replace(/[0-9]+/g, '').replace(/[^a-zA-Z_-]/g, '').slice(0, max);

  // what was tapped, as "view:thing" — a stable id, a data handle, a generic
  // label, or "icon"/"other". Never the text of a name.
  function tapKey(view, target) {
    let el = target && target.nodeType === 1 ? target : target && target.parentElement;
    const control = el && typeof el.closest === 'function' ? el.closest(CONTROL) : null;
    if (!control) return null;
    let what;
    const data = control.dataset || {};
    if (data.view) what = 'go-' + clean(data.view, 16);
    else if (control.id && clean(control.id, 32)) what = clean(control.id, 32);
    else if ('pcard' in data) what = 'player-card';
    else if ('pitchview' in data) what = 'pitch';
    else {
      const text = String(control.textContent || '').replace(/\s+/g, ' ').trim().toLowerCase();
      const words = text.replace(/[^a-z& ]/g, '').trim();
      if (LABELS.has(words)) what = words.replace(/&/g, 'and').replace(/ /g, '-');
      else if (!/[a-z]/.test(text)) what = 'icon';
      else {
        const handle = Object.keys(data).find(k => /^[a-zA-Z]+$/.test(k));
        what = handle ? 'data-' + clean(handle, 24) : 'other';
      }
    }
    return (viewOf(view) + ':' + what).slice(0, 48);
  }

  // past the cap, new keys pool in one overflow key, which must itself fit
  // the database rule: "other" for pages, "other:other" for taps (Fable
  // check, 29 Nov 2026: a bare "other" tap key was refused, ending the day)
  function bump(map, key, by, max, overflow = 'other') {
    if (!(key in map) && Object.keys(map).length >= max) key = overflow;
    map[key] = (map[key] || 0) + by;
  }

  function formFactor(win) {
    try {
      const phone = win.matchMedia('(max-width: 700px)').matches;
      const app = win.matchMedia('(display-mode: standalone)').matches || win.navigator.standalone === true;
      return (phone ? 'phone' : 'desktop') + (app ? '-app' : '');
    } catch {
      return 'unknown';
    }
  }

  const core = { londonDay, viewOf, tapKey, bump, formFactor, LABELS };
  if (typeof window === 'undefined') {
    if (typeof module !== 'undefined') module.exports = core;
    return;
  }

  /* ---------------- in the browser ---------------- */

  try {
    if (/[?&](nosync|sandbox|demo|emu)(=|&|$)/.test(location.search)) return;
  } catch { return; }

  let dead = false;          // a refused write ends the counter for this visit
  let rec = null, day = null, mid = null;
  let view = viewOf(location.hash);
  let countedOpen = false;
  let dirty = false, lastFlush = Date.now(), lastSave = 0;
  let lastInput = Date.now();

  function deviceId() {
    try {
      let id = localStorage.getItem('tl-usage-dev');
      if (!id || !/^[a-z0-9]{10}$/.test(id)) {
        id = Array.from({ length: 10 }, () => 'abcdefghijklmnopqrstuvwxyz0123456789'[Math.floor(Math.random() * 36)]).join('');
        localStorage.setItem('tl-usage-dev', id);
      }
      return id;
    } catch {
      return null;
    }
  }
  const dev = deviceId();

  // the signed-in manager of the real league, or null. app.js owns these
  // names; reading them can throw if app.js failed to start, hence the try.
  function who() {
    try {
      /* global demoMode, membership */
      if (typeof demoMode !== 'undefined' && demoMode) return null;
      if (typeof membership === 'undefined' || !membership || membership.managerId == null) return null;
      const sync = window.WCSync;
      if (!sync || typeof sync.usage !== 'function' || !sync.auth || !sync.auth.user()) return null;
      return Number(membership.managerId);
    } catch {
      return null;
    }
  }

  const storeKey = (d, m) => `tl-usage:${d}:${m}`;

  function load(d, m) {
    try {
      const r = JSON.parse(localStorage.getItem(storeKey(d, m)) || 'null');
      if (r && r.m === m && r.v && r.o && r.k) return r;
    } catch { /* fall through to a fresh record */ }
    return null;
  }

  function save() {
    if (!rec) return;
    try {
      localStorage.setItem(storeKey(day, mid), JSON.stringify(rec));
      // keep only the last few days on the device
      for (let i = localStorage.length - 1; i >= 0; i--) {
        const k = localStorage.key(i);
        if (k && k.startsWith('tl-usage:') && k.split(':')[1] < londonDay(Date.now() - 3 * 864e5)) localStorage.removeItem(k);
      }
    } catch { /* storage full or blocked: the server copy still goes */ }
    lastSave = Date.now();
  }

  function flush() {
    if (dead || !rec || !dev || !dirty) return;
    const sync = window.WCSync;
    if (!sync || typeof sync.usage !== 'function') return;
    rec.t = Date.now();
    save();
    dirty = false;
    lastFlush = Date.now();
    try {
      Promise.resolve(sync.usage(day, dev, JSON.parse(JSON.stringify(rec)))).catch(e => {
        const code = String((e && (e.code || e.message)) || e).toLowerCase();
        if (code.includes('permission')) dead = true;
      });
    } catch {
      dead = true;
    }
  }

  function ensure(now) {
    const m = who();
    if (m == null || !Number.isFinite(m)) return null;
    const d = londonDay(now);
    if (!rec || d !== day || m !== mid) {
      if (rec && dirty) flush();
      day = d; mid = m;
      rec = load(d, m) || { m, t: 0, f: formFactor(window), v: {}, o: {}, k: {} };
      if (!countedOpen) { bump(rec.o, view, 1, MAX_VIEWS); countedOpen = true; dirty = true; }
    }
    return rec;
  }

  function tick() {
    if (dead) return;
    try {
      const now = Date.now();
      const r = ensure(now);
      if (!r) return;
      const v = viewOf(location.hash);
      if (v !== view) { view = v; bump(r.o, v, 1, MAX_VIEWS); dirty = true; }
      if (document.visibilityState === 'visible' && now - lastInput < IDLE_MS) { bump(r.v, view, 1, MAX_VIEWS); dirty = true; }
      if (dirty && now - lastSave > SAVE_MS) save();
      if (dirty && now - lastFlush > FLUSH_MS && document.visibilityState === 'visible') flush();
    } catch { /* never let the counter throw */ }
  }

  function onTap(e) {
    lastInput = Date.now();
    if (dead) return;
    try {
      const r = ensure(lastInput);
      if (!r) return;
      const key = tapKey(viewOf(location.hash), e.target);
      if (key) { bump(r.k, key, 1, MAX_TAPS, 'other:other'); dirty = true; }
    } catch { /* never let the counter throw */ }
  }

  const awake = () => { lastInput = Date.now(); };
  const opts = { capture: true, passive: true };
  try {
    document.addEventListener('click', onTap, opts);
    ['pointerdown', 'keydown', 'scroll', 'touchstart', 'wheel'].forEach(t => document.addEventListener(t, awake, opts));
    document.addEventListener('visibilitychange', () => { try { if (document.visibilityState === 'hidden') flush(); } catch { /* ignore */ } });
    window.addEventListener('pagehide', () => { try { flush(); } catch { /* ignore */ } });
    setInterval(tick, 1000);
  } catch { /* a browser without these APIs simply isn't counted */ }
})();
