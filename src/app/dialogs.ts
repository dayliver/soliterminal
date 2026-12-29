/**
 * The dialogs: what each one says and offers, and the keys that choose
 * among its rows. Also the lights and animation switches the menu offers.
 */
import type { DrawMode } from '../core/klondike.ts';
import { acceptShare, declineShare, finishedGames, MAX_BATCH, SHARE_EVERY, unsent } from '../share.ts';
import { flawlessRate, statsFor, winRate } from '../stats.ts';
import { formatTime } from '../ui/help.ts';
import type { Dialog } from '../ui/layout.ts';
import { DIM_LEVELS, type DimLevel } from '../ui/theme.ts';
import { type App, close, type Dealer, type DealOffer, DIALOG_GUARD_MS, openScreen, say, untouched, WELCOME_BACK } from './state.ts';
import { culpritOf } from './verdicts.ts';
import { showHint } from './moves.ts';
import { askRestart, backToWinnable, newGame, offerDeal, openDeals, playSeed, restart, startDeal, switchDraw } from './deals.ts';

/** One row of a dialog: what it says, and what taking it does. */
interface Choice {
  readonly label: string;
  readonly act: (app: App, now: number, dealer: Dealer) => App;
}

/** What a dialog shows and offers. `cancel` is what esc does. */
interface DialogSpec {
  readonly title: string;
  readonly lines: readonly string[];
  readonly choices: readonly Choice[];
  readonly cancel: (app: App, now: number, dealer: Dealer) => App;
  readonly danger?: boolean;
}
const carryOn = (app: App): App => ({ ...close(app), message: 'Carry on.' });
const keepPlaying: Choice = { label: 'Keep playing', act: carryOn };
const quitNow = (app: App): App => ({ ...app, quit: true });

/** The menu that esc brings up: everything that is not a move. */
function menuSpec(app: App): DialogSpec {
  const other: DrawMode = app.nextDrawMode === 1 ? 3 : 1;
  return {
    title: 'Menu',
    lines: [],
    choices: [
      { label: 'Back to the game', act: close },
      { label: 'New game', act: (a, now, dealer) => (untouched(a) ? newGame(close(a), dealer, now) : { ...a, held: undefined, dialog: 'new' }) },
      { label: 'Restart this deal', act: (a) => askRestart(close(a)) },
      { label: `Draw ${other} instead`, act: (a, now, dealer) => switchDraw(close(a), dealer, now) },
      { label: 'Hint', act: (a) => showHint(close(a)) },
      { label: 'Play a seed or a recent game', act: openDeals },
      { label: 'Statistics', act: (a) => openScreen(a, { showStats: true }) },
      { label: 'Keys and rules', act: (a) => openScreen(a, { showHelp: true }) },
      { label: `Lights: ${DIM_LEVELS[nextDim(app.dim)]} (b)`, act: (a) => dimmer(close(a)) },
      { label: `Animation ${app.motion ? 'off' : 'on'} (v)`, act: (a) => switchMotion(close(a)) },
      { label: 'Quit (your game is kept)', act: quitNow },
    ],
    cancel: close,
  };
}

/** The results after a win: this game, then the record for its draw mode. */
function wonSpec(app: App): DialogSpec {
  const win = app.lastWin;
  const m = statsFor(app.stats, app.game.drawMode);
  const lines: string[] = [];
  if (win) {
    const turns = win.redeals === 0 ? 'no redeals' : win.redeals === 1 ? '1 redeal' : `${win.redeals} redeals`;
    lines.push(`${win.moves} moves in ${formatTime(win.ms)}, ${turns}.`);
    const best = [win.bestTime && 'best time', win.fewestMoves && 'fewest moves'].filter(Boolean);
    if (best.length > 0) lines.push(`New record: ${best.join(' and ')}!`);
  }
  const lost = app.stats.games.filter((g) => g.play === app.gameId && g.result === 'lost').length;
  lines.push(lost === 0 ? 'Flawless: never lost on the way.' : `A comeback after ${lost === 1 ? 'a loss' : `${lost} losses`}.`);
  lines.push(`Draw ${app.game.drawMode}: won ${m.won} of ${m.played} deals (${winRate(m)}%), flawless ${flawlessRate(m)}%.`);
  lines.push(`Streak ${m.streak}, longest ${m.bestStreak}.`);
  const look = (a: App): App => ({ ...close(a), message: 'Esc for the menu: a new deal, or choose one.' });
  return {
    title: 'You won!',
    lines,
    choices: [
      { label: 'New deal', act: (a, now, dealer) => newGame(a, dealer, now) },
      { label: 'Choose a deal', act: openDeals },
      { label: 'Statistics', act: (a) => openScreen(a, { showStats: true }) },
      { label: 'Look at the board', act: look },
      // Nothing to keep: the next start deals a new game.
      { label: 'Quit', act: quitNow },
    ],
    cancel: look,
  };
}

/** The question at each hundred games. */
function shareSpec(app: App): DialogSpec {
  const total = finishedGames(app.stats);
  const n = (x: number) => x.toLocaleString('en-US');
  const next = n((Math.floor(total / SHARE_EVERY) + 1) * SHARE_EVERY);
  // Asked after a win: either answer goes on to the results.
  const results = (a: App): App => (a.finishedAt !== undefined ? { ...a, dialog: 'won' } : close(a));
  const notNow = (a: App): App => say({ ...results(a), stats: declineShare(a.stats) }, `Not sent. You will be asked again at ${next} games.`);
  return {
    title: `You won, and that makes ${n(total)} games!`,
    lines: [
      'Send your results to Klondike research?',
      `${n(Math.min(unsent(app.stats).length, MAX_BATCH))} games: seed, mode, result, time, moves.`,
      'Nothing about you or your computer is sent.',
      `Not now asks again at ${next}, with all games.`,
    ],
    choices: [
      { label: 'Send', act: (a) => say({ ...results(a), stats: acceptShare(a.stats) }, 'Thank you! Sending your results...') },
      { label: 'Not now', act: notNow },
    ],
    cancel: notNow,
  };
}

/** The choices after a proven loss, saying how far back it may have been lost when that is more than one move. */
function lostSpec(app: App): DialogSpec {
  const snap = app.lastWinnable;
  const since = snap ? app.history.length - snap.history.length : 0;
  const culprit = culpritOf(app);
  const proven = culprit === undefined ? undefined : app.culprits.get(culprit);
  const blame = proven === true ? ['The move that lost it is blocked from now on.'] : proven === false ? ['Going that way again will be warned about first.'] : [];
  return {
    title: 'No way to win from here',
    lines: [...(since <= 1 ? ['Win chance is now 0%. Try again?'] : [`It was lost within the last ${since} moves.`, 'Going back goes to just before them.']), ...blame],
    choices: [
      ...(snap ? [{ label: 'Back to the last winnable spot', act: backToWinnable }] : []),
      { label: 'Restart this deal', act: restart },
      { label: 'New deal', act: (a, now, dealer) => newGame(a, dealer, now) },
      { label: 'Quit (your game is kept)', act: quitNow },
    ],
    cancel: (a) => a,
    danger: true,
  };
}

/** A seed was asked for on the command line while a game was kept. */
function seedSpec(app: App): DialogSpec {
  const offer = app.seedOffer;
  const keep = (a: App): App => ({ ...close(a), seedOffer: undefined, message: WELCOME_BACK });
  return {
    title: 'A game is in progress',
    lines: offer ? [`You asked for seed ${offer.seed}, Draw ${offer.drawMode}.`, 'Giving up the kept game counts as a loss.'] : [],
    choices: [
      { label: 'Carry on with the kept game', act: keep },
      { label: offer ? `Give up and play seed ${offer.seed}` : 'Give up', act: (a, now) => (a.seedOffer ? playSeed({ ...close(a), seedOffer: undefined }, a.seedOffer.seed, a.seedOffer.drawMode, now) : keep(a)) },
    ],
    cancel: keep,
  };
}

function confirmSpec(kind: 'restart' | 'new'): DialogSpec {
  return kind === 'restart'
    ? {
        title: 'Restart this deal?',
        lines: ['Every move so far will be undone.'],
        choices: [{ label: 'Restart', act: restart }, keepPlaying],
        cancel: carryOn,
      }
    : {
        title: 'Give up this game?',
        lines: ['A new deal replaces this one. It counts as a loss.'],
        choices: [{ label: 'Give up and deal a new game', act: (a, now, dealer) => newGame(a, dealer, now) }, keepPlaying],
        cancel: carryOn,
      };
}

/** ? when a hint is there to give: asked first, since seeing it is a choice. */
function hintSpec(): DialogSpec {
  return {
    title: 'Show a hint?',
    lines: ['The solver will show its next move toward a win.'],
    choices: [{ label: 'Show the hint', act: (a) => showHint(close(a)) }, keepPlaying],
    cancel: carryOn,
  };
}

/** The question x asks; a finished game has nothing to keep. */
function quitSpec(app: App): DialogSpec {
  return {
    title: 'Quit soliterminal?',
    lines: [app.finishedAt === undefined ? 'Your game is kept: run soliterminal to carry on.' : 'See you next time.'],
    choices: [{ label: 'Quit', act: quitNow }, keepPlaying],
    cancel: carryOn,
  };
}

function dealSpec(offer: DealOffer): DialogSpec {
  const playable = offer.verified || offer.preview === 'any';
  const level = offer.level === undefined ? 'Checking…' : ['Unrated', 'Easy', 'Medium', 'Hard'][offer.level];
  // The first deal of a run has no game to go back to: esc leaves the question up, and Quit quits.
  const back = (a: App): App => ({ ...a, dealOffer: undefined, dialog: offer.returnTo, choice: 0 });
  return {
    title: 'Choose a new deal',
    lines: [
      `Seed ${offer.seed} · Draw ${offer.drawMode}`,
      `Estimated difficulty: ${level}`,
      offer.verified ? 'A winning line was found.' : 'No winning line was verified.',
    ],
    choices: [
      ...(playable ? [{
        label: 'Play this deal',
        // No need to wait for the level: it is shown when it comes, and kept for the record either way.
        act: (a: App, now: number) => startDeal(a, offer.seed, offer.drawMode, offer.verified, 'New game.', now, offer.level),
      }] : []),
      { label: 'Another deal', act: (a, _now, dealer) => offerDeal(a, dealer(offer.drawMode, offer.seed), offer.drawMode, offer.initial, offer.returnTo) },
      offer.initial ? { label: 'Quit', act: quitNow } : { label: 'Cancel', act: back },
    ],
    cancel: offer.initial ? (a) => a : back,
  };
}

function specOf(app: App): DialogSpec | undefined {
  switch (app.dialog) {
    case undefined:
      return undefined;
    case 'quit':
      return quitSpec(app);
    case 'deal':
      return app.dealOffer ? dealSpec(app.dealOffer) : undefined;
    case 'hint':
      return hintSpec();
    case 'menu':
      return menuSpec(app);
    case 'won':
      return wonSpec(app);
    case 'share':
      return shareSpec(app);
    case 'lost':
      return lostSpec(app);
    case 'seed':
      return seedSpec(app);
    case 'restart':
    case 'new':
      return confirmSpec(app.dialog);
  }
}

/** The dialog as the screen draws it. */
export function dialogView(app: App): Dialog | undefined {
  const spec = specOf(app);
  if (!spec) return undefined;
  const choice = Math.min(app.choice, spec.choices.length - 1);
  return { title: spec.title, lines: spec.lines, choices: spec.choices.map((c) => c.label), selected: choice, ...(spec.danger ? { danger: true } : {}) };
}

const nextDim = (d: DimLevel): DimLevel => ((d + 1) % DIM_LEVELS.length) as DimLevel;

/** b: one step darker, and from the darkest back to normal. */
export function dimmer(app: App): App {
  const dim = nextDim(app.dim);
  const message = dim === 0 ? 'Lights back to normal.' : dim === 3 ? 'Lights: darkest. b again for normal.' : `Lights: ${DIM_LEVELS[dim]}. b again for darker.`;
  return { ...app, dim, message };
}

/** v: card animation on or off. */
export function switchMotion(app: App): App {
  return { ...app, motion: !app.motion, message: app.motion ? 'Card animation off. v turns it back on.' : 'Card animation on.' };
}

/** The letter that picks a choice: the first of its label. Each dialog keeps them distinct. */
export const choiceKey = (label: string): string => label[0]!.toLowerCase();

/**
 * Keys while a dialog is up: up and down choose, enter or space or the
 * choice's letter takes it, esc backs out. Anything else is ignored.
 */
export function handleDialog(app: App, key: string, dealer: Dealer, now: number): App {
  const spec = specOf(app);
  if (!spec) return close(app);
  const n = spec.choices.length;
  // A key already on its way when the dialog came up was meant for the board.
  const tooSoon = app.dialogAt !== undefined && now >= app.dialogAt && now - app.dialogAt < DIALOG_GUARD_MS;
  const lettered = spec.choices.findIndex((c) => choiceKey(c.label) === key);
  if (lettered >= 0) return tooSoon ? app : spec.choices[lettered]!.act({ ...app, choice: lettered }, now, dealer);
  switch (key) {
    case 'up':
    case 'down':
      return { ...app, choice: (Math.min(app.choice, n - 1) + (key === 'down' ? 1 : n - 1)) % n };
    case 'enter':
    case 'space':
      if (tooSoon) return app;
      return spec.choices[Math.min(app.choice, n - 1)]!.act(app, now, dealer);
    case 'escape':
      return spec.cancel(app, now, dealer);
    case 'z':
    case 'backspace':
      // After a loss, undo still means going back.
      return app.dialog === 'lost' ? backToWinnable(app, now) : app;
    default:
      return app;
  }
}
