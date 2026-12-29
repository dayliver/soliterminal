/** The app: hints. */
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { type App, applyVerdict, createApp, viewOf } from '../../src/app/index.ts';
import { draw, pile } from '../../src/core/klondike.ts';
import { board, cards, labels } from '../helpers.ts';
import { press, run, menu } from './play.ts';

describe('hints after going round the stock', () => {
  // 7D fits on 8S, but the player only draws.
  const position = () => board({ stock: '2C 3C 7D', tableau: ['| 8S', '| KH'] });
  const hint = { from: { kind: 'talon' }, to: { kind: 'tableau', index: 0 }, card: { suit: 'D', rank: 7 }, count: 1 } as const;
  /** Presses keys, answering each new position as winnable with `hint` as the way on. */
  const play = (app: App, ...keys: string[]) => {
    for (const k of keys) {
      app = press(app, k);
      app = applyVerdict(app, app.version, 'winnable', hint);
    }
    return app;
  };

  test('? asks first, then shows the hint, at any time and as often as asked', () => {
    let app = play(createApp(position()), 'q');
    assert.equal(app.stalled, false); // no need to be stuck
    for (let i = 0; i < 3; i++) {
      const again = press(app, '?', 'enter');
      assert.match(again.message, /Hint: 7♦ from the waste/);
      app = again;
    }
    // Not checked yet: it says so, with nothing to ask.
    const checking = press({ ...app, status: 'checking' }, '?');
    assert.deepEqual([checking.dialog, checking.message], [undefined, 'Still checking this position. Ask again in a moment.']);
    const asked = press(app, '/');
    assert.equal(asked.dialog, 'hint');
    assert.equal(viewOf(asked, 0).dialog!.title, 'Show a hint?');
    assert.match(press(asked, 'enter').message, /Hint: 7♦ from the waste/);
    const no = press(asked, 'escape');
    assert.equal(no.dialog, undefined);
    assert.doesNotMatch(no.message, /Hint:/);
  });

  test('turning the waste over with nothing played opens the hint', () => {
    let app = play(createApp(position()), 'q', 'q', 'q');
    assert.equal(app.stalled, false);
    app = play(app, 'q'); // redeal: every card has been on top
    assert.equal(app.stalled, true);
    assert.match(app.message, /can still be won.*\? shows it/);
    app = press(app, ...menu('hint'));
    assert.match(app.message, /Hint: draw until 7♦ is on the waste, then play it to column 1 \(a\)/);
    assert.deepEqual(app.cursor, pile.waste);
  });

  test('with the card on top, the hint names the keys', () => {
    let app = play(createApp(position()), 'q', 'q', 'q', 'q', 'q');
    assert.equal(labels(app.game.waste), '7D');
    app = press(app, ...menu('hint'));
    assert.match(app.message, /Hint: 7♦ from the waste \(w\) to column 1 \(a\)/);
  });

  test('a stall counts from where the waste stood at the last real move', () => {
    // Waste has two cards at the start: the stall needs them both seen again.
    let app = play(createApp(board({ stock: '4C', waste: '2C 3C', tableau: ['| 8S'] })), 'q', 'q');
    assert.equal(app.stalled, false); // redealt, but the waste is back to 0 of 2
    app = play(app, 'q');
    assert.equal(app.stalled, false);
    app = play(app, 'q');
    assert.equal(app.stalled, true);
  });

  test('any real move closes the hint again', () => {
    let app = play(createApp(position()), 'q', 'q', 'q', 'q', 'q');
    assert.equal(app.stalled, true);
    app = play(app, 'w', 'a');
    assert.equal(labels(app.game.tableau[0]!.up), '8S 7D');
    assert.equal(app.stalled, false);
  });

  test('running out of stock with no redeals left also counts', () => {
    let app = play(createApp(board({ stock: '2C 3C', tableau: ['| 8S'], redealsLeft: 0 })), 'q', 'q');
    assert.equal(app.stalled, false);
    app = play(app, 'q'); // cannot turn the waste over
    assert.equal(app.stalled, true);
    assert.match(app.message, /\? shows it/);
  });

  test('with no talon at all, pressing the stock key counts at once', () => {
    let app = play(createApp(board({ tableau: ['| 8S', '| 7D'] })), 's', 'a');
    assert.equal(app.stalled, false);
    app = play(app, 'q');
    assert.equal(app.stalled, true);
  });

  test('no hint while the position is unproven', () => {
    let app = play(createApp(position()), 'q', 'q', 'q');
    app = press(app, 'q');
    assert.equal(app.stalled, true);
    assert.match(press(app, ...menu('hint')).message, /Still checking/);
    app = applyVerdict(app, app.version, 'unclear');
    assert.match(press(app, ...menu('hint')).message, /not confirmed/);
  });

  test('a run in a column: the hint says how many cards', () => {
    const run = { from: { kind: 'tableau', index: 1 }, to: { kind: 'tableau', index: 0 }, card: { suit: 'D', rank: 7 }, count: 2 } as const;
    let app = createApp(board({ stock: '2C', tableau: ['| 8S', '| 7D 6C'] }));
    app = press(app, 'q', 'q');
    app = applyVerdict(app, app.version, 'winnable', run);
    assert.equal(app.stalled, true);
    app = press(app, ...menu('hint'));
    assert.match(app.message, /Hint: 7♦ and the card on it from column 2 \(s\) to column 1 \(a\)/);
    assert.deepEqual(app.cursor, pile.tableau(1));
  });

  test('a hint for part of a run chooses just those cards', () => {
    const part = { from: { kind: 'tableau', index: 1 }, to: { kind: 'tableau', index: 0 }, card: { suit: 'D', rank: 7 }, count: 2 } as const;
    let app = createApp(board({ stock: '2C', tableau: ['| 8S', '| 8C 7D 6C'] }));
    app = press(app, 'q', 'q');
    app = applyVerdict(app, app.version, 'winnable', part);
    app = press(app, ...menu('hint'));
    assert.equal(app.selected, 2);
    app = press(app, 'space', 'a');
    assert.equal(labels(app.game.tableau[0]!.up), '8S 7D 6C');
  });
});

describe('hints counted', () => {
  // 7♦ from the waste onto 8♠ is the solver's move.
  const position = () => board({ stock: '2C', waste: '7D', tableau: ['| 8S'] });
  const hinted = () => {
    const app = createApp(position());
    return applyVerdict(app, app.version, 'winnable', { from: { kind: 'talon' }, to: { kind: 'tableau', index: 0 }, card: cards('7D')[0]!, count: 1 });
  };

  test('each position counts once, however often its hint is asked for', () => {
    let app = press(hinted(), '?', 'enter');
    assert.match(app.message, /Hint/);
    assert.equal(app.hints, 1);
    app = press(app, '?', 'enter', '?', 'enter');
    assert.equal(app.hints, 1);
    // Asked and declined: nothing shown, nothing counted.
    assert.equal(press(hinted(), '?', 'escape').hints, 0);
  });

  test('the hints go on record with the game, won or lost', () => {
    let app = press(hinted(), '?', 'enter', 'w', 'a');
    assert.equal(app.hints, 1);
    app = applyVerdict(app, app.version, 'lost');
    assert.equal(app.stats.games[0]!.hints, 1);
    assert.equal(press(app, 'z').hints, 1); // going back keeps them for the next try
  });
});
