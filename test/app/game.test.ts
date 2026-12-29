/** The app: the menu, finishing a game, the screen size, the clock and the lights. */
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { type App, CEREMONY_MS, abandon, choiceKey, animating, applyVerdict, createApp, handleKey, playTime, tick, viewOf } from '../../src/app/index.ts';
import { statsFor } from '../../src/stats.ts';
import { deal, draw, isWon, pile } from '../../src/core/klondike.ts';
import { normalizeKey } from '../../src/ui/input.ts';
import { MIN_WIDTH, minScreenHeight, renderKlondike, screenHeight } from '../../src/ui/layout.ts';
import { board, cards, labels } from '../helpers.ts';
import { seeds, press, run, MENU, menu } from './play.ts';

describe('game controls', () => {
  test('undo walks back one move at a time', () => {
    let app = press(run(board({ waste: '7D', stock: '2C', tableau: ['| 8S'] })), 'w', 'a', 'q');
    assert.equal(app.history.length, 2);
    app = press(app, 'z');
    assert.equal(labels(app.game.tableau[0]!.up), '8S 7D');
    app = press(app, 'backspace');
    assert.equal(labels(app.game.waste), '7D');
    assert.equal(press(app, 'z').message, 'Nothing to undo.');
  });

  test('a new game from the menu asks in a dialog once a game is under way', () => {
    assert.equal(press(createApp(deal(1)), ...menu('new')).game.seed, 1000); // untouched: no question
    let app = press(createApp(deal(1)), 's', 's');
    app = press(app, ...menu('new'));
    assert.equal(app.dialog, 'new');
    assert.equal(app.game.seed, 1);
    assert.equal(press(app, 'enter').game.seed, 1000);
    assert.equal(press(app, 'space').game.seed, 1000);
    // Down to "Keep playing", then enter, keeps the game.
    assert.equal(press(app, 'down', 'enter').game.seed, 1);
    // Keys the dialog does not offer are ignored; esc closes it.
    assert.equal(press(app, 'a'), app);
    const kept = press(app, 'escape');
    assert.equal(kept.dialog, undefined);
    assert.equal(kept.game.seed, 1);
  });

  test('the cursor stays where the cards came from, on the card turned up there', () => {
    const s = board({ tableau: ['| 9C', '', '', '2S 3S | 9H', '', 'KD | 8S'] });
    // Enter on h (the cursor starts on a; five steps right) sends 8♠ onto 9♥ on f.
    let app = press(run(s), 'right', 'right', 'right', 'right', 'right', 'enter');
    assert.equal(labels(app.game.tableau[3]!.up), '9H 8S');
    // The cursor is still on h, where K♦ has turned up: the next card to play.
    assert.deepEqual(app.cursor, pile.tableau(5));
    assert.equal(labels(app.game.tableau[5]!.up), 'KD');
    // With pile keys, the cursor goes to the pile picked from, and stays there.
    app = press(run(s), 'h', 'h');
    assert.deepEqual(app.cursor, pile.tableau(5));
    // From the waste: the cursor stays on the waste, for the next card there.
    app = press(run(board({ waste: '6C 7D', tableau: ['', '', '', '', '', '| 8S'] })), 'up', 'right', 'enter');
    assert.equal(labels(app.game.tableau[5]!.up), '8S 7D');
    assert.deepEqual(app.cursor, pile.waste);
    // To a foundation: the cursor stays put.
    app = press(run(board({ tableau: ['| AS', '| 5D'] })), 'a', 'i');
    assert.equal(app.game.foundations[0]!.length, 1);
    assert.deepEqual(app.cursor, pile.tableau(0)); // where the ace was picked up
  });

  test('drawing moves the cursor to the waste; recycling does not', () => {
    let app = press(createApp(deal(1)), 'right', 'right');
    assert.deepEqual(app.cursor, pile.tableau(2));
    app = press(app, 'q');
    assert.deepEqual(app.cursor, pile.waste);
    // Then space picks the new card up.
    assert.deepEqual(press(app, 'space').held?.from, pile.waste);
    // Recycling empties the waste: the cursor stays where it was.
    const empty = { ...app, game: { ...app.game, stock: [], waste: app.game.waste }, cursor: pile.tableau(4) };
    const recycled = press(empty, 'q');
    assert.equal(recycled.game.waste.length, 0);
    assert.deepEqual(recycled.cursor, pile.tableau(4));
  });

  test('esc puts held cards back first, otherwise brings up the menu; esc again closes it', () => {
    let app = press(createApp(deal(1)), 'a');
    assert.ok(app.held);
    app = press(app, 'escape');
    assert.equal(app.held, undefined);
    assert.equal(app.dialog, undefined);
    app = press(app, 'escape');
    assert.equal(app.dialog, 'menu');
    assert.equal(app.choice, 0);
    assert.equal(press(app, 'down', 'down').choice, 2);
    assert.equal(press(app, 'up').choice, MENU.length - 1); // round from the top to the bottom
    assert.equal(press(app, 'escape').dialog, undefined);
    assert.equal(press(app, 'enter').dialog, undefined); // Resume
  });

  test('tab switches card size, kept across deals', () => {
    let app = press(createApp(deal(1)), 'tab');
    assert.equal(app.compact, true);
    assert.match(app.message, /Compact/);
    assert.equal(press(app, ...menu('new')).compact, true); // untouched deal, so it deals at once
    assert.equal(press(app, 'tab').compact, false);
    assert.equal(createApp(deal(1), { compact: true }).compact, true);
  });

  test('the menu switches draw mode now on an untouched deal, else from the next game', () => {
    assert.equal(press(createApp(deal(1)), ...menu('draw')).game.drawMode, 3);
    const busy = press(createApp(deal(1)), 's', 's', ...menu('draw'));
    assert.equal(busy.game.drawMode, 1);
    assert.equal(busy.nextDrawMode, 3);
    assert.equal(press(busy, ...menu('new'), 'enter').game.drawMode, 3);
  });

  test('a card moved and taken back is still a game under way: switching draw mode does not give it up', () => {
    // Find a deal where a column card can move, move it, and undo.
    for (let seed = 1; seed < 100; seed++) {
      const moved = ['a', 's', 'd', 'f', 'g', 'h', 'j'].map((k) => press(createApp(deal(seed)), k, k)).find((a) => a.play === 'counted');
      if (!moved) continue;
      const back = press(moved, 'z');
      assert.equal(back.game.moves, 0);
      const switched = press(back, ...menu('draw'));
      assert.equal(switched.game.seed, seed);
      assert.equal(switched.outbox.length, 0);
      return;
    }
    assert.fail('no deal with a column move');
  });

  test('help opens from the menu and any key closes it without acting', () => {
    let app = press(run(board({ stock: '2C' })), ...menu('help'));
    assert.equal(app.showHelp, true);
    app = press(app, 'q');
    assert.equal(app.showHelp, false);
    assert.equal(app.game.stock.length, 1);
  });

  test('e, over the gap in the top row, says there is nothing there', () => {
    const app = press(createApp(deal(1)), 'e');
    assert.match(app.message, /nothing there/);
    assert.deepEqual(app.game, createApp(deal(1)).game);
  });

  test('a letter picks a choice at once: the first of its label, distinct in every dialog', () => {
    const app = run(board({ tableau: ['| 8S'] }));
    const kinds = ['menu', 'restart', 'new', 'lost', 'won', 'share', 'seed', 'quit', 'hint'] as const;
    for (const dialog of kinds) {
      const d = viewOf({ ...app, dialog, choice: 0, seedOffer: { seed: 5, drawMode: 1 }, lastWin: undefined }, 0).dialog!;
      const keys = d.choices.map((c) => choiceKey(c));
      assert.equal(new Set(keys).size, keys.length, `${dialog}: ${d.choices.join(', ')}`);
      assert.ok(keys.every((k) => /^[a-z]$/.test(k)), dialog);
    }
    // In the menu: s for Statistics, d for the draw mode, q to quit; arrows and enter still work.
    assert.equal(press(app, 'escape', 's').showStats, true);
    assert.equal(press(app, 'escape', 'd').nextDrawMode, 3);
    assert.equal(press(app, 'escape', 'q').quit, true);
    assert.equal(press(app, 'escape', 'k').showHelp, true);
    assert.equal(press(app, 'escape', 'b').dialog, undefined);
    // A letter no choice starts with does nothing; inside a dialog it never reaches the board.
    const asked = press(app, 'escape', 'w');
    assert.deepEqual([asked.dialog, asked.game], ['menu', app.game]);
  });

  test('ctrl+q and ctrl+c quit at once; so does Quit in the menu', () => {
    assert.equal(press(run(board({})), 'ctrl+q').quit, true);
    assert.equal(press(run(board({})), 'ctrl+c').quit, true);
    assert.equal(press(run(board({})), ...menu('quit')).quit, true);
  });

  test('x asks before quitting: enter or space quits, esc or Keep playing stays', () => {
    const asked = press(run(board({ tableau: ['| 8S'] })), 'a', 'x');
    assert.equal(asked.dialog, 'quit');
    assert.equal(asked.held, undefined);
    assert.match(viewOf(asked, 0).dialog!.lines[0]!, /kept/);
    assert.equal(press(asked, 'a').quit, false); // other keys do nothing
    for (const yes of ['enter', 'space']) assert.equal(press(asked, yes).quit, true, yes);
    for (const keys of [['escape'], ['down', 'enter']]) {
      const stay = press(asked, ...keys);
      assert.deepEqual([stay.dialog, stay.quit], [undefined, false]);
    }
  });

  test('the clock starts on the first move', () => {
    let app = run(board({ waste: 'AS' }));
    assert.equal(viewOf(app, 99_000).elapsedMs, 0);
    app = handleKey(app, 'w', 50_000, seeds());
    app = handleKey(app, 'i', 50_000, seeds());
    assert.equal(app.game.foundations[0]!.length, 1);
    assert.equal(viewOf(app, 53_000).elapsedMs, 3000);
  });
});

describe('finishing', () => {
  // Everything is face up and the stock is gone, so the next move triggers auto-complete.
  const endgame = () =>
    run(board({
      foundations: [
        'AS 2S 3S 4S 5S 6S 7S 8S 9S XS JS',
        'AH 2H 3H 4H 5H 6H 7H 8H 9H XH JH QH',
        'AD 2D 3D 4D 5D 6D 7D 8D 9D XD JD QD KD',
        'AC 2C 3C 4C 5C 6C 7C 8C 9C XC JC',
      ],
      tableau: ['| KS', '| KC QS', '| KH QC'],
    }));

  test('auto-complete plays out step by step, then the game is won and the clock stops', () => {
    let app = press(endgame(), 's', 'i');
    assert.ok(app.autoQueue.length > 0);
    assert.match(app.message, /Finishing/);
    let now = 100_000;
    while (app.autoQueue.length > 0) app = tick(app, (now += 60));
    assert.equal(isWon(app.game), true);
    assert.match(app.message, /You won!/);
    assert.equal(viewOf(app, now + 60_000).elapsedMs, viewOf(app, now).elapsedMs);
  });

  /** Plays the endgame out and returns the app just after the winning step. */
  const win = () => {
    let app = press(endgame(), 's', 'i');
    let now = 100_000;
    while (app.autoQueue.length > 0) app = tick(app, (now += 60));
    return app;
  };

  test('a win starts the ceremony, then shows the results', () => {
    const app = win();
    assert.equal(app.celebrating, true);
    assert.equal(animating(app), true);
    assert.ok(viewOf(app, app.finishedAt! + 500).celebration === 500);
    assert.equal(tick(app, app.finishedAt! + 100).dialog, undefined); // still raining
    const done = tick(app, app.finishedAt! + CEREMONY_MS);
    assert.equal(done.celebrating, false);
    assert.equal(done.dialog, 'won');
    // The confetti keeps falling behind the results, and stops once they are put away.
    assert.equal(animating(done), true);
    assert.equal(viewOf(done, done.finishedAt! + 30_000).celebration, 30_000);
    const closed = press(done, 'escape');
    assert.equal(animating(closed), false);
    assert.equal(viewOf(closed, 0).celebration, undefined);
    const d = viewOf(done, 0).dialog!;
    assert.equal(d.title, 'You won!');
    assert.match(d.lines.join(' '), /moves in \d\d:\d\d, no redeals\. Flawless: never lost on the way\. Draw 1: won 1 of 1 deals \(100%\), flawless 100%\. Streak 1, longest 1\./);
    assert.deepEqual(d.choices, ['New deal', 'Choose a deal', 'Statistics', 'Look at the board', 'Quit']);
    assert.equal(d.selected, 0);
    assert.equal(app.stats.games[0]!.redeals, 0);
  });

  test('any key cuts the ceremony short; the results are chosen from with the arrows', () => {
    const results = press(win(), 'a');
    assert.equal(results.dialog, 'won');
    assert.equal(results.celebrating, false);
    assert.equal(press(results, 'enter').game.seed, 1000);
    assert.ok(press(results, 'down', 'enter').deals);
    assert.equal(press(results, 'down', 'down', 'space').showStats, true);
    assert.equal(press(results, 'escape').dialog, undefined);
    // A deal won is not played again.
    assert.match(press(results, 'escape', ...menu('restart')).message, /This deal is won/);
  });

  test('statistics or the deals opened from the results come back to the results', () => {
    const results = press(win(), 'a');
    // Statistics, then any key: the results again, on Statistics.
    const stats = press(results, 'down', 'down', 'enter');
    assert.equal(stats.showStats, true);
    const back = press(stats, 'q');
    assert.deepEqual([back.showStats, back.dialog, back.choice], [false, 'won', 2]);
    assert.equal(viewOf(back, 0).dialog!.selected, 2);
    assert.equal(press(back, 'up', 'up', 'enter').game.seed, 1000); // then New deal, as from the results
    // The deals, then esc: the results again, on Choose a deal.
    const deals = press(results, 'c');
    assert.ok(deals.deals);
    assert.deepEqual([press(deals, 'escape').dialog, press(deals, 'escape').choice], ['won', 1]);
    // A deal taken there is played: no dialog over it.
    const played = press(deals, '4', '2', 'enter');
    assert.deepEqual([played.game.seed, played.dialog, played.screenFrom], [42, undefined, undefined]);
  });

  test('a win counts once, even after undo and winning again', () => {
    const app = win();
    assert.deepEqual([statsFor(app.stats, 1).played, statsFor(app.stats, 1).won], [1, 1]);
    let redo = press(press(app, 'a', 'escape'), 'z');
    assert.equal(isWon(redo.game), false);
    // Send the last card home again: a column key twice moves it to the best spot.
    for (const k of ['a', 's', 'd']) if (!isWon(redo.game)) redo = press(redo, k, k);
    let now = 200_000;
    while (redo.autoQueue.length > 0) redo = tick(redo, (now += 60));
    assert.equal(isWon(redo.game), true);
    assert.deepEqual([statsFor(redo.stats, 1).played, statsFor(redo.stats, 1).won], [1, 1]);
  });

  test('once won, nothing taken back or played afterwards goes on record', () => {
    const app = win();
    const records = (a: App) => a.stats.games.length;
    assert.equal(records(app), 1);
    // Back to the board and a card taken back: then the solver finds no win from there.
    let after = press(app, 'a', 'escape', 'z');
    assert.equal(after.play, 'won');
    after = applyVerdict(after, after.version, 'lost');
    assert.equal(after.dialog, undefined); // no retry choices, no shake
    assert.equal(after.defeat, undefined);
    assert.equal(after.culprits.size, 0);
    assert.match(after.message, /already won/);
    assert.equal(records(after), 1);
    // Leaving it for another deal, either way, records nothing either.
    assert.equal(records(abandon(after)), 1);
    assert.equal(records(press(after, ...menu('new'))), 1);
    assert.equal(records(press(after, ...menu('draw'))), 1);
    // A restart keeps it the same, won play.
    const again = press(after, ...menu('restart'));
    assert.match(again.message, /This deal is won/);
    assert.equal(after.outbox.filter((e) => 'game' in e).length, 1);
  });

  test('a key during auto-complete skips to the end', () => {
    const app = press(endgame(), 's', 'i', 'left');
    assert.equal(isWon(app.game), true);
  });

  test('a face-down card holds auto-complete back', () => {
    const app = press(run(board({ foundations: ['AS'], tableau: ['3D | 2S'] })), 'a', 'i');
    assert.equal(app.autoQueue.length, 0);
  });
});

describe('fitting the terminal', () => {
  test('status bar sits on the last rows of a taller terminal', () => {
    const buf = renderKlondike(deal(1), { cursor: pile.tableau(0) }, { height: 30 });
    assert.equal(buf.height, 30);
    assert.match(buf.toText().split('\n')[29]!, /esc menu/);
  });

  test('face-down stacks fold when the board is too tall', () => {
    const s = board({ tableau: ['2C 3C 4C 5C 6C 7C | KH QS JH XC 9H 8C 7H 6S'] });
    assert.equal(screenHeight(s), 6 + 6 + 8 + 5);
    const buf = renderKlondike(s, { cursor: pile.tableau(0) }, { height: 24, width: MIN_WIDTH });
    assert.equal(buf.height, 24);
    assert.equal(minScreenHeight(s), 6 + 1 + 8 + 5);
    // The six hidden cards become one grey row that says how many there are.
    const row = (y: number) => Array.from({ length: 6 }, (_, i) => buf.get(1 + i, y).ch).join('');
    assert.equal(row(6), '  ６  '); // one digit, so fullwidth
    assert.equal(buf.get(1, 6).bg, 'back');
    assert.equal(row(7), ' Ｋ♥\uFE0F ');
  });
});

describe('pausing while the terminal is out of focus', () => {
  const key = (app: App, k: string, now: number) => handleKey(app, k, now, () => ({ seed: 1, verified: false }));

  test('focus reports become keys of their own', () => {
    assert.equal(normalizeKey(undefined, { sequence: '\x1b[I', name: 'undefined', code: '[I' }), 'focus-in');
    assert.equal(normalizeKey(undefined, { sequence: '\x1b[O', name: 'undefined', code: '[O' }), 'focus-out');
  });

  test('the clock stops while away and the time away is left out', () => {
    let app = key(createApp(deal(1)), 'q', 10_000); // first move starts the clock
    app = key(app, 'focus-out', 25_000);
    assert.equal(viewOf(app, 25_000).paused, true);
    assert.equal(playTime(app, 25_000), 15_000);
    assert.equal(playTime(app, 600_000), 15_000); // still stopped, long after
    app = key(app, 'focus-in', 600_000);
    assert.equal(viewOf(app, 600_000).paused, false);
    assert.equal(playTime(app, 605_000), 20_000);
  });

  test('focus keys change nothing else: no dialog closes, no ceremony ends', () => {
    const asking = key(key(key(createApp(deal(1)), 's', 500), 's', 1_000), 'escape', 2_000);
    assert.equal(asking.dialog, 'menu');
    assert.equal(key(key(asking, 'focus-out', 3_000), 'focus-in', 4_000).dialog, 'menu');
  });

  test('a key press counts as being back, if the terminal never said so', () => {
    let app = key(createApp(deal(1)), 'q', 10_000);
    app = key(app, 'focus-out', 20_000);
    app = key(app, 'right', 50_000); // no focus-in arrived
    assert.equal(app.pausedAt, undefined);
    assert.equal(playTime(app, 50_000), 10_000);
  });

  test('time away before the first move does not count against the game', () => {
    let app = key(createApp(deal(1)), 'focus-out', 1_000);
    app = key(app, 'focus-in', 90_000);
    app = key(app, 'q', 100_000);
    assert.equal(playTime(app, 103_000), 3_000);
  });

  test('a win records the time without the time away', () => {
    const almost = board({
      foundations: [
        'AS 2S 3S 4S 5S 6S 7S 8S 9S XS JS',
        'AH 2H 3H 4H 5H 6H 7H 8H 9H XH JH QH KH',
        'AD 2D 3D 4D 5D 6D 7D 8D 9D XD JD QD KD',
        'AC 2C 3C 4C 5C 6C 7C 8C 9C XC JC QC KC',
      ],
      tableau: ['| KS', '| QS'],
    });
    let app = key(createApp(almost), 's', 1_000);
    app = key(app, 's', 1_500); // Q♠ home: the clock starts, and K♠ is queued to finish
    assert.equal(app.startedAt, 1_500);
    app = key(app, 'focus-out', 5_000);
    app = key(app, 'focus-in', 65_000);
    app = tick(app, 66_000); // K♠ home
    assert.equal(isWon(app.game), true);
    assert.equal(app.lastWin?.ms, 4_500); // 64.5 s on the wall clock, 60 s of it away
  });

  test('the message line says the clock is waiting', () => {
    const text = renderKlondike(deal(1), { cursor: pile.tableau(0), paused: true, message: 'hello' }).toText();
    assert.match(text, /Paused\. The clock waits until you come back\./);
    assert.doesNotMatch(text, /hello/);
  });
});

describe('dimming the screen', () => {
  test('b steps darker and back to normal, and new deals keep it', () => {
    let app = createApp(deal(5));
    const steps = [];
    for (let i = 0; i < 4; i++) {
      app = press(app, 'b');
      steps.push(app.dim);
    }
    assert.deepEqual(steps, [1, 2, 3, 0]);
    app = press(app, 'b', 'b');
    assert.match(app.message, /dimmer\. b again for darker/);
    assert.equal(press(app, ...menu('new')).dim, 2);
  });

  test('the menu offers the next step too', () => {
    const app = press(createApp(deal(5)), 'escape');
    assert.ok(viewOf(app, 0).dialog!.choices.includes('Lights: dim (b)'));
    assert.equal(press(app, 'l').dim, 1);
  });
});
