# Development notes

These notes are for whoever works on soliterminal next. The README covers what
the game does for players. This file covers how the code is laid out, the
decisions behind it, the share server, where things stand and what is still
open. `CHANGELOG.md` lists what each release changed.

## Commands

```sh
npm install      # TypeScript and Node types, for type checking only
npm start        # play from source (Node 22.18+ runs the .ts files directly)
npm run check    # type check and run the tests
npm run build    # compile to dist/ for the npm package
npm run build:wasm   # rebuild src/solver.wasm from solver/ (needs Rust with the wasm32-unknown-unknown target)
npm run preview  # print one static frame
npm run peek     # show the game in progress and whether it can still be won
node scripts/solver-stats.ts --count 200 --draw 1   # how many deals the solver decides, and how fast (--js for the TypeScript search)
```

`npm publish` runs `check` and `build` first (`prepublishOnly`). The package
ships only `dist/` and the two READMEs. Nothing at runtime depends on another
package. `src/solver.wasm` is checked in, so only changing the Rust in `solver/`
needs a Rust toolchain; `build` copies it into `dist/`.

**Releasing.** Raise the version and push its tag; GitHub Actions stages it on
npm (`.github/workflows/publish.yml`), and it goes public once approved:

```sh
# add the release to CHANGELOG.md first
npm version 0.4.0 --no-git-tag-version   # package.json and package-lock.json
git commit -am "Version 0.4.0" && git tag v0.4.0
git push origin main v0.4.0
npm stage list soliterminal               # once the job is done
npm stage approve <id>                    # asks for 2FA; or approve on npmjs.com
```

The workflow uses npm's trusted publishing: npm accepts the release because it
comes from that workflow in this repository, so there is no npm token
anywhere, and the package shows where it was built (provenance). It may only
stage: nothing goes public without the maintainer's 2FA, even if GitHub is
compromised. It stops if
the tag and `package.json` disagree, and does nothing for a version already on
npm. The trusted publisher is set on npmjs.com, under the package's settings:
GitHub Actions, `dayliver/soliterminal`, `publish.yml`, permission `npm stage
publish` only. Publishing with tokens that bypass 2FA is turned off.

## Layout

| Path | What it holds |
|---|---|
| `src/core/` | The rules: cards, the seeded deck, Klondike moves (`klondike.ts`), and the solver (`solver.ts`). Pure, no I/O. |
| `src/app/` | The whole app as a pure state machine: `handleKey`, `tick` and `applyVerdict` take an `App` and return the next one, and `viewOf` turns it into a `View`. Time and new deals are passed in, so tests run without timers. Everything outside imports `index.ts`. Inside, the modules depend one way: `state` (the `App`, creating and resuming, the clock) ← `verdicts` (what the solver says, culprits, warnings, losing) ← `moves` (cards, hints, winning) ← `cursor`, `deals` (new deals, restart, the deals screen) ← `dialogs` ← `view`, `keys`. `test/app/` is split the same way. |
| `src/ui/` | Key input, the key map, the layout that draws a `View` into a screen buffer, and the diff that writes only changed cells to the terminal. |
| `src/cli.ts` | The runner. It owns the terminal, timers, files and solver workers, and feeds their results into the state machine. |
| `src/solver-client.ts`, `src/solver-worker.ts` | Solver lanes on `worker_threads`. Each lane takes one job at a time. A newer job cancels an older one, and a lane whose worker crashes or runs out of memory (1 GB cap) is replaced, its job answered as undecided. |
| `solver/`, `src/solver.wasm`, `src/solver-wasm.ts` | The solver's search in Rust, the WebAssembly built from it, and the loader that hands it to `core/solver.ts` as its engine. |
| `src/stats.ts`, `src/stats-file.ts` | Statistics as an event log, grouped into plays per deal (`dealPlays`), and the files in the state folder: the log, `share.json` and `settings.json`. |
| `src/culprit-file.ts` | The moves that lost the deal being played, shared between windows. |
| `src/saved-game.ts` | The game in progress: the deal plus the steps between positions, replayed on load. |
| `src/share.ts`, `server/` | Sharing results, and the Cloudflare Worker that receives them. |
| `scripts/` | `preview.ts`, `peek.ts` and `solver-stats.ts`, developer tools only; none is in the package. |
| `docs/` | The recorded game in the README, and `proverbs.json`, which nothing uses yet (see Open items). |

## Decisions worth knowing

**Files.** Everything lives in one state folder (`$XDG_STATE_HOME/soliterminal`
or `%LOCALAPPDATA%\soliterminal`):

- `games.jsonl` is append-only. It holds one line per event: a finished game, a
  difficulty level found later, or a batch marked as sent. Reading it folds
  the lines, and a game counts once by its id: the first finish wins. Damaged
  lines are skipped, and a write cut short never swallows the next line. Several
  windows can play at once without overwriting each other.
- `culprits/<seed>-d<draw>-r<limit>.jsonl` holds the moves that lost a deal,
  as the positions they led to, one per line, each marked proven or only
  suspected. It is append-only, so every window on the deal adds to it and
  reads the others' lines before each key. A window removes it when the deal is
  won or it moves to another deal; files a killed window left behind are
  removed by a later start after seven days. A stale file is never wrong: a
  position proven lost stays lost.
- `current.json` is the game in progress. It is one file, and the last window to
  save wins. Losing an unfinished game from another window is accepted.
- `settings.json` holds choices that outlast a game: the dim level (`b`)
  and the card animation (`v`). It is rewritten whole whenever it changes; the last window wins.
- `share.json` records where sharing stands. It is rewritten whole through a
  temporary file.
- An older `stats.json` is moved into the log once, only when there is no log
  yet. Its unfinished games are dropped, and the old file is left in place.

**The search exists twice.** `search` in `core/solver.ts` is the reference.
`solver/src/lib.rs` is the same search in Rust, compiled to WebAssembly with no
bindings generator and no dependencies: the same moves in the same order, the
same scores, the same budget checks. With the same node budget the two visit
the same positions and return the same moves, and `test/solver-wasm.test.ts`
holds them to it, so a change to one has to be made in the other. That includes
`dead`, the check that drops a position without searching it when some card can
never reach its foundation, and the pruning kept even when proving a loss: it
leaves out only moves a winnable game can do without, so `lost` stays a proof.
Everything around the search (proving a loss in three passes: a short look with
the redeal limit, most of the budget without it, the rest with it; replaying
each solution through the real rules; judging; rating) stays in TypeScript and
is shared. The engine is about six times faster and takes about 125 bytes per
position (590 MB for five million); it stops unanswered at 1 GB, and it is
dropped and started afresh after any search that grew past 64 MB, because
WebAssembly memory never shrinks. Positions are told apart by a 128-bit hash
rather than the whole key. If `solver.wasm` cannot be loaded, or a hand-built
board is larger than the engine holds (`ENGINE_LIMITS`), the TypeScript search
runs instead. The judging budgets are sized for the engine; the TypeScript
search just reaches its time limits first.

**Statistics are written only when a game ends.** A win, a proven loss, or
giving up counts as an end. A proven loss is written the moment it is proven,
under an id worked out from the play's id and the position its losing move led
to (`lossId`), so two windows proving the same loss record it once. The play
keeps its own id through going back and restarts: after a loss it counts again
from its next card moved, and a win then is recorded as well. Every record
carries that id as `play`, and `statsFor` counts plays of a deal (`dealPlays`),
not records: won with no loss is flawless, won after one is a comeback, and a
play not won breaks the streak. Records from before `play` was kept join the
play just before them when it is the same deal and not won yet. A culprit proven lost is refused as a move;
one only suspected is warned about once.

**A deal is rated once.** A random new deal is offered first (the `deal`
dialog, `offerDeal`), and the runner rates it while the offer is up
(`rateOfferIfNeeded`); the player may take it before the level comes. The
level found goes into `App.rated` and onto the record of the game played
(`applyDealLevel`), so that deal is not rated again. The first deal of a run
is offered too (`initial`): until it is taken nothing is saved or judged, and
the board behind shows the deal offered. Otherwise the background rates the
newest game without a level, won or lost. When another game of the same deal (seed, draw mode and
redeal limit) already has one, that level is copied as a `level` line instead
of searching again. Levels of wins stay local: the share payload carries
levels for losses only, as before, and never hints. Hints count one per
position version shown (`hintedVersion`), are kept through restarts, going
back and the saved game, and go on each record as `hints`. Starting another deal or a seed over a game in
progress counts as giving up, and the game asks first.

**Dimming draws every color itself.** Normally everything but the cards
follows the terminal's palette and default colors, which may be bright. At a
dim level (`makeDimTheme`) every cell gets explicit RGB (or the nearest of the
256 colors), the background pure black, scaled down from three base greys per
step. Nothing is sent to change the terminal's own colors, so a crash leaves
nothing behind. Without color the one step is faint text. The runner redraws
the whole screen when the level changes.

**Keys sit in rows of a QWERTY keyboard, with no F-keys.**

- `q` is the stock and `w` the waste. `r t y u` are the foundations and `i`
  sends a card to its foundation.
- `a s d f g h j` are the seven columns.
- `e` sits over the gap in the top row and only says so.
- Everything that is not a move is in the Esc menu.
- `x` asks before quitting. Ctrl+Q and Ctrl+C quit at once. All three keep the
  game.

**Dialogs** share one model, `DialogSpec`: a list of choices and a cancel
action.

- The arrows choose, and Enter or Space takes the choice. The first letter of a
  choice takes it at once. Esc cancels.
- Labels in each dialog must start with different letters, and a test checks
  this.
- A full screen opened from a dialog (statistics, help, the deals) goes back
  to that dialog, on the same choice, when it is left: the results after a
  win, or the menu. Taking a deal from the list goes to the board.
- The header bar turns amber (`Bg` `warning`) at `Win ?`, and whenever a move
  from the position is known to lose (`atRisk`, from the looks one move ahead,
  which take about 11 ms a position with the engine; proven-blocked culprits
  left out). When held cards have several places of which one loses, the
  margins beside the board turn amber too, so no particular place is marked.
- Some dialogs come up on their own: a loss found, the share question, the seed
  question at start. These ignore Enter, Space and letters for 700 ms, so a key
  meant for the board is not taken as the answer. Dialogs the player opens
  answer at once.

**Small rules of play:**

- The cursor stays where cards came from, on the card turned up there.
  Following the cards cost about 14% more arrow presses over the solver's
  winning lines.
- `?` gives a hint at any time, as often as asked, after one question.
- The share question comes only right after a win, before the results.

## Share server

The share server runs at `https://soliterminal-share.dayliver.workers.dev`,
and the game posts to `/v1/games` (`SHARE_URL` in `src/share.ts`). The D1
database is `soliterminal`. Its id is in `server/wrangler.toml` and is not a
secret.

| Endpoint | What it does |
|---|---|
| `POST /v1/games` | A batch: `{ v: 1, id, client, games: [...] }`, 100 to 1,000 games, each with its own `id` |
| `GET /v1/summary` | Games, wins and installations so far |

The server refuses a batch under 100 different games (400): a game repeated in
the batch counts once. It also refuses a second batch from the same
installation within a day (429), and a batch with a game outside its limits
(over 30 days on the clock, 100,000 moves or 99 redeals, or a day that is not
a date). The game never sends such a game (`sendable` in `src/share.ts`), so
one odd record cannot block every batch after it. A game sent twice is stored
once, keyed by installation and game id. Point the game at another
server with `SOLITERMINAL_SHARE_URL`.

Deploy from scratch:

```sh
cd server
npx wrangler login
npx wrangler d1 create soliterminal         # put the database_id it prints into wrangler.toml
npx wrangler d1 execute soliterminal --remote --file=schema.sql
npx wrangler deploy                         # prints the worker's URL
```

Read the data:

```sh
npx wrangler d1 execute soliterminal --remote --command \
  "SELECT draw_mode, COUNT(*), AVG(result = 'won') FROM games GROUP BY draw_mode"
npx wrangler d1 export soliterminal --remote --output=games.sql
```

## Where things stand (2026-12-29)

Version 0.3.9 is on npm. The game is complete for one player: every deal is
winnable, the header says at once when that stops being true, a lost deal can
be taken back and won as a comeback, and the statistics count deals, not tries.
The share server runs on Cloudflare, with about 400 games
at the last look. `npm run check` passes 307 tests.

The parts and how settled they are:

| Part | State |
|---|---|
| Rules and solver (`src/core/`, `solver/`) | Settled. About 5% of fresh deals stay unclear after the live and deep judges (Open items). Losing moves are proven quickly: on solver winning lines, about 11 ms per position judged, and about 13% of positions have at least one losing move. |
| State machine (`src/app/`) | Settled. Split into modules by job after the structure review. |
| Drawing (`src/ui/`) | Settled. Animation, dimming, themes, ASCII and compact modes. |
| Files (`*-file.ts`, `saved-game.ts`) | Settled. Append-only log, safe with several windows open. |
| Sharing (`share.ts`, `server/`) | Works. The data is not used for anything yet; the queries under Share server read it. |

## Structure review (2026-12-29)

A look at the whole codebase for efficiency, layering and names, after 0.3.9.

**Layering holds.** `src/core/` imports nothing outside itself. `src/ui/`
draws a `View` and does no I/O. All I/O, timers and workers are in `cli.ts`
and the `*-file.ts` modules. `src/app/` imports from `ui/` only the `View`
contract it fills, the key map and two formatting helpers, which is
acceptable for a view model.

**Efficiency holds.** Nothing heavy runs per frame. `statsFor` over the real
log of 490 records takes 0.22 ms. `atRisk` works out the next positions once
per position (a `WeakMap`). Solver work is on worker lanes, each cancelling
the job it replaces. The one known waste is the step search on each save
(Open items).

**Names mostly hold.** `*-file.ts` means "reads and writes a file". Two
exceptions: `stats-file.ts` also holds the share and settings files, and
`core/solver.ts` (the search) sits beside `solver-client.ts`,
`solver-worker.ts` and `solver-wasm.ts` (running it) in another folder.

Changed after the review:

- `preview.ts` moved from `src/` to `scripts/`, since it is a developer tool,
  not part of the game; the package no longer has to leave it out.
- `app.ts` (1,660 lines, six jobs in one file) became `src/app/`, nine
  modules of 30 to 410 lines (see Layout). Every declaration moved unchanged,
  in its old order. The imports between them were worked out with the type
  checker, and a few small helpers (`close`, `onScreen`, `leaveScreen`,
  `sameSpot`, `afterWin`, `place`, the light and animation switches) were placed so
  that no module imports one that imports it back. `test/app.test.ts` became
  `test/app/`, six files by the same jobs plus their shared `play.ts`. The 307
  tests, the built package in a pseudo-terminal, `preview` and `peek` all ran
  as before.

Proposed and not done: **grouping the root of `src/`**, with `src/files/`
for the state folder (`stats-file.ts` split into stats, share and settings)
and `src/solver/` for the client, worker and WebAssembly loader. It is
cosmetic, with nine files there, and can wait for a reason to touch them.

## Code review before release (2026-11-26)

A review for minimal, efficient code removed duplication, dead code and stale
comments without changing features. `src/` and `scripts/` went from 5,208 to
5,131 lines. No design flaw turned up.

| Was | Now |
|---|---|
| `formatTime` copied in 4 files | One export |
| Card comparison written 3 ways | `sameCard`, which also takes `undefined` |
| Pile-kind branches repeated in `maxTake`, `take`, `leadCard`, `cardAt` | `cardsIn()`; `cardAt` removed |
| Every move one step on, listed twice (`successors`, `stepBetween`) | `steps()`, with the `Step` type in the rules module |
| `samePosition` comparing by hand in 12 lines | A 2-line comparison of serialized positions |
| `exactMoves` repeating the destination order of `destinations` | `destinations(state, from, count?)`; `exactMoves` removed |
| Worker messages branching per job type in 3 places, with an `id` never checked | Job-agnostic `Lane`; `id` and `busy` removed |
| `newGame` and `playSeed` nearly the same | `startDeal`; `newGame(app, dealer, now, drawMode?)` |
| Write-through-a-temporary-file code in 2 files | Shared `writeWhole` |
| Default redeals, game id pattern and solver budget written in several places | `DEFAULT_REDEALS`, `GAME_ID`, `MAX_NODES` / `TIME_LIMIT_MS` |
| Unused `CARD_WIDTH`, `ansi.home`, color name `'border'` | Removed |
| Comments naming old keys (F9, `g`, `n`), or sitting on the wrong declaration | Fixed. The `abandon` comment now matches what the runner does. |

The review changed one behaviour. Enter on a whole column, chosen with the
arrows, no longer moves a king with nothing under it to another empty column.
That move gains nothing, and pressing the column's key twice already skipped
it. Both paths now use `destinations`, and so does the warning about held
cards. Naming the empty column with its key still makes the move, and
`test/klondike.test.ts` covers it.

The review checked its changes in four ways:

- `npm run check` passes with 238 tests, and `tsc --noUnusedLocals` finds
  nothing unused.
- A scratch script ran the real solver workers through judge, deep judge,
  finding a deal, looking one move ahead with a cancel, and rating.
- The built `dist/cli.js` ran in a pseudo-terminal, through moves, hints,
  undo, the menu, quitting and saving.
- `preview` and `peek` both ran.

## Open items

| Item | Notes |
|---|---|
| Undecided deals | Measured 2026-11-27 on fresh deals with 3 redeals. One search with the default budget (300,000 nodes, 5 s) leaves Draw 1 seeds 1-100 undecided 21% of the time (77% solved, 2% lost), the same in either engine, in 17 s for the hundred with WebAssembly against 113 s; with 2,000,000 nodes it is 14%. What the game says about a deal (the live judge, then the deep one): Draw 1 seeds 1-60 are settled live for 54 and left unclear for 2 (before the Draw 1 talon pointer left the position key, 53 and 2; before `dead` and the exact pruning, 49 and 7; before the engine, 40 and 11). Draw 1 seeds 61-160: 90 live and 5 unclear (with the pointer in the key, 84 and 5). Draw 3 seeds 1-40: 37 live and 1 unclear (before 36 and 3; before the engine, 30 and 4). What is left, measured one deal at a time with 7,000,000 nodes: some most likely cannot be won even without a redeal limit, the pruned search running out of positions after 3 to 5 million, which is a hint and more than the proof gets through (Draw 1 seeds 34, 99, 144); some can be won only by spending all three redeals, which the search finds late (67 and 85 at 2 to 5 million; without the limit, under 1 million); 27 can be won without the limit and is undecided with it. Tried and dropped: letting a king back from its foundation only when a queen or another king is there to use it; exact as far as 1,958 brute-force positions show, but no smaller search on late positions. |
| Worker crash handling | It has been checked only by scratch scripts. There is no automated test. |
| Ctrl+Q in VS Code / Cursor | Not checked whether the editor takes the key first. If it does, say in the README to use Ctrl+C there. |
| Saving by working out steps | Each save finds the step between every pair of positions (`stepBetween`). Recording the step as each move is made would remove that, but changes the shape of `App`. |
| Proverbs instead of seeds | Discussed in December: each seed picks three proverbs with its own random numbers, shown in English with Korean beside it, and others can add languages. `docs/proverbs.json` has 39 proverbs in 23 languages. Nothing reads it yet. |
| Loss dialog title | "You lost this attempt" was suggested, since a lost deal can still be won as a comeback. Not done. |
| Plays in shared data | Records carry `play` since 0.3.9, but the share payload does not send it, so the server cannot tell a comeback from a fresh win. |
| Structure | Grouping the root of `src/` (see the structure review). |
| Kept on purpose | `input.ts` passes F1-F12 through, and a test checks it. Several exports exist only for tests (`parseCard`, `reachablePositions`, `COLUMN_PITCH`, `BOARD_WIDTH`). Reading `stats.json` and version 1 save files stays for players upgrading. |
