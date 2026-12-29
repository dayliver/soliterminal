/**
 * The `App` and what it is made of, how one is created or resumed, the
 * clock, and the small changes everything else builds on: closing a dialog,
 * full screens, and the record of a play that ends.
 */
import { autoComplete, canAutoComplete, type DrawMode, type KlondikeState, pile, type PileId, samePile } from '../core/klondike.ts';
import type { Level, SolverMove, Verdict } from '../core/solver.ts';
import { EMPTY_STATS, type GameEnd, newGameId, recordLoss, type StatEvent, type Stats, type WinRecord, withLevel } from '../stats.ts';
import type { CursorSpot } from '../ui/layout.ts';
import type { DimLevel } from '../ui/theme.ts';

/**
 * Cards picked up and waiting for a destination. Without a `count`, how many
 * is worked out on the drop: in Klondike at most one count fits any
 * destination. With one, exactly that many move.
 */
export interface Held {
  readonly from: PileId;
  readonly count?: number;
}

/**
 * Where the talon stood at the last move that was not a draw, and what
 * drawing has done since. Once every talon card has come round again with
 * nothing played, the player is going in circles: that is when a hint opens up.
 */
export interface Stall {
  /** Waste size at that move. */
  readonly waste: number;
  /** The waste has been turned over since. */
  readonly redealt: boolean;
}

export const stallFrom = (game: KlondikeState): Stall => ({ waste: game.waste.length, redealt: false });

/** A settled answer about one position, kept for the rest of the deal. */
export interface Known {
  readonly verdict: 'winnable' | 'lost';
  /** With `winnable`: the first move of the win found, for hints. */
  readonly next?: SolverMove;
}

/**
 * A position a move lost the game in, by `positionKey`, and whether the loss
 * there is proven. A proven one is blocked from then on; one only suspected
 * (a later position was proven lost, this one never settled) is warned about
 * once and then allowed.
 */
export interface Culprit {
  readonly key: string;
  readonly proven: boolean;
}

/** What is known about winning from the current position. */
export type Status = 'checking' | Verdict;

/** Hands out deals. `verified` means a solver has proven the deal winnable. */
export interface DealCandidate {
  readonly seed: number;
  readonly verified: boolean;
  readonly preview?: 'verified' | 'any';
}
export type Dealer = (drawMode: DrawMode, skipSeed?: number) => DealCandidate;

export interface DealOffer extends DealCandidate {
  readonly drawMode: DrawMode;
  readonly initial: boolean;
  readonly returnTo?: DialogKind;
  readonly level?: Level;
}

/**
 * Everything the running game knows. `handleKey`, `tick` and `applyVerdict`
 * are pure, so the whole app can be driven from tests without a terminal.
 */
export interface App {
  readonly game: KlondikeState;
  /** Earlier game states, most recent last. Undo pops from here. */
  readonly history: readonly KlondikeState[];
  /** Bumped whenever the position changes, so late solver answers can be ignored. */
  readonly version: number;
  readonly status: Status;
  /**
   * Every position of this deal the solver has settled, by `positionKey`: the
   * ones played, and the ones a move away that it looked at in the meantime.
   * Coming back to one needs no wait, and a move into a known loss is caught
   * before it is made.
   */
  readonly known: ReadonlyMap<string, Known>;
  /** The latest position the solver proved winnable, to go back to after a loss. */
  readonly lastWinnable?: { readonly game: KlondikeState; readonly history: readonly KlondikeState[] };
  /**
   * The first position since the last winnable one that quick judging could
   * not settle, with its place in the history. It gets a long look in the
   * background: a game lost there is lost in every position played since.
   */
  readonly suspect?: { readonly game: KlondikeState; readonly at: number };
  /** The deal itself was proven winnable, so a restart starts out winnable. */
  readonly verified: boolean;
  /**
   * A box of choices on screen: the menu (esc), a question before giving up
   * a game, the choices after a loss or a win, sharing, or a seed asked for
   * while a game was kept. Other keys wait until it is answered.
   */
  readonly dialog?: DialogKind;
  /** The highlighted choice in the dialog; up and down move it, enter or space takes it. */
  readonly choice: number;
  /** When the dialog came up, so a key already on its way is not taken as the answer. */
  readonly dialogAt?: number;
  /**
   * A random deal offered before it is played, with its seed and, once rated,
   * its level: the `deal` dialog. `initial` is the first deal of a run, when
   * no game is under way yet and the board behind shows the deal offered.
   */
  readonly dealOffer?: DealOffer;
  /** The deal asked for with --seed while a game was kept: the `seed` dialog offers it. */
  readonly seedOffer?: { readonly seed: number; readonly drawMode: DrawMode };
  /** This deal's level, if it was rated before it was played: it goes on the record, so it is not rated twice. */
  readonly rated?: Level;
  /**
   * Positions the moves that lost this deal before led to, and whether each
   * is proven lost: see {@link Culprit}. Kept for the deal, through restarts,
   * and shared with other windows on the same deal by the runner.
   */
  readonly culprits: ReadonlyMap<string, boolean>;
  /** Culprits found or proven since the runner last wrote them out. */
  readonly culpritOutbox: readonly Culprit[];
  /** The unproven culprit just warned about: the same move again goes ahead. */
  readonly culpritWarned?: string;
  /** The loss just proven: the board shakes and fades behind the dialog, `done` once it has. */
  readonly defeat?: { readonly at: number; readonly done: boolean };
  readonly cursor: CursorSpot;
  /** The column the cursor left for the top row (stock and waste), to go back down to. */
  readonly cameFrom?: number;
  /**
   * Cards chosen with down and up in the cursor's column, counted from the
   * top of the pile: the run from that card on. Unset means the whole run,
   * worked out on the drop.
   */
  readonly selected?: number;
  readonly held?: Held;
  /**
   * The places the cards in hand may go, offered when an automatic move
   * (Enter, or the same key twice) has more than one: their keys light up,
   * the arrows move between them only, and Enter takes the one the cursor is
   * on. Good while `held` is the very hand they were offered for. `home` is
   * where the cursor goes back to once that hand is empty.
   */
  readonly targets?: { readonly held: Held; readonly to: readonly PileId[]; readonly home: CursorSpot };
  readonly message: string;
  readonly stall: Stall;
  /** The player went through the whole stock without a move: the game says a move is there. */
  readonly stalled: boolean;
  /** The first move of a win the solver found from position `version`. */
  readonly hint?: { readonly version: number; readonly move: SolverMove };
  /** Hints shown in this play, one per position: asking again about the same one does not add. Restarts and going back keep them. */
  readonly hints: number;
  /** The position the last hint counted was for. */
  readonly hintedVersion?: number;
  readonly ascii: boolean;
  /** Small cards (tab switches); kept across deals. */
  readonly compact: boolean;
  /** How dark the screen is drawn (b steps through); kept across deals, and by the runner across runs. */
  readonly dim: DimLevel;
  /** Whether moved cards glide to their new place (v switches); kept like `dim`. */
  readonly motion: boolean;
  /** Draw mode for the next deal. */
  readonly nextDrawMode: DrawMode;
  readonly startedAt?: number;
  readonly finishedAt?: number;
  /** Set while the terminal does not have focus: the clock is stopped. */
  readonly pausedAt?: number;
  /** Time spent away so far in this game, left out of the clock. */
  readonly pausedMs: number;
  readonly showHelp: boolean;
  readonly showStats: boolean;
  /**
   * The dialog a full screen (statistics, help, deals) was opened from, and
   * the choice it was on: leaving the screen goes back to it, so after a win
   * the results come back, and from the menu the menu does.
   */
  readonly screenFrom?: { readonly dialog: DialogKind; readonly choice: number };
  /**
   * The deals screen: a seed being typed, the recent game chosen in the
   * list (0 is the newest), and the draw mode a typed seed is played in.
   */
  readonly deals?: DealsScreen;
  /** Redeals each new deal allows (`Infinity` for no limit). */
  readonly redeals: number;
  /** A server takes shared results, so the player may be asked to send them. */
  readonly canShare: boolean;
  readonly stats: Stats;
  /**
   * Lines for the statistics log, made since the runner last wrote them out.
   * The runner appends them and empties this.
   */
  readonly outbox: readonly StatEvent[];
  /**
   * Where this play of the deal stands: not yet counted (no card moved),
   * under way (it goes on record when it ends), or already on record as a win.
   */
  readonly play: 'fresh' | 'counted' | 'won';
  /** This play's name in the statistics; a restart keeps it, a new deal makes a new one. */
  readonly gameId: string;
  /** When this play started counting: its first card moved. */
  readonly gameAt?: number;
  /** The win just recorded, for the win dialog. */
  readonly lastWin?: WinRecord;
  /** The win ceremony is running; it ends on a `tick` or any key. */
  readonly celebrating: boolean;
  /** Auto-complete steps still to be shown, one per `tick`. */
  readonly autoQueue: readonly KlondikeState[];
  readonly quit: boolean;
}

export type DialogKind = 'menu' | 'restart' | 'new' | 'lost' | 'won' | 'share' | 'seed' | 'quit' | 'hint' | 'deal';

export interface DealsScreen {
  readonly typed: string;
  readonly index: number;
  readonly drawMode: DrawMode;
  /** Why Enter did nothing, until the next key. */
  readonly note?: string;
}

/** Seeds are 32-bit. */
export const MAX_SEED = 0xffff_ffff;

const WELCOME = 'Press a pile key, then where it goes. Esc for the menu.';

export const WELCOME_BACK = 'Welcome back. Your game is where you left it.';

export const STALLED = 'This game can still be won, there is a move you have not tried. ? shows it.';

/**
 * Enter or space this soon after a dialog comes up on its own was meant for
 * the board, not the dialog. Dialogs the player opens are answered at once.
 */
export const DIALOG_GUARD_MS = 700;

/** Dialogs that come up without the player asking: a loss found, sharing after a win, a seed at start. */
const UNPROMPTED: ReadonlySet<DialogKind> = new Set(['lost', 'share', 'seed']);

/**
 * After any change: a dialog that has just come up starts on its first
 * choice, and one that came up on its own notes when, for the guard.
 */
export function stampDialog(before: App, after: App, now: number): App {
  if (after.dialog === undefined || after.dialog === before.dialog) return after;
  // Back from a screen: the dialog it was opened from, as it was left.
  if (onScreen(before) && !onScreen(after)) return after;
  const { dialogAt: _, ...rest } = after;
  return UNPROMPTED.has(after.dialog) ? { ...rest, choice: 0, dialogAt: now } : { ...rest, choice: 0 };
}

/** How long the win ceremony runs before the results come up. */
export const CEREMONY_MS = 2_500;

/** How long the board shakes and fades behind the dialog when a loss is proven. */
export const DEFEAT_MS = 1_400;

export interface AppOptions {
  readonly ascii?: boolean;
  readonly compact?: boolean;
  readonly dim?: DimLevel;
  readonly motion?: boolean;
  readonly verified?: boolean;
  /** Redeals for new deals; defaults to what `game` started with. */
  readonly redeals?: number;
  readonly stats?: Stats;
  /** See {@link App.canShare}. */
  readonly canShare?: boolean;
  /** Carries on a play already named: see {@link App.gameId}. */
  readonly gameId?: string;
  readonly gameAt?: number;
  /** Hints shown so far in the play carried on: see {@link App.hints}. */
  readonly hints?: number;
}

export function createApp(game: KlondikeState, options: AppOptions = {}): App {
  const verified = options.verified ?? false;
  return {
    game,
    history: [],
    version: 0,
    status: verified ? 'winnable' : 'checking',
    known: new Map(),
    lastWinnable: verified ? { game, history: [] } : undefined,
    verified,
    culprits: new Map(),
    culpritOutbox: [],
    cursor: pile.tableau(0),
    message: WELCOME,
    stall: stallFrom(game),
    stalled: false,
    ascii: options.ascii ?? false,
    compact: options.compact ?? false,
    dim: options.dim ?? 0,
    motion: options.motion ?? true,
    nextDrawMode: game.drawMode,
    showHelp: false,
    showStats: false,
    pausedMs: 0,
    redeals: options.redeals ?? game.redealsLeft,
    stats: options.stats ?? EMPTY_STATS,
    outbox: [],
    canShare: options.canShare ?? false,
    play: 'fresh',
    hints: options.hints ?? 0,
    gameId: options.gameId ?? newGameId(),
    ...(options.gameAt === undefined ? {} : { gameAt: options.gameAt }),
    choice: 0,
    celebrating: false,
    autoQueue: [],
    quit: false,
  };
}

/** What a saved game brings back, beyond its positions. */
export interface ResumeOptions extends AppOptions {
  readonly play: 'fresh' | 'counted';
  /** Time on the clock when it was saved. */
  readonly ms: number;
  readonly now: number;
  /** Index into `states` of the last position known to be winnable, if one was saved. */
  readonly winnable?: number;
}

/**
 * A game picked up again from its positions, the deal first: undo reaches
 * back to the deal, the clock carries on from where it stopped, and the
 * position is judged afresh.
 */
export function resumeApp(states: readonly KlondikeState[], options: ResumeOptions): App {
  const start = createApp(states[0]!, options);
  const game = states[states.length - 1]!;
  const clock = options.ms > 0 ? { startedAt: options.now - options.ms } : {};
  if (states.length === 1) return { ...start, ...clock, play: options.play, message: WELCOME_BACK };
  let app: App = {
    ...start,
    game,
    history: states.slice(0, -1),
    version: 1,
    status: 'checking',
    stall: stallFrom(game),
    play: options.play,
    startedAt: options.now - options.ms,
    message: WELCOME_BACK,
  };
  // Where z goes back to after a loss: saved with the game, else the deal.
  const w = options.winnable;
  if (w !== undefined && Number.isInteger(w) && w >= 0 && w < states.length) app = { ...app, lastWinnable: { game: states[w]!, history: states.slice(0, w) } };
  // Quit in the middle of finishing: finish now.
  if (canAutoComplete(game)) app = { ...app, status: 'winnable', autoQueue: autoComplete(game) };
  return app;
}

export const close = (app: App): App => ({ ...app, dialog: undefined, defeat: undefined });

/** Nothing to give up while no card has moved, or once the game is over. */
export const untouched = (app: App): boolean => app.play !== 'counted' || app.finishedAt !== undefined;

export const say = (app: App, message: string): App => ({ ...app, message });

/** Redeals the deal allowed: what it started with, before any were used. */
export const dealLimit = (app: App): number => (app.history[0] ?? app.game).redealsLeft;

/** The background's rating of a finished game's deal. */
export function applyRating(app: App, id: string, level: Level): App {
  return { ...app, stats: withLevel(app.stats, id, level), outbox: [...app.outbox, { level: { id, level } }] };
}

/** How many times the waste was turned over along the way: undone redeals do not count. */
export function redealsUsed(states: readonly KlondikeState[]): number {
  let n = 0;
  for (let i = 1; i < states.length; i++) if (states[i - 1]!.stock.length === 0 && states[i]!.stock.length > 0) n++;
  return n;
}

/** Time on the clock: from the first move, less any time the terminal was out of focus. */
export function playTime(app: App, now: number): number {
  if (app.startedAt === undefined) return 0;
  const end = app.finishedAt ?? app.pausedAt ?? now;
  return Math.max(0, end - app.startedAt - app.pausedMs);
}

/** The terminal lost focus: stop the clock. */
export function blur(app: App, now: number): App {
  return app.pausedAt === undefined ? { ...app, pausedAt: now } : app;
}

/** Focus is back: start the clock again, leaving out the time away. */
export function focus(app: App, now: number): App {
  if (app.pausedAt === undefined) return app;
  // Before the first move there is no clock running yet to make up for.
  const away = app.startedAt === undefined ? 0 : now - Math.max(app.pausedAt, app.startedAt);
  return { ...app, pausedAt: undefined, pausedMs: app.pausedMs + away };
}

/** Right after a win: the results, or the question before them. The confetti keeps falling behind both. */
export const afterWin = (app: App): boolean => app.finishedAt !== undefined && (app.dialog === 'won' || app.dialog === 'share');

/**
 * Leaving this play of the deal unfinished ends the win streak: it goes on
 * record as a loss. Quitting does not, since the game is kept for later.
 */
export function abandon(app: App, now = Date.now()): App {
  if (app.play !== 'counted') return app;
  const r = recordLoss(app.stats, app.game.drawMode, gameEnd(app, now));
  return { ...app, stats: r.stats, outbox: [...app.outbox, { game: r.game }], play: 'fresh' };
}

/** How this play stands for the record if it ends now. */
export function gameEnd(app: App, now: number): GameEnd {
  // A loss proven while playing says which move lost it: the one after the last winnable position.
  const lostAt = app.status === 'lost' ? (app.lastWinnable ? app.lastWinnable.history.length + 1 : 0) : undefined;
  return { id: app.gameId, play: app.gameId, seed: app.game.seed, ms: Math.round(playTime(app, now)), moves: app.game.moves, at: app.gameAt ?? now, limit: dealLimit(app), level: app.rated, lostAt, hints: app.hints };
}

export const sameSpot = (a: CursorSpot, b: CursorSpot): boolean =>
  a.kind === 'stock' || b.kind === 'stock' ? a.kind === b.kind : samePile(a, b);

/** A full screen over the game, remembering the dialog it was opened from. */
export function openScreen(app: App, screen: Partial<Pick<App, 'showStats' | 'showHelp' | 'deals'>>): App {
  const from = app.dialog ? { dialog: app.dialog, choice: app.choice } : undefined;
  return { ...close(app), held: undefined, ...screen, screenFrom: from };
}

/** Whether a full screen is up. */
const onScreen = (app: App): boolean => app.showStats || app.showHelp || app.deals !== undefined;

/** Leaves a full screen for the dialog it was opened from, on the same choice, or else the board. */
export function leaveScreen(app: App): App {
  const from = app.screenFrom;
  const left: App = { ...app, showStats: false, showHelp: false, deals: undefined, screenFrom: undefined };
  return from ? { ...left, dialog: from.dialog, choice: from.choice } : left;
}
