# The League 26/27 — working notes for Claude

Ben's real 12-man EPL fantasy league. Live at **https://theleaguehq.co.uk**
(custom domain since 13 Aug 2026; benmpolak.github.io/the-league redirects
there — on the custom domain the app serves from the ROOT path, not
/the-league/). The beta/sandbox stays at benmpolak.github.io/the-league-beta.
Vanilla JS, no build step, no framework. Firebase RTDB + Functions for the real
league; everything also runs fully offline.

## If you're working for Marc (or anyone who isn't Ben)

Read `MARC-ONBOARDING.md` before touching anything. The short version:
pushing to `main` puts it LIVE on the real site within minutes, so run
`npm run check && npm run test:offline` before every push; never touch
Firebase, deploys, or secrets; leave `functions/`, `js/sync.js` and the
waiver engine alone; Committee voice in all user-facing copy; one idea
per commit, plain-English commit messages.

The beta/sandbox site (the-league-beta) is a force-push mirror of this
repo — never a place for separate work. Mirroring is AUTOMATIC as of
13 Aug 2026 (`.github/workflows/mirror.yml`: every push to main, plus a
15-minute sweep for the data-refresh commits). Only push to it by hand
if the workflow is broken:

    git push --force https://github.com/benmpolak/the-league-beta.git main:main

## Working for Ben

- Say in one line what will be true when it's finished, then keep going until it is. Don't stop to ask about things you can settle or test yourself.
- Lose nothing, only improve. The other managers should notice nothing except things working better. Only remove code that nothing calls, and keep scripts that look unused (some are run by hand) and every branch.
- Before coming back, run `node .claude/skills/verify/look.cjs` and open the pictures it takes. It walks the demo season on a desktop and a phone. A pass means nothing broke, not that the change is good. New screen, new walk in `journeys.cjs` beside it.
- Come back once: what changed in plain English, what you checked, before and after pictures if it looks different, and one question at the end.
- Branch, then a pull request, so the emulator tests run. Merge only on his say-so. Deploying functions is a separate yes, every time.
- Never merge or deploy in the hours before a gameweek deadline, even with a yes in hand. Hold it until the deadline has passed, and say so.
- Big rewrites with nothing to show for them (splitting `js/app.js`, say) have been offered and declined. Don't start one unasked.

## Keep your context small — this repo is big

- `js/app.js` is ~16,400 lines (over 1 MB, more than one context window). NEVER
  read it top to bottom. Grep for the function you need and read a slice.
- `functions/index.js` is ~2,900 lines. Same rule.
- Do NOT read `BEN-TODO.md`, `MARC-REQUESTS.md` or anything in `docs/archive/`
  (finished round briefs and handoffs) unless Ben points you at a section.
- `git log` is mostly `fpl-bot` data-refresh commits. Use
  `git log --author=benpolak --author=Claude --author=Marc` to see real work.

Landmarks (all in app.js unless noted):

- `viewDraft` / `bindDraft` — the Draft Console (scouting floor pre-draft, live board during)
- `viewTeam` / `bindTeam` — My Team, pitch with tap-to-swap XI
- `viewTransfers` / `bindTransfers` — Trough/waivers, trade desk, history, waiver order
- `viewTable` / `h2hStandings` — league table (H2H: 3 a win; overall fantasy pts is the TIEBREAK)
- `standingsBefore` — other standings helper: `.h2h` = table Points, `.pts` = fantasy points. Do not mix them up (Marc's "+11 bracket" bug, Aug 2026)
- `bracketCard` / `playoffState` / `qfHandicap` — playoffs: GW34 handicap QFs, GW35 semis, GW36–38 three-legged final
- `viewH2H`, `viewData`, `viewCup` (Palwin Ham Cup), `viewRules`, `viewSettings`
- `engine.js` — scoring engine (shared with functions/), `sync.js` — Firebase auth + realtime, `functions/` — server-authoritative mutations
- `club-media.js` — shared Club Inbox, assistant voices and cross-round media receipts; `docs/MEDIA-CONTINUITY.md` explains the triggers and release contract
- CSS: single `css/style.css` (~1,900 lines)

## Running it locally

```
python3 -m http.server 8749   # from repo root; it's a static site
```

- `?sandbox` — separate localStorage namespace + STAGING Firebase (don't wipe others' staging data casually)
- `?sandbox&nosync` — fully local, no network: you can be any manager incl. Chairman. Best mode for testing/screenshots
- Demo season: "Try the demo" button (finished fake season, safe)
- Offline identity picker won't show itself: in console `forceIdentity = true; renderIdentity()`
- Draft start / several admin buttons use native `confirm()` — in browser automation override `window.confirm = () => true` BEFORE clicking or the tab freezes
- NEVER mutate the production Firebase league. Real league = no URL params, requires email-link sign-in (never authenticate as anyone)

## Tests

- `npm run check` — syntax pass over all entry files
- `npm run test:offline` — node, no browser (includes sim.test.js full-season sim)
- `npm run test:browser` — puppeteer smokes (demo-night.smoke.js pins QF handicaps [40,22,11,0] — full Points gap)
- `npm run test:emu` — Firebase emulator rules/functions tests
- `npm run test:offline` is not quite offline: sim, dgw, engine.parity and window-lifecycle open a browser against `localhost:8125`, so start the server first
- `test:emu` needs Java (the Firebase emulator). No Java on Ben's Mac as of 13 Nov 2026: open a pull request and let CI run it
- `.github/workflows/nightly.yml` runs the offline and browser tests against main every night, because the feed can turn a test red with no push. It is separate from test.yml on purpose: the release gate and Pages deploy only watch test.yml
- New browser smokes default to `http://localhost:8125`, the port CI serves on. 8749 is your local server only; reach it with `TEST_BASE_URL`. A smoke that defaults to 8749 passes locally, fails in CI, and the release gate then holds the new code back (11 Oct 2026, two hours of frozen data on a match day; since 6 Nov the data keeps shipping on the code already live, unless the push touches a data writer or the deploy machinery — `PINNED` in `scripts/release_gate.js`)

## League glossary (the code speaks this language)

- **The Trough** — free-agent pool. **Waivers** — blind claims, bottom of table feeds first, run 10am London every Tue & Fri (Chairman can skip one run by exception)
- **The Window Draft** — snake draft over new PL arrivals after the transfer window shuts; leftovers spill into the Trough
- **The Chairman** — Ben (commissioner, managers[0]). **The Committee** — the league's voice in copy
- **Lobus** — declared big man; klaxon when he scores. **Palwin Ham Cup** — ledger #6
- **Points vs points** — capital-P Points = H2H table points (3 a win); lowercase = fantasy points scored. The table ranks on Points; overall points is the tiebreak
- **Provisional players** — signings announced but not yet in the FPL feed, listed by hand in `data/provisional.json` (ids 900001+) so they can be drafted. Merged into the feed by `scripts/fetch_fpl.py`, so a refresh never drops them; `scripts/apply_provisional.py` applies the merge without re-fetching. Delete the entry once the real player lands and the Chairman has handed him over

## House style

- Preserve the league's tone in ALL user-facing copy — dry, in-world, Committee-voiced. Read neighbouring strings before writing new ones
- Code comments cite who asked and when ("Marc, mock night: ...") — keep doing that
- Squad limits, playoff format etc. come from the rules PDF (canon); the Rules page in-app restates it
