/**
 * Moving cards: picking up, dropping, drawing, the places a card can go,
 * hints, the words for a move that cannot be made, and the winning move.
 */
import { cardName, sameCard } from '../core/card.ts';
import {
  autoComplete,
  autoMove,
  canAutoComplete,
  cardsIn,
  destinations,
  draw,
  foundationFor,
  isWon,
  type KlondikeState,
  maxTake,
  move,
  type MoveError,
  moveToFoundation,
  pile,
  type PileId,
  type Result,
  samePile,
} from '../core/klondike.ts';
import { recordWin } from '../stats.ts';
import { formatTime } from '../ui/help.ts';
import { keyLabel, STOCK_KEY } from '../ui/keymap.ts';
import { type App, dealLimit, type Held, playTime, redealsUsed, sameSpot, say, STALLED, stallFrom } from './state.ts';
import { blocked, heldWarning, place, recall } from './verdicts.ts';

const pileName = (p: PileId): string =>
  p.kind === 'waste' ? 'the waste' : p.kind === 'tableau' ? `column ${p.index + 1}` : keyLabel(p);

/** The card that leads a move from `from`: the bottom of the run being moved. */
function leadCard(app: App, from: PileId, count = 1): string {
  const cards = cardsIn(app.game, from);
  const card = cards[cards.length - Math.max(1, count)];
  return card ? cardName(card, app.ascii) : pileName(from);
}

function explain(app: App, error: MoveError, from: PileId, to?: PileId): string {
  const held = app.held;
  const lead = leadCard(app, from);
  switch (error) {
    case 'empty-source':
      return from.kind === 'waste' ? `The waste is empty. Press ${STOCK_KEY} to draw.` : `Nothing to move from ${pileName(from)}.`;
    case 'stock-empty':
      return 'The stock and the waste are both empty.';
    case 'no-redeals':
      return 'No redeals left: the waste cannot be turned over again.';
    case 'bad-count':
      return 'Those cards cannot move together.';
    case 'same-pile':
    case 'no-move':
      return `${lead} has nowhere to go right now.`;
    case 'wrong-foundation': {
      const card = cardsIn(app.game, from).at(-1);
      const home = card === undefined ? undefined : foundationFor(app.game, card);
      const where = home === undefined ? 'another foundation' : keyLabel(pile.foundation(home));
      return `${lead} goes on ${where}. Press ${keyLabel({ kind: 'auto-foundation' })} to send it there.`;
    }
    case 'not-allowed':
      if (to?.kind === 'tableau' && from.kind === 'tableau' && held) {
        return `Nothing in ${pileName(from)} fits on ${pileName(to)}.`;
      }
      if (to === undefined || to.kind === 'foundation') return `${lead} cannot go to a foundation yet.`;
      return `${lead} cannot go on ${pileName(to)}.`;
  }
}

/** On the winning move: stop the clock, count the win once, and start the ceremony. */
export function winIfDone(app: App, now: number): App {
  if (!isWon(app.game) || app.finishedAt !== undefined) return app;
  const ms = playTime(app, now);
  let { stats, play, lastWin, outbox } = app;
  if (play !== 'won') {
    const id = { id: app.gameId, play: app.gameId, seed: app.game.seed, at: app.gameAt ?? now, limit: dealLimit(app), level: app.rated };
    const r = recordWin(stats, app.game.drawMode, ms, app.game.moves, { ...id, redeals: redealsUsed([...app.history, app.game]), hints: app.hints });
    stats = r.stats;
    lastWin = r.record;
    outbox = [...outbox, { game: r.game }];
    play = 'won';
  }
  return {
    ...app,
    finishedAt: now,
    status: 'winnable',
    stats,
    outbox,
    play,
    lastWin,
    celebrating: true,
    held: undefined,
    message: `You won! ${app.game.moves} moves in ${formatTime(ms)}.`,
  };
}

/** A new position: the solver's earlier answer no longer applies. */
export function moved(app: App, game: KlondikeState, history: readonly KlondikeState[], now: number): App {
  return recall(
    {
      ...app,
      game,
      history,
      version: app.version + 1,
      status: 'checking',
      dialog: undefined,
      defeat: undefined,
      culpritWarned: undefined,
      held: undefined,
      stall: stallFrom(game),
      stalled: false,
    },
    now,
  );
}

/**
 * Applies a game result. On success the old state goes on the undo stack and
 * the held cards are dropped. On failure the cards stay in hand so the player
 * can try another destination straight away.
 */
function commit(app: App, result: Result, now: number, onError: (e: MoveError) => string, isDraw = false): App {
  if (!result.ok) return say(app, onError(result.error));
  const refused = blocked(app, result.state);
  if (refused) return refused;
  // The first card moved makes this a played game. Drawing alone only looks through the stock.
  const counting = app.play === 'fresh' && !isDraw;
  const base: App = counting ? { ...app, play: 'counted', gameAt: app.gameAt ?? now } : app;
  // The cursor stays where the cards came from: the card turned up there, or the next one in the waste, is usually what comes next.
  let next: App = {
    ...moved(base, result.state, [...app.history, app.game], now),
    startedAt: app.startedAt ?? now,
  };
  // A move straight into a known loss keeps the dialog's empty line; any other clears the last message.
  if (next.status !== 'lost') next = { ...next, message: '' };
  if (canAutoComplete(next.game)) {
    next = {
      ...next,
      status: 'winnable',
      autoQueue: autoComplete(next.game),
      message: 'Every card is face up. Finishing the game...',
    };
  }
  return winIfDone(next, now);
}

/** "7♥", or "7♥ and the 2 cards on it". */
export function runName(app: App, from: PileId, count: number): string {
  const lead = leadCard(app, from, count);
  return count <= 1 ? lead : `${lead} and the ${count === 2 ? 'card' : `${count - 1} cards`} on it`;
}

export function pick(app: App, from: PileId, count?: number): App {
  const max = maxTake(app.game, from);
  if (max === 0) return say(app, explain(app, 'empty-source', from));
  // A foundation key leaves the cursor where it is; the arrows may have put it on the foundation already.
  const cursor = from.kind === 'foundation' ? app.cursor : from;
  const exact = count !== undefined && from.kind === 'tableau' ? Math.min(count, max) : undefined;
  const what = exact !== undefined ? runName(app, from, exact) : max > 1 ? pileName(from) : leadCard(app, from);
  const next: App = { ...app, cursor, held: { from, count: exact } };
  return { ...next, message: `Holding ${what}. ${heldWarning(next)?.text ?? 'Where does it go?'}` };
}

export function drop(app: App, to: PileId, now: number): App {
  const held = app.held!;
  const offered = liveTargets(app);
  // While places are offered, the source key once more takes the one the cursor is on.
  if (offered && samePile(held.from, to)) return drop(app, app.cursor as PileId, now);
  if (samePile(held.from, to)) return autoFrom(app, held.from, now, held.count);
  const result = place(app.game, held, to);
  // Cards that cannot go there are put back, and the cursor goes where the player pointed: the key meant that pile.
  // The wrong foundation is the exception: the card stays in hand, as the message says i sends it home.
  if (!result.ok && result.error !== 'wrong-foundation') {
    return { ...app, held: undefined, targets: undefined, selected: undefined, cursor: to, message: explain(app, result.error, held.from, to) };
  }
  return commit(app, result, now, (e) => explain(app, e, held.from, to));
}

export function drawCard(app: App, now: number): App {
  const cleared = { ...app, held: undefined };
  const next = commit(cleared, draw(app.game), now, (e) => explain(cleared, e, pile.waste), true);
  // A freshly turned card is usually the next thing to play, so the cursor follows it.
  // Recycling the waste leaves nothing there, so the cursor stays put. Drawing
  // with the cursor on the stock keeps it there, so space can draw again.
  const turned = next.game !== app.game && next.game.waste.length > 0;
  if (!turned) return next;
  const g = next.game;
  const out = g.stock.length === 0 && Number.isFinite(g.redealsLeft);
  const left = g.redealsLeft === 1 ? '1 redeal left' : `${g.redealsLeft} redeals left`;
  return {
    ...next,
    cursor: app.cursor.kind === 'stock' ? app.cursor : pile.waste,
    message: out ? `The stock is out. ${g.redealsLeft === 0 ? 'No redeals left.' : `${left}.`}` : next.message,
  };
}

/**
 * Keeps track of drawing since the last real move. The player is stalled once
 * the waste has been turned over and has grown back to where it was, so every
 * talon card has been on top since, or once a draw fails: the stock is out and
 * cannot be turned again, so it has nothing left to show.
 */
export function watchStall(before: App, after: App): App {
  if (after.finishedAt !== undefined || after.autoQueue.length > 0) return after;
  const s = before.stall;
  let stall = s;
  let stalled = before.stalled;
  if (after.game !== before.game) {
    stall = { ...s, redealt: s.redealt || before.game.stock.length === 0 };
    stalled ||= stall.redealt && after.game.waste.length >= s.waste;
  } else {
    stalled = true;
  }
  const next = { ...after, stall, stalled };
  // Said as soon as the solver agrees there is a way on; see applyVerdict.
  if (stalled && !before.stalled && next.status === 'winnable') return { ...next, message: STALLED };
  return next;
}

/** The solver's next move toward a win, whenever the player asks for it. */
export function showHint(app: App): App {
  if (app.status === 'checking') return say(app, 'Still checking this position. Ask again in a moment.');
  const move = app.hint?.version === app.version ? app.hint.move : undefined;
  if (app.status !== 'winnable' || !move) return say(app, 'No hint here: a win from this position is not confirmed.');
  const g = app.game;
  const card = cardName(move.card, app.ascii);
  const to =
    move.to.kind === 'foundation'
      ? `its foundation (${keyLabel({ kind: 'auto-foundation' })})`
      : `${pileName(pile.tableau(move.to.index))} (${keyLabel(pile.tableau(move.to.index))})`;
  // Each position's hint counts once, however often it is asked for.
  const counted = app.hintedVersion === app.version ? {} : { hints: app.hints + 1, hintedVersion: app.version };
  const base = { ...app, ...counted, held: undefined };
  switch (move.from.kind) {
    case 'talon': {
      const message = sameCard(g.waste.at(-1), move.card)
        ? `Hint: ${card} from the waste (${keyLabel(pile.waste)}) to ${to}.`
        : `Hint: draw until ${card} is on the waste, then play it to ${to}.`;
      return { ...base, cursor: pile.waste, message };
    }
    case 'tableau': {
      const from = pile.tableau(move.from.index);
      const message = `Hint: ${runName(app, from, move.count)} from ${pileName(from)} (${keyLabel(from)}) to ${to}.`;
      // Part of a run: choose just those cards, so space picks up the right ones.
      const part = move.count < maxTake(g, from) ? move.count : undefined;
      return { ...base, cursor: from, selected: part, message };
    }
    case 'foundation': {
      const f = g.foundations.findIndex((p) => sameCard(p.at(-1), move.card));
      const key = f < 0 ? '' : ` (${keyLabel(pile.foundation(f))})`;
      return { ...base, message: `Hint: take ${card} back down from its foundation${key} to ${to}.` };
    }
  }
}

/** ?: asks before showing a hint, when there is one to show; otherwise says why not. */
export function askHint(app: App): App {
  const ready = app.status === 'winnable' && app.hint?.version === app.version;
  return ready ? { ...app, held: undefined, dialog: 'hint' } : showHint(app);
}

/**
 * Where cards from `from` can go, for the player to choose from, best first:
 * the foundation, each column with cards, and one empty column (they all
 * come to the same).
 */
function choicesFor(game: KlondikeState, from: PileId, count?: number): PileId[] {
  const empty = (p: PileId) => p.kind === 'tableau' && game.tableau[p.index]!.up.length === 0 && game.tableau[p.index]!.down.length === 0;
  let emptySeen = false;
  return destinations(game, from, count).filter((p) => {
    if (!empty(p)) return true;
    if (emptySeen) return false;
    return (emptySeen = true);
  });
}

/** The targets offered, while the cards they were offered for are still in hand. */
export function liveTargets(app: App): readonly PileId[] | undefined {
  return app.targets && app.targets.held === app.held ? app.targets.to : undefined;
}

/** A spoken list: `r`, `r or s`, `r, s or j`. */
const orList = (items: readonly string[]): string =>
  items.length <= 1 ? (items[0] ?? '') : `${items.slice(0, -1).join(', ')} or ${items.at(-1)}`;

/**
 * More than one place to go: nothing moves yet. The cards are held, their
 * places light up with the cursor on the best one, and the player picks.
 */
function offerTargets(app: App, from: PileId, count: number | undefined, to: readonly PileId[]): App {
  const held: Held = { from, count };
  // As when picking up: a foundation key leaves the cursor where it was.
  const home = from.kind === 'foundation' ? app.cursor : from;
  const next: App = { ...app, held, cursor: to[0]!, selected: undefined, targets: { held, to, home } };
  const keys = orList(to.map((p) => keyLabel(p)));
  const warning = heldWarning(next);
  const ask = `Where to: ${keys}? Its key, or arrows and Enter.`;
  return { ...next, message: warning ? `${warning.text} ${ask}` : ask };
}

/**
 * The cursor only visits the offered places: once the cards are placed or put
 * back it returns to where they came from, unless the key sent it elsewhere.
 */
export function cursorHome(before: App, after: App): App {
  const done = liveTargets(before) !== undefined && after.held === undefined && after.targets === before.targets;
  return done && sameSpot(before.cursor, after.cursor) ? { ...after, cursor: before.targets!.home } : after;
}

/** Moves the cursor to the next or the previous offered place, in the order they were offered. */
export function stepTarget(app: App, to: readonly PileId[], step: 1 | -1): App {
  const at = to.findIndex((p) => sameSpot(p, app.cursor));
  return { ...app, cursor: to[(at + step + to.length) % to.length]! };
}

/**
 * Sends cards to the best spot: exactly `count` of them if given, else
 * whatever fits. A card that can go home goes home; otherwise, with more
 * than one place, asks where.
 */
export function autoFrom(app: App, from: PileId, now: number, count?: number): App {
  const choices = choicesFor(app.game, from, count);
  // The foundation comes first when it is a choice: home, without asking.
  if (choices.length > 1 && choices[0]!.kind !== 'foundation') return offerTargets(app, from, count, choices);
  if (count === undefined) return commit(app, autoMove(app.game, from), now, (e) => explain(app, e, from));
  const to = destinations(app.game, from, count)[0];
  if (!to) return say(app, `${runName(app, from, count)} ${count > 1 ? 'have' : 'has'} nowhere to go right now.`);
  return commit(app, move(app.game, from, to, count), now, () => '');
}

export function toFoundation(app: App, now: number): App {
  const from = app.held?.from ?? (app.cursor.kind === 'stock' ? pile.waste : app.cursor);
  return commit(app, moveToFoundation(app.game, from), now, (e) => explain(app, e, from, pile.foundation(0)));
}
