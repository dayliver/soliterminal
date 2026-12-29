/**
 * What the solver says, and what follows from it: the positions known to win
 * or lose, the culprits (moves that lost this deal before), the warnings about
 * held cards and risky positions, and losing.
 */
import { destinations, type KlondikeState, move, moveTo, type PileId, positionKey, type Result, successors } from '../core/klondike.ts';
import type { SolverMove, Verdict } from '../core/solver.ts';
import { lossId, recordLoss } from '../stats.ts';
import { type App, type Culprit, gameEnd, type Held, leaveScreen, say, STALLED } from './state.ts';

/** Adds a settled answer to what is known. `unclear` settles nothing. */
function remember(app: App, game: KlondikeState, verdict: Verdict, next?: SolverMove): App {
  if (verdict === 'unclear') return app;
  const key = positionKey(game);
  const known = new Map(app.known);
  known.set(key, { verdict, next });
  // A culprit only suspected so far, now proven: from here on it is blocked.
  if (verdict === 'lost' && app.culprits.get(key) === false) return withCulprits({ ...app, known }, [{ key, proven: true }], true);
  return { ...app, known };
}

/**
 * Adds culprits: found here (`fresh`, so the runner writes them out), or read
 * from another window on the same deal. Proven wins over suspected.
 */
export function withCulprits(app: App, culprits: readonly Culprit[], fresh = false): App {
  const added = culprits.filter((c) => {
    const had = app.culprits.get(c.key);
    return had === undefined || (c.proven && !had);
  });
  if (added.length === 0) return app;
  const map = new Map(app.culprits);
  for (const c of added) map.set(c.key, c.proven || map.get(c.key) === true);
  return { ...app, culprits: map, culpritOutbox: fresh ? [...app.culpritOutbox, ...added] : app.culpritOutbox };
}

/**
 * Where the move that lost the game led: the position right after the last
 * winnable one (or after the deal, when none was proven). Undefined when the
 * last winnable position is no longer on the way here.
 */
export function culpritOf(app: App): string | undefined {
  const states = [...app.history, app.game];
  const w = app.lastWinnable;
  const from = w === undefined ? 0 : states[w.history.length] === w.game ? w.history.length : undefined;
  const to = from === undefined ? undefined : states[from + 1];
  return to && positionKey(to);
}

/**
 * A move into a position a move lost the game in before: proven, it is
 * refused; only suspected, it is refused once with a warning, then allowed.
 * The cards stay in hand either way, so another place can be tried.
 */
/** The positions one step from each position, by key: worked out once per position however often it is drawn. */
const nextKeys = new WeakMap<KlondikeState, readonly string[]>();
function stepsFrom(game: KlondikeState): readonly string[] {
  let keys = nextKeys.get(game);
  if (!keys) nextKeys.set(game, (keys = successors(game).map(positionKey)));
  return keys;
}

/**
 * Whether some move from here is known to lose the game: a draw, a card home,
 * anything that has not been blocked. Which one is not said. The looks one
 * move ahead settle this within a moment of each new position.
 */
export function atRisk(app: App): boolean {
  if (app.status !== 'winnable' || app.finishedAt !== undefined) return false;
  return stepsFrom(app.game).some((key) => app.known.get(key)?.verdict === 'lost' && app.culprits.get(key) !== true);
}

export function blocked(app: App, after: KlondikeState): App | undefined {
  const key = positionKey(after);
  const proven = app.culprits.get(key);
  if (proven === true) return say(app, 'This move lost the game last time, so it is blocked. Try another.');
  if (proven === false && app.culpritWarned !== key) {
    return { ...app, culpritWarned: key, message: 'The game was lost after this move last time. Do it again to go ahead anyway.' };
  }
  return undefined;
}

/** The same position with one redeal fewer: if that cannot be won, the win needs every redeal left. */
function oneRedealLess(game: KlondikeState): KlondikeState | undefined {
  return Number.isFinite(game.redealsLeft) && game.redealsLeft > 0 ? { ...game, redealsLeft: game.redealsLeft - 1 } : undefined;
}

/**
 * The position to judge to find out whether a winnable game has any redeal to
 * spare, while that is not known yet. Its answer goes in through `applyAhead`.
 */
export function slackCheck(app: App): KlondikeState | undefined {
  if (app.status !== 'winnable') return undefined;
  const less = oneRedealLess(app.game);
  return less && !app.known.has(positionKey(less)) ? less : undefined;
}

/** Winnable, but only by using every redeal left: one more wasted trip through the stock loses. */
export function noSlack(app: App): boolean {
  const less = app.status === 'winnable' ? oneRedealLess(app.game) : undefined;
  return less !== undefined && app.known.get(positionKey(less))?.verdict === 'lost';
}

/** A position already settled is answered at once: no solver, no wait. */
export function recall(app: App, now: number): App {
  const k = app.known.get(positionKey(app.game));
  if (!k) return app;
  return k.verdict === 'winnable' ? settleWinnable(app, k.next) : lose({ ...app, suspect: undefined }, now);
}

/** The current position is proven winnable. */
function settleWinnable(app: App, next?: SolverMove): App {
  return {
    ...app,
    status: 'winnable',
    // Winnable now means winnable at every step on the way here: nothing left to suspect.
    suspect: undefined,
    lastWinnable: { game: app.game, history: app.history },
    hint: next && { version: app.version, move: next },
    message: app.stalled ? STALLED : app.message,
  };
}

/**
 * A warning when the cards in hand have a known losing place to go. Which
 * place is not said: the choice stays the player's.
 */
export function heldWarning(app: App): { text: string; multiple: boolean } | undefined {
  const held = app.held;
  if (!held) return undefined;
  const results = destinations(app.game, held.from, held.count).map((to) => place(app.game, held, to));
  const ends = results.flatMap((r) => (r.ok ? [app.known.get(positionKey(r.state))?.verdict] : []));
  const lost = ends.filter((v) => v === 'lost').length;
  if (lost === 0) return undefined;
  const text = lost === ends.length
    ? 'Careful: wherever it goes, the game is lost.'
    : ends.length === 2
      ? 'Careful: one of its two places loses the game.'
      : 'Careful: one place it can go loses the game.';
  return { text, multiple: ends.length > 1 };
}

/** Puts held cards on `to`: exactly `count` of them if set, otherwise the count that fits. */
export function place(game: KlondikeState, held: Held, to: PileId): Result {
  if (held.count === undefined || (held.count === 1 && to.kind === 'foundation')) return moveTo(game, held.from, to);
  return move(game, held.from, to, held.count);
}

/**
 * The solver's answer for position `version`, with the first move of the win
 * it found when there is one. Answers for older positions are dropped. A
 * proven loss brings up the retry choices.
 */
export function applyVerdict(app: App, version: number, verdict: Verdict, next?: SolverMove, now = Date.now()): App {
  if (version !== app.version || app.status !== 'checking') return app;
  app = remember(app, app.game, verdict, next);
  switch (verdict) {
    case 'winnable':
      return settleWinnable(app, next);
    case 'unclear': {
      // The first unsettled position after a winnable one is where a loss would have started.
      const known = liveSuspect(app);
      const suspect = known ?? { game: app.game, at: app.history.length };
      // Say so the moment it happens: this move may be the one that loses the game.
      const warn = !known && app.message === '';
      const message = warn ? 'Win ? : a win from here is not confirmed yet. Checking deeper; z undoes.' : app.message;
      return { ...app, status: 'unclear', suspect, message };
    }
    case 'lost':
      return lose({ ...app, suspect: undefined }, now);
  }
}

/**
 * A loss proven: it goes on record at once, the move that lost it is kept
 * against the next try, and the board shakes behind the retry choices.
 */
function lose(app: App, now: number): App {
  // A deal already won stays won: cards taken back after the win can lose the board, not the game.
  if (app.play === 'won') return { ...app, status: 'lost', message: 'No win from here now, but this deal is already won.' };
  const culprit = culpritOf(app);
  let next: App = { ...leaveScreen(app), dealOffer: undefined, status: 'lost', dialog: 'lost', held: undefined, message: '', defeat: { at: now, done: false } };
  if (culprit !== undefined) next = withCulprits(next, [{ key: culprit, proven: next.known.get(culprit)?.verdict === 'lost' }], true);
  return recordDefeat(next, culprit ?? positionKey(app.game), now);
}

/**
 * Puts a proven loss on record. It is named after the play and where it was
 * lost, so the same loss found in two windows counts once, and the play
 * carries on under its own name: going back and winning is a win as well.
 * It counts again only once a card is moved after this.
 */
function recordDefeat(app: App, where: string, now: number): App {
  if (app.play !== 'counted') return app;
  const end = { ...gameEnd(app, now), id: lossId(app.gameId, where) };
  const r = recordLoss(app.stats, app.game.drawMode, end);
  return { ...app, stats: r.stats, outbox: [...app.outbox, { game: r.game }], play: 'fresh' };
}

/** The suspect position, if this game still passes through it (undo or a restart can leave it behind). */
export function liveSuspect(app: App): App['suspect'] {
  const s = app.suspect;
  if (!s) return undefined;
  const onPath = s.at === app.history.length ? app.game === s.game : app.history[s.at] === s.game;
  return onPath ? s : undefined;
}

/**
 * The long look at the suspect position is back. A loss there is a loss
 * here too, since no move can make a lost game winnable again. A win there
 * moves the point to go back to forward.
 */
export function applyDeepVerdict(app: App, game: KlondikeState, verdict: Verdict, now = Date.now()): App {
  app = remember(app, game, verdict);
  const s = liveSuspect(app);
  if (!s || s.game !== game) return app.suspect && !s ? { ...app, suspect: undefined } : app;
  const cleared = { ...app, suspect: undefined };
  switch (verdict) {
    case 'lost':
      if (app.status === 'lost') return cleared;
      return lose(cleared, now);
    case 'winnable': {
      const ahead = (app.lastWinnable?.history.length ?? -1) < s.at;
      return ahead ? { ...cleared, lastWinnable: { game: s.game, history: app.history.slice(0, s.at) } } : cleared;
    }
    case 'unclear':
      // Give up on this one; the next unsettled position will be looked at instead.
      return cleared;
  }
}

/**
 * The answer for `game`, a position one move from where the player was when
 * it was asked. It is kept; if the player has since moved there it settles the
 * position now, and if it is a loss the cards in hand could make, they are warned.
 */
export function applyAhead(app: App, game: KlondikeState, verdict: Verdict, next?: SolverMove, now = Date.now()): App {
  if (verdict === 'unclear') return app;
  if (app.status === 'checking' && positionKey(app.game) === positionKey(game)) return applyVerdict(app, app.version, verdict, next, now);
  app = remember(app, game, verdict, next);
  const warning = verdict === 'lost' && !app.dialog ? heldWarning(app) : undefined;
  return warning ? { ...app, message: warning.text } : app;
}
