/**
 * The arrow keys: moving the cursor round the board, and choosing among
 * the places offered for held cards.
 */
import { maxTake, pile, type PileId, samePile, TABLEAU_COLUMNS } from '../core/klondike.ts';
import type { CursorSpot } from '../ui/layout.ts';
import { type App, sameSpot, say } from './state.ts';
import { liveTargets, runName } from './moves.ts';

const STOCK = { kind: 'stock' } as const;

/** The top row, left to right: stock, waste, then the foundations over columns 4 to 7. */
const TOP_ROW: CursorSpot[] = [STOCK, pile.waste, ...Array.from({ length: 4 }, (_, i) => pile.foundation(i))];
/** What is straight above each column. Nothing is above column 3, so it goes to the waste, the nearest. */
const ABOVE: CursorSpot[] = [STOCK, pile.waste, pile.waste, ...TOP_ROW.slice(2)];
/** The column straight below each place in the top row. */
const BELOW = [0, 1, 3, 4, 5, 6];

/**
 * Left and right stay on their row and go round it: the seven columns, or
 * the stock, the waste and the four foundations. Only up and down change rows.
 */
export function cursorSideways(app: App, step: 1 | -1): App {
  const c = app.cursor;
  if (c.kind === 'tableau') return { ...app, cursor: pile.tableau((c.index + step + TABLEAU_COLUMNS) % TABLEAU_COLUMNS) };
  const n = TOP_ROW.length;
  const i = TOP_ROW.findIndex((p) => sameSpot(p, c));
  return { ...app, cursor: TOP_ROW[(i + step + n) % n]! };
}

/**
 * Up goes to whatever is straight above, as on the board. With cards chosen
 * in a column it first walks the choice back up the run, a card at a time;
 * past its first card it leaves the column.
 */
export function cursorUp(app: App): App {
  const c = app.cursor;
  if (c.kind !== 'tableau') return app;
  const max = maxTake(app.game, c);
  if (app.selected !== undefined && app.selected < max) return choose(app, c, app.selected + 1);
  return { ...app, cursor: ABOVE[c.index]!, selected: undefined };
}

/** Says which cards are chosen, as down and up move through a run. */
function choose(app: App, from: PileId, n: number): App {
  return { ...app, selected: n, message: `${runName(app, from, n)}: space picks ${n === 1 ? 'it' : 'them'} up.` };
}

/**
 * Down in a column chooses cards down its run: first the whole run, from its
 * top card, then one card fewer each time. From the top row it goes to the
 * column below, or back to the one the cursor came up from, cards in hand and
 * all. In a column with cards in hand it puts them back and starts choosing
 * there, from as many as were held: down in a column always chooses. Places
 * offered for the hand are let go of the same way, from where the cards came.
 */
export function cursorDown(app: App): App {
  const held = app.held;
  const letGo = (a: App): App => ({ ...a, held: undefined, targets: undefined, selected: undefined });
  if (held && liveTargets(app)) {
    const back = letGo({ ...app, cursor: held.from });
    return held.from.kind === 'tableau' ? chooseAfresh(back, held.from, held.count) : cursorDown({ ...back, message: 'Put back.' });
  }
  const c = app.cursor;
  if (c.kind === 'tableau') {
    if (held) return chooseAfresh(letGo(app), c, samePile(held.from, c) ? held.count : undefined);
    const max = maxTake(app.game, c);
    if (max <= 1) return app;
    return choose(app, c, app.selected === undefined ? max : Math.max(1, app.selected - 1));
  }
  const back = app.cameFrom !== undefined && sameSpot(ABOVE[app.cameFrom]!, c) ? app.cameFrom : undefined;
  const index = back ?? BELOW[TOP_ROW.findIndex((p) => sameSpot(p, c))]!;
  return { ...app, cursor: pile.tableau(index) };
}

/** Starts choosing in a column just let go of: from `count` cards, or the whole run. */
function chooseAfresh(app: App, col: PileId, count?: number): App {
  const max = maxTake(app.game, col);
  if (max <= 1) return say(app, max === 1 ? 'Put back. One card here: nothing to choose.' : 'Put back.');
  return choose(app, col, Math.min(count ?? max, max));
}

/**
 * Remembers the column whenever the cursor goes from it to the top row,
 * however it got there. Chosen cards are let go once the cursor or the
 * position changes, unless the key chose them afresh.
 */
export function trackColumn(before: App, after: App): App {
  let next = after;
  // Putting cards back to choose among them (down with cards in hand) chooses afresh, like any choosing key.
  const fresh = before.held !== undefined && after.held === undefined && after.selected !== undefined;
  const moved = !fresh && (!sameSpot(before.cursor, after.cursor) || before.version !== after.version || after.held !== undefined);
  if (moved && after.selected !== undefined && after.selected === before.selected) next = { ...next, selected: undefined };
  if (next.cursor.kind === 'tableau') return next.cameFrom === undefined ? next : { ...next, cameFrom: undefined };
  if (before.cursor.kind === 'tableau') return { ...next, cameFrom: before.cursor.index };
  return next;
}
