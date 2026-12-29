# Changelog

Every release is on npm as `soliterminal`. Dates are when the tag was pushed.

## 0.3.9 — 2026-12-29

- Statistics count deals, not tries. A deal lost on the way and then won
  counts once, as a **comeback**. A win with no loss is **flawless**; undo and
  hints do not spoil it. A deal not won ends the streak. The divider shows
  `won X/Y (Z%)  flawless W%`, and the statistics screen and the win dialog
  say the same.
- A restart after a loss keeps the play and its clock, so the deal stays one play.
- The header bar turns amber as soon as any move from the position is known
  to lose (a draw, a card home, anything), before a card is picked up. It does
  not say which move.

## 0.3.8 — 2026-12-28

Fixes found in a review of the whole codebase:

- The new-deal dialog: Play works while the level is still `Checking…`. On
  the first offer, Esc keeps the dialog and the third choice is Quit. The
  board behind matches the deal offered. A deal's level is reused once it is rated.
- A record of a past game matches only the same redeal limit.
- The share server checked the minimum batch on all rows, so batches with
  repeats were turned away. It now counts distinct games and checks dates properly.
  The client sends only games within sane limits.
- Moving the old `stats.json` to the log can no longer race another window.
- Old culprit files are always cleaned up. The Bun memory guard was removed.

## 0.3.7 — 2026-12-15

- The deal dialog shows a preview of the deal and its level before you play it.
- Warnings about places known to lose: `Win ⚠` and a message when held cards
  have such a place, and amber margins when they have several places.

## 0.3.6 — 2026-12-03

- The README recommends a global install and says how to update.

## 0.3.5 — 2026-12-03

- After choosing among several places, the cursor goes back to where the cards came from.

## 0.3.4 — 2026-12-03

- Moved cards glide to their new place. `v` turns this off and on, and the key bar says so.
- Fixed: a suit vanished when the card above it flew away and the card below had the same suit.

## 0.3.3 — 2026-12-03

- Enter asks where to when there is a choice. Down always chooses. A failed
  drop moves the cursor to where the cards could not go.

## 0.3.2 — 2026-12-02

- A deal once won stays won, whatever is taken back afterwards.
- Releases come from GitHub Actions with no npm token, staged until approved with 2FA.

## 0.3.1 — 2026-12-02

- Leaving statistics, help or the deals goes back to the dialog they were opened from.

## 0.3.0 — 2026-12-02

- Hints are counted, every deal is rated once, and `b` dims the screen.

## 0.2.0 — 2026-12-01

- A proven loss counts at once, and the move that lost it is blocked next time.

## 0.1.1 — 2026-11-27

- In Draw 1 the talon pointer is no longer part of a position, so the solver settles more deals.

## 0.1.0 — 2026-11-27

The first release on npm: Klondike with a built-in solver that deals only
winnable games and says the moment one no longer is. Its search runs in
WebAssembly. The release had pile-key moves, an Esc menu, hints, saved games,
a statistics log and opt-in sharing of results.
