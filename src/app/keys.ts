/**
 * Keys and time: every key press starts here, and `tick` moves the
 * ceremony, the defeat and the automatic moves along.
 */
import { pile, type PileId } from '../core/klondike.ts';
import { shareDue } from '../share.ts';
import { pileForKey } from '../ui/keymap.ts';
import { afterWin, type App, blur, CEREMONY_MS, type Dealer, DEFEAT_MS, focus, leaveScreen, say, stampDialog } from './state.ts';
import { dimmer, handleDialog, switchMotion } from './dialogs.ts';
import {
  askHint,
  autoFrom,
  cursorHome,
  drawCard,
  drop,
  liveTargets,
  moved,
  pick,
  stepTarget,
  toFoundation,
  watchStall,
  winIfDone,
} from './moves.ts';
import { handleDeals } from './deals.ts';
import { cursorDown, cursorSideways, cursorUp, trackColumn } from './cursor.ts';

/**
 * Ends the ceremony and shows the results; first, when a new hundred games
 * is reached and a server takes them, the question about sharing them. A win
 * is the time to ask, never the middle of a game or the start of one.
 */
function endCeremony(app: App): App {
  const ask = app.canShare && shareDue(app.stats);
  return { ...app, celebrating: false, dialog: ask ? 'share' : 'won' };
}

/**
 * One key press. `now` is the clock in ms and `dealer` supplies new deals;
 * both are passed in so tests stay deterministic.
 */
export function handleKey(app: App, key: string, now: number, dealer: Dealer): App {
  return stampDialog(app, trackColumn(app, cursorHome(app, press(app, key, now, dealer))), now);
}

function press(app: App, key: string, now: number, dealer: Dealer): App {
  if (key === 'focus-out') return blur(app, now);
  // A key press means the player is here, even if the terminal never said focus came back.
  app = focus(app, now);
  if (key === 'focus-in') return app;
  if (key === 'ctrl+c' || key === 'ctrl+q') return { ...app, quit: true };
  if (app.showHelp || app.showStats) return leaveScreen(app);
  // Any key cuts the ceremony short.
  if (app.celebrating) return endCeremony(app);
  if (app.deals) return handleDeals(app, app.deals, key, now);
  if (app.dialog) return handleDialog(app, key, dealer, now);

  // Any key during auto-complete jumps straight to the end.
  if (app.autoQueue.length > 0) {
    const last = app.autoQueue[app.autoQueue.length - 1]!;
    return winIfDone({ ...app, game: last, history: [...app.history, app.game], autoQueue: [] }, now);
  }

  const target = pileForKey(key);
  if (target) {
    if (target.kind === 'stock') return watchStall(app, drawCard(app, now));
    if (target.kind === 'auto-foundation') return toFoundation(app, now);
    return app.held ? drop(app, target, now) : pick(app, target);
  }

  // Places offered for the cards in hand: left and right go between them, Enter or space takes one.
  // Down puts them back to choose fewer, as always with cards in hand.
  const offered = liveTargets(app);
  if (offered) {
    if (key === 'left') return stepTarget(app, offered, -1);
    if (key === 'right') return stepTarget(app, offered, 1);
    if (key === 'enter' || key === 'space') return drop(app, app.cursor as PileId, now);
  }

  switch (key) {
    case 'left':
    case 'right':
      return cursorSideways(app, key === 'right' ? 1 : -1);
    case 'up':
      return cursorUp(app);
    case 'down':
      return cursorDown(app);
    case 'space':
      if (app.cursor.kind === 'stock') return app.held ? say(app, 'Cards cannot go on the stock.') : watchStall(app, drawCard(app, now));
      if (app.held) return drop(app, app.cursor, now);
      return pick(app, app.cursor, app.selected);
    case 'enter': {
      if (!app.held && app.cursor.kind === 'stock') return watchStall(app, drawCard(app, now));
      const from = app.held?.from ?? (app.cursor.kind === 'stock' ? pile.waste : app.cursor);
      return autoFrom({ ...app, held: undefined }, from, now, app.held ? app.held.count : app.selected);
    }
    case 'escape':
      // Esc first puts held cards back; with nothing in hand it brings up the menu.
      if (app.held) return { ...app, held: undefined, message: 'Put back.' };
      return { ...app, dialog: 'menu' };
    case 'tab':
      return { ...app, compact: !app.compact, message: app.compact ? 'Large cards.' : 'Compact cards. Tab for large ones.' };
    case 'b':
      return dimmer(app);
    case 'v':
      return switchMotion(app);
    case 'z':
    case 'backspace': {
      const prev = app.history[app.history.length - 1];
      if (!prev) return say(app, 'Nothing to undo.');
      const back = moved(app, prev, app.history.slice(0, -1), now);
      return back.status === 'lost' ? back : { ...back, finishedAt: undefined, message: 'Undone.' };
    }
    case '?':
    case '/':
      return askHint(app);
    case 'e':
      return say(app, 'e sits over the gap in the top row: nothing there. Esc for the menu.');
    case 'x':
      return { ...app, held: undefined, dialog: 'quit' };
    default:
      return app;
  }
}

/** Whether the runner should keep ticking: auto-complete steps, the ceremony, or confetti behind the results. */
export function animating(app: App): boolean {
  return app.autoQueue.length > 0 || app.celebrating || afterWin(app) || (app.defeat !== undefined && !app.defeat.done);
}

/**
 * Shows the next auto-complete step, or moves the ceremony along. The runner
 * calls this on a short timer while `animating`.
 */
export function tick(app: App, now: number): App {
  if (app.celebrating) return now - (app.finishedAt ?? now) >= CEREMONY_MS ? endCeremony(app) : app;
  if (app.defeat && !app.defeat.done) return now - app.defeat.at >= DEFEAT_MS ? { ...app, defeat: { ...app.defeat, done: true } } : app;
  const [next, ...rest] = app.autoQueue;
  if (!next) return app;
  return winIfDone({ ...app, game: next, history: [...app.history, app.game], autoQueue: rest }, now);
}
