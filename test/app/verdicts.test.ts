/** The app: what the solver says, warnings, losing and trying again. */
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { type App, DEFEAT_MS, abandon, animating, applyAhead, applyDealLevel, applyDeepVerdict, applyVerdict, createApp, withCulprits, handleKey, liveSuspect, offerDeal, redealsUsed, slackCheck, stampDialog, tick, viewOf } from '../../src/app/index.ts';
import { lossId, statsFor } from '../../src/stats.ts';
import { deal, draw, isWon, pile, positionKey } from '../../src/core/klondike.ts';
import { renderKlondike } from '../../src/ui/layout.ts';
import { board, cards, labels } from '../helpers.ts';
import { seeds, press, run, menu } from './play.ts';

describe('live winnability', () => {
  const position = () => board({ stock: '2C 3C', waste: '7D', tableau: ['| 8S', '| KH'] });

  test('a verified deal starts out winnable; any other starts out checking', () => {
    assert.equal(createApp(deal(1), { verified: true }).status, 'winnable');
    assert.equal(createApp(deal(1)).status, 'checking');
  });

  test('every move asks again, and late answers for older positions are ignored', () => {
    let app = createApp(position(), { verified: true });
    app = press(app, 'w', 'a');
    assert.equal(app.status, 'checking');
    const v = app.version;
    app = press(app, 'q');
    assert.equal(applyVerdict(app, v, 'lost'), app); // stale
    app = applyVerdict(app, app.version, 'winnable');
    assert.equal(app.status, 'winnable');
    assert.equal(viewOf(app, 0).status, 'winnable');
  });

  test('a proven loss shows 0% in a dialog that offers a retry', () => {
    let app = press(createApp(position(), { verified: true }), 'w', 'a');
    app = applyVerdict(app, app.version, 'lost');
    assert.equal(app.status, 'lost');
    assert.equal(app.dialog, 'lost');
    const dialog = viewOf(app, 0).dialog!;
    assert.equal(dialog.danger, true);
    assert.match(dialog.lines.join(' '), /0%.*Try again\?/);
    assert.deepEqual(dialog.choices, ['Back to the last winnable spot', 'Restart this deal', 'New deal', 'Quit (your game is kept)']);
    // Other keys do nothing while the question is up.
    assert.equal(press(app, 's'), app);
  });

  test('giving up a lost game records the move that lost it; giving up a live one does not', () => {
    let app = press(createApp(position(), { verified: true }), 'w', 'a', 's', 's'); // counted from the first card moved
    app = applyVerdict(app, app.version, 'lost');
    const lost = abandon(app, 50_000).stats.games[0]!;
    assert.equal(lost.result, 'lost');
    assert.equal(lost.lostAt, 1); // the deal was winnable, the first move lost it
    const live = press(createApp(position(), { verified: true }), 'w', 'a');
    assert.equal(abandon(live, 50_000).stats.games[0]!.lostAt, undefined);
    assert.equal(abandon(live, 50_000).stats.games[0]!.limit, null); // the hand-built board has no redeal limit
  });

  test('a dialog that comes up on its own does not take a key already on its way', () => {
    let app = handleKey(createApp(position(), { verified: true }), 'w', 40_000, seeds());
    app = handleKey(app, 'a', 41_000, seeds());
    // The loss arrives from the solver while the player is still pressing keys.
    app = stampDialog(app, applyVerdict(app, app.version, 'lost'), 50_000);
    assert.equal(app.dialog, 'lost');
    assert.equal(app.choice, 0);
    assert.equal(handleKey(app, 'enter', 50_200, seeds()).dialog, 'lost'); // meant for the board
    assert.equal(handleKey(app, 'enter', 51_000, seeds()).dialog, undefined); // now it answers
  });

  test('a dialog the player opens answers at once, starting on its first choice', () => {
    let app = press(createApp(deal(1)), 's', 's');
    app = handleKey(app, 'escape', 50_000, seeds());
    app = handleKey(app, 'down', 50_100, seeds());
    app = handleKey(app, 'enter', 50_200, seeds());
    assert.deepEqual([app.dialog, app.choice], ['new', 0]);
    assert.equal(handleKey(app, 'space', 50_300, seeds()).game.seed, 1000);
  });

  test('z goes back to the last position proven winnable, even several moves ago', () => {
    let app = createApp(position(), { verified: true });
    app = press(app, 'w', 'a'); // 7D onto 8S, never judged
    app = press(app, 'q'); // draw 3C
    app = applyVerdict(app, app.version, 'lost');
    app = press(app, 'z');
    assert.equal(app.dialog, undefined);
    assert.equal(app.status, 'winnable');
    assert.equal(labels(app.game.waste), '7D');
    assert.equal(app.history.length, 0);
  });

  test('after a loss, the choices restart at once or deal a new one', () => {
    let app = press(createApp(position(), { verified: true }), 'w', 'a');
    app = applyVerdict(app, app.version, 'lost');
    assert.equal(app.dialog, 'lost');
    const restarted = press(app, 'down', 'enter');
    assert.deepEqual([restarted.history.length, restarted.game.moves], [0, 0]);
    assert.equal(restarted.status, 'winnable');
    assert.equal(restarted.dialog, undefined);
    assert.equal(press(app, 'down', 'down', 'enter').game.seed, 1000);
  });

  test('esc leaves the loss dialog up and drawing cannot advance the board', () => {
    const playing = press(createApp(position(), { verified: true }), 'w', 'a');
    const lost = applyVerdict(playing, playing.version, 'lost');
    const after = press(lost, 'escape', 'q');
    assert.equal(after.dialog, 'lost');
    assert.equal(after.status, 'lost');
    assert.equal(after.game, lost.game);
    assert.equal(after.stats, lost.stats);
  });

  test('a loss without a known winnable position offers restart and a new deal', () => {
    const playing = press(createApp(deal(5)), 'q');
    const lost = applyVerdict(playing, playing.version, 'lost');
    assert.deepEqual(viewOf(lost, 0).dialog?.choices, ['Restart this deal', 'New deal', 'Quit (your game is kept)']);
    assert.equal(press(lost, 'z').dialog, 'lost');
    assert.equal(press(lost, 'n').game.seed, 1000);
  });

  test('a solver loss replaces the help screen with the retry choices', () => {
    const playing = press(createApp(position(), { verified: true }), 'w', 'a', ...menu('help'));
    assert.equal(playing.showHelp, true);
    const lost = applyVerdict(playing, playing.version, 'lost');
    assert.equal(lost.showHelp, false);
    assert.equal(lost.dialog, 'lost');
    assert.equal(press(lost, 'z').status, 'winnable');
  });

  test('new deal preview shows the rating when it comes and only records a loss when accepted', () => {
    const dealer = () => ({ seed: 1000, verified: true, preview: 'verified' as const });
    const playing = press(createApp(position(), { verified: true }), 'w', 'a', ...menu('new'));
    const offered = handleKey(playing, 'enter', 50_000, dealer);
    assert.equal(offered.dialog, 'deal');
    assert.match(viewOf(offered, 0).dialog!.lines.join(' '), /Seed 1000.*Checking/);
    // Play does not wait for the rating; the level is kept with the deal when it comes.
    const early = press(offered, 'enter');
    assert.equal(early.game.seed, 1000);
    assert.equal(early.rated, undefined);
    assert.equal(applyDealLevel(early, 1000, 1, 2).rated, 2);
    assert.equal(applyDealLevel(early, 1001, 1, 2).rated, undefined);
    assert.equal(applyDealLevel(offered, 1000, 1, 3).dealOffer?.level, 3);
    assert.equal(press(offered, 'escape').game, playing.game);
    assert.equal(offered.stats, playing.stats);

    const rated = { ...offered, dealOffer: { ...offered.dealOffer!, level: 3 as const } };
    assert.match(viewOf(rated, 0).dialog!.lines.join(' '), /Hard/);
    const skipped = handleKey(rated, 'a', 51_000, (mode, skip) => {
      assert.deepEqual([mode, skip], [1, 1000]);
      return { seed: 1001, verified: true, preview: 'verified' };
    });
    assert.equal(skipped.dealOffer?.seed, 1001);
    assert.equal(skipped.stats, playing.stats);
    const accepted = press(rated, 'p');
    assert.equal(accepted.game.seed, 1000);
    assert.equal(accepted.stats.games[0]?.result, 'lost');
    // The level found for the offer goes on the record of the game played, so it is not rated again.
    assert.equal(accepted.rated, 3);
    assert.equal(abandon({ ...accepted, play: 'counted' }).stats.games[0]?.level, 3);
  });

  test('cancelling an offer made by switching the draw mode changes nothing, the message included', () => {
    const dealer = (mode: 1 | 3) => ({ seed: 2000 + mode, verified: true, preview: 'verified' as const });
    const start = createApp(deal(5), { verified: true });
    const offered = handleKey(handleKey(start, 'escape', 1_000, dealer), 'd', 2_000, dealer);
    assert.deepEqual([offered.dialog, offered.dealOffer?.drawMode], ['deal', 3]);
    const back = handleKey(offered, 'c', 3_000, dealer);
    assert.deepEqual([back.dialog, back.game, back.nextDrawMode], [undefined, start.game, 1]);
    assert.doesNotMatch(back.message, /Draw 3/);
  });

  test('the first offer of a run: the board behind is the deal offered, and esc does not quit', () => {
    const app = createApp(deal(5), { verified: true });
    const offered = offerDeal(app, { seed: 5, verified: true, preview: 'verified' }, 1, true);
    assert.equal(press(offered, 'escape').dialog, 'deal');
    assert.equal(press(offered, 'escape').quit, false);
    const other = handleKey(offered, 'a', 50_000, () => ({ seed: 77, verified: true, preview: 'verified' }));
    assert.deepEqual([other.dealOffer?.seed, other.game.seed], [77, 77]);
    assert.equal(other.stats.games.length, 0);
    assert.equal(handleKey(other, 'q', 51_000, () => ({ seed: 1, verified: true })).quit, true);
  });

  test('a random deal without a verified win can be skipped at startup', () => {
    const app = createApp(deal(5));
    const offered = offerDeal(app, { seed: 5, verified: false, preview: 'verified' }, 1, true);
    assert.deepEqual(viewOf(offered, 0).dialog!.choices, ['Another deal', 'Quit']);
    assert.equal(press(offered, 'escape').quit, false);
  });

  test('restart from the menu asks first; enter or space confirms, esc cancels', () => {
    let app = press(createApp(deal(5)), 'q');
    app = press(app, ...menu('restart'));
    assert.equal(app.dialog, 'restart');
    assert.equal(viewOf(app, 0).dialog?.title, 'Restart this deal?');
    for (const yes of ['enter', 'space']) assert.equal(press(app, yes).game.moves, 0, yes);
    assert.equal(press(app, 'escape').game.moves, 1);
    assert.equal(press(app, 'down', 'enter').game.moves, 1);
    assert.match(press(createApp(deal(5)), ...menu('restart')).message, /already at the start/);
  });

  test('a won game is not started over', () => {
    const app = { ...press(createApp(deal(5)), 'q'), finishedAt: 1, play: 'won' as const };
    const after = press(app, ...menu('restart'));
    assert.equal(after.game, app.game);
    assert.match(after.message, /This deal is won/);
  });

  test('redeals used count the turns of the waste along the way', () => {
    let s = deal(5, 1, 3);
    const states = [s];
    for (let i = 0; i < 25 * 2; i++) { // 24 draws and a redeal, twice
      const r = draw(s);
      if (r.ok) states.push((s = r.state));
    }
    assert.equal(redealsUsed(states), 2);
  });

  test('no command key collides with a pile key', async () => {
    const { pileForKey } = await import('../../src/ui/keymap.ts');
    for (const k of ['z', 'x', 'tab', '?', 'space', 'enter', 'escape', 'backspace', 'left', 'right', 'up', 'down', 'ctrl+q', 'ctrl+c']) {
      assert.equal(pileForKey(k), undefined, k);
    }
  });

  test('the header shows the verdict', () => {
    const s = deal(1);
    const header = (status: 'winnable' | 'lost' | 'checking' | 'unclear') =>
      renderKlondike(s, { cursor: pile.tableau(0), status }).toText().split('\n')[0]!;
    assert.match(header('winnable'), /Win ✓$/);
    assert.match(header('checking'), /Win …$/);
    assert.match(header('unclear'), /Win \?$/);
    assert.match(header('lost'), /Win 0%$/);
  });

  test('only an undecided verdict highlights the header while the cards keep their colors', () => {
    const game = deal(1);
    const cursor = pile.tableau(0);
    const normal = renderKlondike(game, { cursor, status: 'winnable' });
    const unclear = renderKlondike(game, { cursor, status: 'unclear' });
    assert.equal(unclear.get(0, 0).bg, 'warning');
    assert.equal(unclear.get(unclear.width - 2, 0).bg, 'warning');
    assert.equal(unclear.get(unclear.width - 2, 0).bold, true);
    assert.equal(normal.get(0, 0).bg, 'none');
    for (let y = 1; y < unclear.height; y++) {
      for (let x = 0; x < unclear.width; x++) assert.deepEqual(unclear.get(x, y), normal.get(x, y));
    }
  });
});

describe('positions the quick check cannot settle', () => {
  /** A verified deal, then three draws; the first two judged winnable, the third unclear. */
  const setup = () => {
    let app = createApp(deal(5), { verified: true });
    app = press(app, 'q');
    app = applyVerdict(app, app.version, 'winnable');
    app = press(app, 'q');
    app = applyVerdict(app, app.version, 'unclear');
    return app;
  };

  test('the first unclear position after a winnable one is suspected, with a warning', () => {
    const app = setup();
    assert.equal(app.status, 'unclear');
    assert.equal(liveSuspect(app)?.game, app.game);
    assert.match(app.message, /not confirmed yet/);
    // Later unclear positions keep the first one as the suspect, and do not warn again.
    let later = press(app, 'q');
    later = applyVerdict(later, later.version, 'unclear');
    assert.equal(liveSuspect(later)?.game, app.game);
    assert.equal(later.message, '');
  });

  test('a loss proven there is a loss now, several moves on', () => {
    const app = setup();
    let later = press(app, 'q', 'q');
    later = applyDeepVerdict(later, app.game, 'lost');
    assert.equal(later.status, 'lost');
    assert.equal(later.dialog, 'lost');
    const d = viewOf(later, 0).dialog!;
    assert.match(d.lines.join(' '), /lost within the last 3 moves\. Going back goes to just before them/);
    // z goes back to the last winnable position, before the suspect.
    const back = press(later, 'z');
    assert.equal(back.history.length, 1);
    assert.equal(back.status, 'winnable');
  });

  test('a win proven there moves the point to go back to forward', () => {
    const app = setup();
    const later = applyDeepVerdict(press(app, 'q'), app.game, 'winnable');
    assert.equal(later.lastWinnable?.game, app.game);
    assert.equal(later.suspect, undefined);
  });

  test('undoing past the suspect, or a winnable verdict, drops it', () => {
    const app = setup();
    const undone = press(app, 'z');
    assert.equal(liveSuspect(undone), undefined);
    assert.equal(applyDeepVerdict(undone, app.game, 'lost').status, undone.status); // too late to matter
    let later = press(app, 'q');
    later = applyVerdict(later, later.version, 'winnable');
    assert.equal(later.suspect, undefined);
  });
});

describe('known positions and looking ahead', () => {
  // 7D can go on 8S (a) or 8C (s). Say a is proven lost and s winnable.
  const position = () => board({ stock: '2C', waste: '7D', tableau: ['| 8S', '| 8C'] });
  const after = (app: App, keys: string[]) => press(app, ...keys).game;
  const start = () => createApp(position(), { verified: true });
  const onQ = after(start(), ['w', 'a']);
  const onW = after(start(), ['w', 's']);

  test('a move into a position found lost a move ahead loses at once, and z takes back just that move', () => {
    let app = applyAhead(start(), onQ, 'lost');
    app = press(app, 'w', 'a');
    assert.equal(app.status, 'lost');
    assert.equal(app.dialog, 'lost');
    assert.deepEqual(viewOf(app, 0).dialog!.lines, ['Win chance is now 0%. Try again?', 'The move that lost it is blocked from now on.']);
    app = press(app, 'z');
    assert.equal(app.history.length, 0);
    assert.equal(labels(app.game.waste), '7D');
    assert.equal(app.status, 'winnable');
  });

  test('a known winnable position is settled without asking the solver', () => {
    const app = press(applyAhead(start(), onW, 'winnable'), 'w', 's');
    assert.equal(app.status, 'winnable');
    assert.equal(app.lastWinnable?.game, app.game);
  });

  test('picking up cards with a known losing place to go warns, without saying which', () => {
    const app = press(applyAhead(start(), onQ, 'lost'), 'w');
    assert.match(app.message, /Holding 7♦\. Careful: one of its two places loses the game\./);
    // With nowhere safe, it says so.
    const doomed = press(applyAhead(applyAhead(start(), onQ, 'lost'), onW, 'lost'), 'w');
    assert.match(doomed.message, /wherever it goes, the game is lost/);
  });

  test('the warning stands out: a red line with a warning sign, and the sign in the header', () => {
    const app = press(applyAhead(start(), onQ, 'lost'), 'w');
    const view = viewOf(app, 0);
    assert.deepEqual(view.danger, { message: true, multiple: true });
    const warning = renderKlondike(app.game, view);
    const text = warning.toText();
    assert.match(text.split('\n')[0]!, /Win ⚠$/);
    assert.match(text, /⚠ Holding 7♦\. Careful/);
    // Nothing in hand, or nothing known to lose: the tick and the usual prompt.
    assert.equal(viewOf(press(app, 'escape'), 0).danger, undefined);
    const calm = viewOf(press(start(), 'w'), 0);
    assert.equal(calm.danger, undefined);
    const board = renderKlondike(start().game, calm);
    assert.match(board.toText().split('\n')[0]!, /Win ✓$/);
    assert.equal(warning.get(0, 0).bg, 'warning');
    assert.equal(warning.get(0, 3).bg, 'warning');
    assert.equal(warning.get(warning.width - 1, 3).bg, 'warning');
    assert.equal(board.get(0, 3).bg, 'none');
    for (let x = 1; x < warning.width - 1; x++) {
      assert.deepEqual(warning.get(x, 3), board.get(x, 3));
    }
    const back = press(app, 'escape');
    assert.equal(renderKlondike(back.game, viewOf(back, 0)).get(0, 3).bg, 'none');
  });

  test('a win that needs every redeal left is marked: no redeal to spare', () => {
    const app = createApp(deal(1), { verified: true });
    const less = slackCheck(app)!;
    assert.equal(less.redealsLeft, app.game.redealsLeft - 1);
    assert.equal(viewOf(app, 0).tight, undefined); // not known yet
    const tight = applyAhead(app, less, 'lost');
    assert.equal(viewOf(tight, 0).tight, true);
    assert.equal(slackCheck(tight), undefined); // asked once
    assert.match(renderKlondike(tight.game, viewOf(tight, 0)).toText().split('\n')[0]!, /Win ✓!$/);
    // A redeal to spare: the plain tick. Without redeals left, or without a limit, nothing to ask.
    assert.equal(viewOf(applyAhead(app, less, 'winnable'), 0).tight, undefined);
    assert.equal(slackCheck(createApp(deal(1, 1, 0), { verified: true })), undefined);
    assert.equal(slackCheck(createApp(deal(1, 1, Infinity), { verified: true })), undefined);
    // Holding cards with a losing place to go outranks it.
    assert.equal(viewOf({ ...tight, status: 'checking' }, 0).tight, undefined);
  });

  test('a loss found while the cards are in hand warns straight away', () => {
    let app = press(start(), 'w');
    assert.match(app.message, /Where does it go\?/);
    app = applyAhead(app, onQ, 'lost');
    assert.match(app.message, /Careful/);
    // A winnable answer changes nothing on screen.
    assert.equal(applyAhead(press(start(), 'w'), onW, 'winnable').message, press(start(), 'w').message);
  });

  test('a loss found late is remembered: the same move again is blocked', () => {
    let app = press(start(), 'w', 'a');
    app = applyVerdict(app, app.version, 'unclear');
    app = press(app, 'q'); // played on before the long look came back
    const suspect = liveSuspect(app)!.game;
    app = applyDeepVerdict(app, suspect, 'lost');
    assert.equal(app.dialog, 'lost');
    app = press(app, 'z'); // back to before 7♦ went on q
    assert.equal(app.history.length, 0);
    app = press(app, 'w');
    assert.match(app.message, /Careful/);
    app = press(app, 'a');
    assert.equal(app.dialog, undefined);
    assert.equal(app.history.length, 0);
    assert.deepEqual(app.held?.from, pile.waste); // still in hand, to put somewhere else
    assert.match(app.message, /lost the game last time, so it is blocked/);
  });

  test('restarting the deal keeps what is known; a new deal forgets it', () => {
    // A real deal, so a restart deals the same cards again.
    const fresh = createApp(deal(5), { verified: true });
    const drawn = press(fresh, 'q').game;
    let app = applyAhead(press(fresh, 'q', 'q'), drawn, 'lost');
    app = press(app, ...menu('restart'), 'enter', 'q');
    assert.equal(app.dialog, 'lost');
    assert.equal(press(app, 'down', 'down', 'enter').known.size, 0); // New deal, from the loss choices
  });

  test('an answer for the position the player has just moved to settles it', () => {
    let app = press(start(), 'w', 'a');
    assert.equal(app.status, 'checking');
    app = applyAhead(app, onQ, 'lost');
    assert.equal(app.dialog, 'lost');
  });
});

describe('losing and trying again', () => {
  // Two queens to go home. Sending Q♠ first is said to lose; drawing Q♣ first wins.
  const position = () =>
    board({
      stock: 'QC',
      foundations: [
        'AS 2S 3S 4S 5S 6S 7S 8S 9S XS JS',
        'AH 2H 3H 4H 5H 6H 7H 8H 9H XH JH QH KH',
        'AD 2D 3D 4D 5D 6D 7D 8D 9D XD JD QD KD',
        'AC 2C 3C 4C 5C 6C 7C 8C 9C XC JC',
      ],
      tableau: ['| KS', '| KC', '| QS'],
    });
  const start = () => createApp(position(), { verified: true });
  /** Q♠ home, then the solver proves the loss. */
  const lost = (app = start(), now = 50_000) => {
    const moved = press(app, 'd', 'd');
    return applyVerdict(moved, moved.version, 'lost', undefined, now);
  };

  test('lost, then won: one deal, a comeback; a restart on the way keeps the play and its clock', () => {
    const before = lost();
    const restarted = press(before, 'r');
    assert.equal(restarted.gameId, before.gameId); // the same play of the deal
    assert.equal(restarted.startedAt, before.startedAt); // and its clock runs on
    let app = press(before, 'z', 'q', 'w', 'w');
    let now = 300_000;
    while (app.autoQueue.length > 0) app = tick(app, (now += 60));
    assert.equal(isWon(app.game), true);
    assert.deepEqual(app.stats.games.map((g) => [g.result, g.play]), [['won', before.gameId], ['lost', before.gameId]]);
    const m = statsFor(app.stats, 1);
    assert.deepEqual([m.played, m.won, m.flawless, m.streak], [1, 1, 0, 1]);
    app = { ...app, celebrating: false, dialog: 'won' as const };
    assert.match(viewOf(app, now).dialog!.lines.join(' '), /A comeback after a loss\./);
  });

  test('a proven loss goes on record at once, named after the play and where it was lost', () => {
    const app = lost();
    assert.equal(app.play, 'fresh');
    const games = app.outbox.flatMap((e) => ('game' in e ? [e.game] : []));
    assert.equal(games.length, 1);
    assert.equal(games[0]!.result, 'lost');
    assert.equal(games[0]!.lostAt, 1);
    assert.equal(games[0]!.id, lossId(app.gameId, positionKey(app.game)));
    assert.equal(statsFor(app.stats, 1).played, 1);
    // Leaving now does not count it twice: not from the choices, and not later.
    assert.equal(statsFor(press(app, 'down', 'down', 'enter').stats, 1).played, 1);
    assert.equal(abandon(app).outbox.length, app.outbox.length);
    // Another window proving the same loss of the same play names it the same.
    assert.equal(lost({ ...start(), gameId: app.gameId }).stats.games[0]!.id, games[0]!.id);
  });

  test('the losing move is blocked after going back, and the win that follows counts as well', () => {
    let app = press(lost(), 'z');
    assert.equal(app.status, 'winnable');
    app = press(app, 'd', 'd');
    assert.equal(app.history.length, 0);
    assert.match(app.message, /blocked/);
    // Q♣ first instead: then every card is face up and the game plays itself out.
    app = press(app, 'escape', 'q', 'w', 'w');
    let now = 200_000;
    while (app.autoQueue.length > 0) app = tick(app, (now += 60));
    assert.equal(isWon(app.game), true);
    assert.deepEqual(app.stats.games.map((g) => g.result), ['won', 'lost']);
    assert.equal(app.stats.games[0]!.id, app.gameId);
    assert.equal(statsFor(app.stats, 1).streak, 1);
  });

  test('after going back, the next card moved makes it a game under way again', () => {
    const app = press(lost(), 'z');
    assert.equal(app.play, 'fresh');
    assert.equal(press(app, 'q').play, 'fresh'); // drawing only looks
    const busy = press(app, 'a', 'f'); // K♠ to the empty column 4
    assert.equal(busy.play, 'counted');
    assert.equal(busy.gameId, app.gameId);
  });

  test('a move only suspected of losing is warned about once, then allowed', () => {
    const suspect = positionKey(press(start(), 'd', 'd').game);
    let app = withCulprits(start(), [{ key: suspect, proven: false }]);
    app = press(app, 'd', 'd');
    assert.equal(app.history.length, 0);
    assert.match(app.message, /Do it again to go ahead anyway/);
    app = press(app, 'd', 'd');
    assert.equal(app.history.length, 1);
    // Proven later, it is blocked from then on.
    app = applyAhead(press(app, 'z'), app.game, 'lost');
    assert.equal(app.culprits.get(suspect), true);
    assert.deepEqual(app.culpritOutbox, [{ key: suspect, proven: true }]);
  });

  test('culprits from another window are taken in; proven wins over suspected', () => {
    const k = positionKey(press(start(), 'd', 'd').game);
    let app = withCulprits(start(), [{ key: k, proven: false }]);
    app = withCulprits(app, [{ key: k, proven: true }]);
    assert.equal(app.culprits.get(k), true);
    assert.equal(withCulprits(app, [{ key: k, proven: false }]), app);
    assert.equal(app.culpritOutbox.length, 0); // read in, not to be written again
  });

  test('restarting keeps the culprits; a new deal starts without them', () => {
    const app = lost();
    assert.equal(app.culprits.size, 1);
    assert.equal(press(app, 'down', 'enter').culprits.size, 1); // Restart this deal
    assert.equal(press(app, 'down', 'down', 'enter').culprits.size, 0); // New deal
  });

  test('the board shakes and fades behind the dialog, and holds faded until it is answered', () => {
    const app = lost(undefined, 50_000);
    assert.equal(app.dialog, 'lost');
    assert.equal(animating(app), true);
    assert.equal(viewOf(app, 50_100).defeat, 100);
    const done = tick(app, 50_000 + DEFEAT_MS);
    assert.equal(animating(done), false);
    assert.equal(viewOf(done, 99_000).defeat, DEFEAT_MS);
    assert.ok(renderKlondike(done.game, viewOf(done, 99_000)).toText().includes('No way to win'));
    assert.equal(viewOf(press(done, 'escape'), 99_000).defeat, DEFEAT_MS);
    assert.equal(viewOf(press(done, 'z'), 99_000).defeat, undefined);
  });
});
