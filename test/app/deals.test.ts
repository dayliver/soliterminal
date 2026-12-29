/** The app: statistics, redeals and choosing a deal. */
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { type App, abandon, createApp, viewOf } from '../../src/app/index.ts';
import { type GameRecord, statsFor } from '../../src/stats.ts';
import { deal } from '../../src/core/klondike.ts';
import { renderDeals } from '../../src/ui/help.ts';
import { renderKlondike } from '../../src/ui/layout.ts';
import { board, cards } from '../helpers.ts';
import { seeds, press, MENU, menu } from './play.ts';

describe('statistics and redeals', () => {
  test('a game is under way from the first card moved, and goes on record when it ends', () => {
    const app = createApp(deal(1));
    const looked = press(app, 'q', 'q', 'q');
    assert.equal(looked.play, 'fresh');
    // Drawing alone only looks: a new deal needs no asking, and leaving it costs nothing.
    assert.equal(press(looked, ...menu('new')).dialog, undefined);
    assert.equal(abandon(looked).outbox.length, 0);
    // Double-tapping s plays a card at the start of deal 1: under way, but not on record yet.
    const busy = press(app, 'q', 's', 's', 'q');
    assert.equal(busy.play, 'counted');
    assert.equal(statsFor(busy.stats, 1).played, 0);
    assert.equal(busy.outbox.length, 0);
    // Given up, it is a loss, written out once as a line for the log.
    const gaveUp = abandon(busy, 60_000);
    assert.equal(statsFor(gaveUp.stats, 1).played, 1);
    assert.deepEqual(gaveUp.outbox.map((e) => ('game' in e ? e.game.id : '')), [busy.gameId]);
    assert.equal(gaveUp.stats.games[0]!.at, busy.gameAt); // when its first card moved
  });

  test('restarting carries on the same game; a new deal or quitting ends the streak', () => {
    const streaky = { ...createApp(deal(1)), stats: { games: [3, 2, 1].map((seed) => ({ id: `0000000${seed}`, seed, drawMode: 1 as const, result: 'won' as const, ms: 1, moves: 1, at: seed, redeals: 0 })) } };
    const busy = press(streaky, 's', 's');
    const restarted = press(busy, ...menu('restart'), 'enter', 's', 's');
    assert.equal(restarted.gameId, busy.gameId); // the same play of the deal
    assert.equal(restarted.play, 'counted');
    assert.equal(statsFor(abandon(restarted).stats, 1).played, 4);
    assert.equal(statsFor(restarted.stats, 1).streak, 3);
    const gaveUp = press(busy, ...menu('new'), 'enter');
    assert.notEqual(gaveUp.gameId, busy.gameId);
    assert.equal(statsFor(gaveUp.stats, 1).streak, 0);
    assert.equal(statsFor(abandon(busy).stats, 1).streak, 0);
    assert.equal(statsFor(abandon(streaky).stats, 1).streak, 3); // nothing played yet
  });

  test('the menu opens the statistics and any key goes back to the menu', () => {
    const app = press(createApp(deal(1)), ...menu('stats'));
    assert.equal(app.showStats, true);
    const back = press(app, 'a');
    assert.equal(back.showStats, false);
    assert.equal(back.held, undefined); // the key only closed the screen
    assert.deepEqual([back.dialog, back.choice], ['menu', MENU.indexOf('stats')]);
    assert.equal(press(back, 'escape').dialog, undefined); // esc again for the board
  });

  test('help and the deals opened from the menu go back to it as well', () => {
    const help = press(press(createApp(deal(1)), ...menu('help')), 'x');
    assert.deepEqual([help.showHelp, help.dialog, help.choice], [false, 'menu', MENU.indexOf('help')]);
    const deals = press(press(createApp(deal(1)), ...menu('deals')), 'escape');
    assert.deepEqual([deals.deals, deals.dialog, deals.choice], [undefined, 'menu', MENU.indexOf('deals')]);
    // The game in play chosen from the list: back to the board.
    const busy = press(createApp(deal(1)), 's', 's');
    const same = press(busy, ...menu('deals'), '1', 'enter');
    assert.deepEqual([same.dialog, same.message], [undefined, 'That is the game you are playing.']);
  });

  test('new deals use the redeal setting, and running out is announced', () => {
    const app = createApp(deal(1, 1, 2));
    assert.equal(app.redeals, 2);
    assert.equal(press(app, 'q', ...menu('new')).game.redealsLeft, 2);
    let s = press(createApp(board({ stock: '2C', waste: '3D', redealsLeft: 1 })), 'q');
    assert.match(s.message, /stock is out. 1 redeal left/);
    s = press(s, 'q', 'q', 'q'); // redeal, then turn both cards again
    assert.equal(s.game.redealsLeft, 0);
    assert.match(s.message, /No redeals left/);
    assert.match(press(s, 'q').message, /No redeals left/);
  });
});

describe('the deals screen', () => {
  /** Opens the deals screen from the menu, putting back any cards in hand first. */
  const open = (app: App) => press(app.held ? press(app, 'escape') : app, ...menu('deals'));
  const played = () => press(createApp(deal(1), { verified: true }), 's', 's'); // deal 1 with a card moved

  test('type a seed and play it; the game given up is listed as lost', () => {
    let app = open(played());
    assert.deepEqual(app.deals, { typed: '', index: 0, drawMode: 1 });
    app = press(app, '0', '4', '2', 'backspace', '2', 'right');
    assert.deepEqual(app.deals, { typed: '42', index: 0, drawMode: 3, note: undefined });
    app = press(app, 'enter');
    assert.equal(app.deals, undefined);
    assert.equal(app.game.seed, 42);
    assert.equal(app.game.drawMode, 3);
    assert.equal(app.status, 'checking'); // not proven first: the solver judges it now
    assert.match(app.message, /Seed 42, Draw 3/);
    assert.deepEqual(app.stats.games.map((g) => [g.seed, g.result]), [[1, 'lost']]);
  });

  test('choose a recent game with the arrows; the one being played is not dealt again', () => {
    // The same deal in Draw 3 (same columns, so s s moves a card), and Draw 1 given up.
    let app = press(open(played()), '1', 'right', 'enter', 's', 's');
    assert.equal(app.game.drawMode, 3);
    assert.deepEqual(app.stats.games.map((g) => [g.seed, g.drawMode, g.result]), [[1, 1, 'lost']]);
    app = press(open(app), '1', 'enter'); // typed: this very game (the screen starts on Draw 3, the mode in play)
    assert.equal(app.game.drawMode, 3);
    assert.ok(app.game.moves > 0);
    assert.match(app.message, /the game you are playing/);
    app = press(open(app), 'down', 'up', 'enter'); // the newest in the list: Draw 1, given up
    assert.equal(app.game.drawMode, 1);
    assert.equal(app.game.moves, 0);
    assert.deepEqual(app.stats.games.map((g) => [g.seed, g.drawMode, g.result]), [[1, 3, 'lost'], [1, 1, 'lost']]);
  });

  test('a deal lost before says when, at the start and in the record line', () => {
    let app = press(open(played()), '7', 'enter', 's', 's'); // seed 1 given up for seed 7
    app = press(open(app), '1', 'enter');
    assert.equal(app.game.seed, 1);
    const lostAt = app.stats.games.find((g) => g.seed === 1)!.at;
    assert.match(app.message, /You lost this deal on \d\d-\d\d \d\d:\d\d\. Revenge\?/);
    assert.equal(viewOf(app, 0).lostBefore, lostAt);
    assert.match(renderKlondike(app.game, viewOf(app, 0)).toText(), /lost before \d\d-\d\d \d\d:\d\d/);
    // Seed 7 was never lost: nothing said.
    assert.equal(viewOf(press(open(app), '7', 'enter'), 0).lostBefore, undefined);
  });

  test('a deal won is not played again, from the list or typed', () => {
    const wonSeven = { id: '00000007', seed: 7, drawMode: 1 as const, result: 'won' as const, ms: 60_000, moves: 99, at: 1, redeals: 1 };
    let app = open({ ...played(), stats: { games: [wonSeven] } });
    app = press(app, 'enter'); // the won game is first in the list
    assert.ok(app.deals);
    assert.match(app.deals.note!, /Seed 7 was won on .*not played again/);
    assert.equal(app.game.seed, 1);
    app = press(app, '7');
    assert.equal(app.deals!.note, undefined); // a key clears it
    const text = renderDeals(80, 24, app.stats.games, app.deals!, { seed: 1, drawMode: 1, ms: 0, moves: 1, playing: true }).toText();
    assert.match(text, /Won on .*: won deals are not played again\./);
    assert.match(text, /7 +1 +won +01:00 +99 +1/); // with the redeals it took
    assert.equal(press(app, 'enter').game.seed, 1);
    // In Draw 3 seed 7 is another deal, so it can be played.
    assert.equal(press(app, 'right', 'enter').game.seed, 7);
  });

  test('the list shows where a game was lost and how hard the deal is', () => {
    const g = (seed: number, extra: object) => ({ id: `0000000${seed}`, seed, drawMode: 1 as const, result: 'lost' as const, ms: 60_000, moves: 40, at: 1, ...extra });
    const games = [g(1, { lostAt: 38, level: 3 }), g(2, { level: 1 }), g(3, {}), g(4, { lostAt: 0, level: 0 })];
    const text = renderDeals(80, 24, games, { typed: '', index: 0, drawMode: 1 }, { seed: 9, drawMode: 1, ms: 0, moves: 0, playing: false }).toText();
    assert.match(text, /1 +1 +lost @38 +01:00 +40 +0 +hard/);
    assert.match(text, /2 +1 +gave up +01:00 +40 +0 +easy/);
    assert.match(text, /3 +1 +gave up +01:00 +40 +0 +…/); // still being rated
    assert.match(text, /4 +1 +no win +01:00 +40 +0 +\?/);
  });

  test('a win says how often the deal was lost first, with the hints it took and the level of the deal', () => {
    const g = (id: number, seed: number, extra: Pick<GameRecord, 'result'> & Partial<GameRecord>): GameRecord => ({ id: `0000000${id}`, seed, drawMode: 1, ms: 60_000, moves: 40, at: id, ...extra });
    // Newest first: deal 5 lost twice, then won; deal 6 won straight away.
    const games: GameRecord[] = [
      g(4, 6, { result: 'won' as const, redeals: 0 }),
      g(3, 5, { result: 'won' as const, redeals: 2, hints: 7, level: 3 }),
      g(2, 5, { result: 'lost' as const, lostAt: 30, level: 3, hints: 4 }),
      g(1, 5, { result: 'lost' as const, lostAt: 20, level: 3 }),
    ];
    const text = renderDeals(80, 24, games, { typed: '', index: 0, drawMode: 1 }, { seed: 9, drawMode: 1, ms: 0, moves: 0, playing: false }).toText();
    assert.match(text, /5 +1 +won, 2 lost +01:00 +40 +2 +7 +hard/);
    assert.match(text, /5 +1 +lost @30 +01:00 +40 +4 +hard/);
    assert.match(text, /6 +1 +won +01:00 +40 +0 +0 +…/);
  });

  test('seeds stay 32-bit, esc leaves the game alone, and the screen draws', () => {
    let app = open(played());
    app = press(app, ...'4294967295'.split(''), '9');
    assert.equal(app.deals!.typed, '4294967295');
    const text = renderDeals(80, 24, app.stats.games, app.deals!, { seed: 1, drawMode: 1, ms: 65_000, moves: 1, playing: true }).toText();
    assert.match(text, /Seed {2}4294967295/);
    assert.match(text, /gives up seed 1: it counts as a loss/);
    const back = press(app, 'escape');
    assert.equal(back.deals, undefined);
    assert.equal(back.game.seed, 1);
  });
});
