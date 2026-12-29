/**
 * Starting a game: a new deal or a chosen seed, the deal offered before
 * playing it, restarting, switching draw mode, and the deals screen.
 */
import { deal, type DrawMode, type KlondikeState } from '../core/klondike.ts';
import type { Level } from '../core/solver.ts';
import { markShared } from '../share.ts';
import { pastGame } from '../stats.ts';
import { formatWhen } from '../ui/help.ts';
import {
  abandon,
  type App,
  createApp,
  type DealCandidate,
  type Dealer,
  type DealsScreen,
  type DialogKind,
  leaveScreen,
  MAX_SEED,
  openScreen,
  say,
  untouched,
} from './state.ts';
import { recall } from './verdicts.ts';
import { moved } from './moves.ts';

function fresh(app: App, game: KlondikeState, verified: boolean, message: string): App {
  const next = createApp(game, { ascii: app.ascii, compact: app.compact, dim: app.dim, motion: app.motion, verified, redeals: app.redeals, stats: app.stats, canShare: app.canShare });
  return { ...next, outbox: app.outbox, version: app.version + 1, nextDrawMode: app.nextDrawMode, message };
}

/** Another deal in place of this one, which goes on record as a loss if it was under way. `first` opens its greeting. */
export function startDeal(app: App, seed: number, drawMode: DrawMode, verified: boolean, first: string, now: number, level?: Level): App {
  const left = abandon(app, now);
  const next = { ...fresh(left, deal(seed, drawMode, app.redeals), verified, greeting(left, seed, drawMode, first)), nextDrawMode: drawMode };
  return level === undefined ? next : { ...next, rated: level };
}

/**
 * Offers a deal before it is played. On the first deal of a run nothing is
 * under way, so the board behind the dialog becomes the deal offered: what is
 * on screen, and the seed named on quitting, is always the one offered.
 */
export function offerDeal(app: App, candidate: DealCandidate, drawMode: DrawMode, initial = false, returnTo?: DialogKind): App {
  const level = !candidate.verified && candidate.preview !== 'any' ? 0 : undefined;
  const behind = initial && (app.game.seed !== candidate.seed || app.game.drawMode !== drawMode) ? fresh(app, deal(candidate.seed, drawMode, app.redeals), candidate.verified, '') : app;
  return { ...behind, dialog: 'deal', choice: 0, held: undefined, dealOffer: { ...candidate, drawMode, initial, returnTo, level } };
}

/**
 * The level a deal was rated, when it comes: shown on the offer if it is
 * still up, else kept with the deal if that is the one now played.
 */
export function applyDealLevel(app: App, seed: number, drawMode: DrawMode, level: Level): App {
  const offer = app.dealOffer;
  if (offer && offer.seed === seed && offer.drawMode === drawMode) return { ...app, dealOffer: { ...offer, level, verified: offer.verified || level > 0 } };
  const first = app.history[0] ?? app.game;
  if (app.rated === undefined && first.seed === seed && first.drawMode === drawMode && first.redealsLeft === app.redeals) return { ...app, rated: level };
  return app;
}

export function newGame(app: App, dealer: Dealer, now: number, drawMode = app.nextDrawMode): App {
  const candidate = dealer(drawMode, app.game.seed);
  if (candidate.preview) return offerDeal(app, candidate, drawMode, false, app.dialog === 'new' ? undefined : app.dialog);
  return startDeal(app, candidate.seed, drawMode, candidate.verified, 'New game.', now);
}

/**
 * The same deal from the start. An unfinished game carries on as the same
 * play in the statistics; after a win it is a new one.
 */
export function restart(app: App, now: number): App {
  // The same deal goes through the same positions: what is known about them, and what lost it, still holds.
  const start = fresh(app, deal(app.game.seed, app.game.drawMode, app.redeals), app.verified, 'Same deal, from the start.');
  const next = recall({ ...start, known: app.known, culprits: app.culprits, culpritOutbox: app.culpritOutbox, rated: app.rated }, now);
  // The same play of the deal carries on, lost on the way or not: its clock, its hints and its name,
  // so a win after a restart is a comeback in the record, timed from the first card moved.
  return {
    ...next,
    play: app.play,
    gameId: app.gameId,
    hints: app.hints,
    pausedMs: app.pausedMs,
    ...(app.gameAt === undefined ? {} : { gameAt: app.gameAt }),
    ...(app.startedAt === undefined ? {} : { startedAt: app.startedAt }),
    ...(app.pausedAt === undefined ? {} : { pausedAt: app.pausedAt }),
  };
}

/** Restart, after asking; not before a move, and not once the deal is won. */
export function askRestart(app: App): App {
  if (app.game.moves === 0 && app.history.length === 0) return say(app, 'This deal is already at the start.');
  // A deal won stays won: it is not played again.
  if (app.play === 'won') return say(app, 'This deal is won. Choose New game in the menu.');
  return { ...app, held: undefined, dialog: 'restart' };
}

/** A deal proven winnable in one mode may not be in the other, so an untouched deal is replaced; else the next deal switches. */
export function switchDraw(app: App, dealer: Dealer, now: number): App {
  const nextDrawMode: DrawMode = app.nextDrawMode === 1 ? 3 : 1;
  if (untouched(app) && app.finishedAt === undefined) {
    const next = newGame(app, dealer, now, nextDrawMode);
    // An offer says the draw mode itself; cancelling it changes nothing.
    return next.dialog === 'deal' ? next : { ...next, message: `Draw ${nextDrawMode}.` };
  }
  return { ...app, nextDrawMode, message: `Draw ${nextDrawMode} from the next game.` };
}

export function backToWinnable(app: App, now: number): App {
  const snap = app.lastWinnable;
  if (!snap) return app;
  return {
    ...moved(app, snap.game, snap.history, now),
    status: 'winnable',
    message: 'Back to the last winnable position.',
  };
}

/** A particular deal, chosen by seed: not checked first, so the solver judges it as play starts. */
export function playSeed(app: App, seed: number, drawMode: DrawMode, now: number): App {
  return startDeal(app, seed, drawMode, false, `Seed ${seed}, Draw ${drawMode}.`, now);
}

/** The answer came back from the server: the games sent are marked, or the batch waits for the next start. */
export function applyShared(app: App, ids: readonly string[], error?: string): App {
  if (error) return say(app, `Results not sent: ${error}. Trying again next start.`);
  const stats = markShared(app.stats, ids);
  return say({ ...app, stats, outbox: [...app.outbox, { sent: ids }] }, `Sent ${ids.length.toLocaleString('en-US')} games. Thank you for helping research!`);
}

/** The opening line of a deal, saying when it was lost before if it was. */
function greeting(app: App, seed: number, drawMode: DrawMode, first: string): string {
  const lost = pastGame(app.stats, seed, drawMode, 'lost', app.redeals);
  return lost ? `${first} You lost this deal on ${formatWhen(lost.at)}. Revenge?` : `${first} Good luck!`;
}

export function openDeals(app: App): App {
  return openScreen(app, { deals: { typed: '', index: 0, drawMode: app.nextDrawMode } });
}

/** Keys on the deals screen: type a seed or choose a recent game, then Enter. */
export function handleDeals(app: App, screen: DealsScreen, key: string, now: number): App {
  // Any key clears a note from the last Enter.
  const set = (change: Partial<DealsScreen>): App => ({ ...app, deals: { ...screen, note: undefined, ...change } });
  const recent = app.stats.games;
  if (/^[0-9]$/.test(key)) {
    const typed = (screen.typed === '0' ? '' : screen.typed) + key;
    return Number(typed) > MAX_SEED ? app : set({ typed });
  }
  switch (key) {
    case 'backspace':
      return set({ typed: screen.typed.slice(0, -1) });
    case 'up':
    case 'down': {
      if (recent.length === 0) return app;
      const index = Math.min(recent.length - 1, Math.max(0, screen.index + (key === 'down' ? 1 : -1)));
      return set({ typed: '', index });
    }
    case 'left':
    case 'right':
      return set({ drawMode: screen.drawMode === 1 ? 3 : 1 });
    case 'space':
    case 'enter': {
      const pick = screen.typed ? { seed: Number(screen.typed), drawMode: screen.drawMode } : recent[screen.index];
      if (!pick) return app;
      // Taking a deal, or the game being played, ends up on the board, not back in a dialog.
      const closed = { ...app, deals: undefined, screenFrom: undefined };
      const current = pick.seed === app.game.seed && pick.drawMode === app.game.drawMode && app.finishedAt === undefined && app.game.moves > 0;
      if (current) return say(closed, 'That is the game you are playing.');
      const won = pastGame(app.stats, pick.seed, pick.drawMode, 'won', app.redeals);
      if (won) return set({ note: `Seed ${pick.seed} was won on ${formatWhen(won.at)}: won deals are not played again.` });
      return playSeed(closed, pick.seed, pick.drawMode, now);
    }
    case 'escape':
      return leaveScreen(app);
    default:
      return app;
  }
}
