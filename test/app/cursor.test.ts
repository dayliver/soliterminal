/** The app: the arrow keys and choosing among places. */
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { type App, atRisk, applyAhead, createApp, withCulprits, viewOf } from '../../src/app/index.ts';
import { pile, positionKey } from '../../src/core/klondike.ts';
import { renderKlondike } from '../../src/ui/layout.ts';
import { board, cards, labels } from '../helpers.ts';
import { press, run } from './play.ts';

describe('cursor', () => {
  test('space picks up and puts down; how many cards is worked out on the drop', () => {
    let app = run(board({ tableau: ['| XS', '| KH QS JH XC 9H'] }));
    app = press(app, 'right', 'space', 'left', 'space'); // only 9H fits on XS
    assert.equal(labels(app.game.tableau[0]!.up), 'XS 9H');
  });

  test('left and right go round the columns and never up to the top row', () => {
    assert.deepEqual(press(run(board({})), 'left').cursor, pile.tableau(6));
    assert.deepEqual(press(run(board({})), 'left', 'right').cursor, pile.tableau(0));
  });

  test('up goes straight up: q to the stock, w and e to the waste, r to u to F5 to F8', () => {
    const up = (rights: number) => press(run(board({})), ...Array<string>(rights).fill('right'), 'up').cursor;
    assert.deepEqual(up(0), { kind: 'stock' });
    assert.deepEqual(up(1), pile.waste);
    assert.deepEqual(up(2), pile.waste); // nothing above e: the nearest
    assert.deepEqual(up(4), pile.foundation(1)); // t to F6
    assert.deepEqual(up(6), pile.foundation(3));
    // Up again does nothing.
    assert.deepEqual(press(run(board({})), 'up', 'up').cursor, { kind: 'stock' });
  });

  test('on the top row, left and right go round it, as they do round the columns', () => {
    let app = press(run(board({})), 'up');
    assert.deepEqual(app.cursor, { kind: 'stock' });
    assert.deepEqual(press(app, 'left').cursor, pile.foundation(3)); // from q round to u
    app = press(app, 'right', 'right');
    assert.deepEqual(app.cursor, pile.foundation(0));
    app = press(app, 'right', 'right', 'right');
    assert.deepEqual(app.cursor, pile.foundation(3));
    assert.deepEqual(press(app, 'right').cursor, { kind: 'stock' }); // and from u back to q
  });

  test('down goes straight down, or back to the column the cursor came up from', () => {
    assert.deepEqual(press(run(board({})), 'right', 'right', 'right', 'right', 'up', 'down').cursor, pile.tableau(4));
    // From e to the waste and back: e, not w below it.
    assert.deepEqual(press(run(board({})), 'right', 'right', 'up', 'down').cursor, pile.tableau(2));
    // Moved along the top row since: straight down from where it is now.
    assert.deepEqual(press(run(board({})), 'right', 'right', 'up', 'right', 'down').cursor, pile.tableau(3));
    // Arriving on the top row some other way also counts.
    const app = press(run(board({ waste: '7D', tableau: ['| 9S', '', '| 8S'] })), 'right', 'right', 'w', 'escape', 'down');
    assert.deepEqual(app.cursor, pile.tableau(2));
    // Down in a column does nothing.
    assert.deepEqual(press(run(board({})), 'down').cursor, pile.tableau(0));
  });

  test('on a foundation, space puts cards there or takes its top card back down', () => {
    let app = run(board({ foundations: ['AS'], tableau: ['| 2S', '', '', '| 3H'] }));
    app = press(app, 'space', 'right', 'right', 'right', 'up', 'space');
    assert.equal(labels(app.game.foundations[0]!), 'AS 2S');
    app = press(app, 'space', 'down', 'space');
    assert.equal(labels(app.game.tableau[3]!.up), '3H 2S');
  });

  test('space or enter on the stock draws and leaves the cursor there', () => {
    let app = press(run(board({ stock: '2C 3C' })), 'up', 'space');
    assert.equal(labels(app.game.waste), '3C');
    assert.deepEqual(app.cursor, { kind: 'stock' });
    app = press(app, 'enter');
    assert.equal(labels(app.game.waste), '3C 2C');
    assert.deepEqual(app.cursor, { kind: 'stock' });
    // The waste is next door; space there picks the card up, down drops it on the column.
    app = press(run(board({ stock: '7D', tableau: ['| 8S', '| 8C'] })), 'up', 'space', 'right', 'space', 'down', 'space');
    assert.equal(labels(app.game.tableau[1]!.up), '8C 7D');
  });

  test('down chooses cards from the top of a run, one fewer each time: K to 6, send just 7 and 6', () => {
    const s = board({ tableau: ['| KS QH JC XD 9C 8D 7S 6H', '| 8H'] });
    let app = press(run(s), 'down');
    assert.equal(app.selected, 8);
    assert.match(app.message, /K♠ and the 7 cards on it: space picks them up/);
    app = press(app, 'down', 'down', 'down', 'down', 'down', 'down');
    assert.equal(app.selected, 2);
    assert.match(app.message, /^7♠ and the card on it/);
    app = press(app, 'space');
    assert.deepEqual(app.held, { from: pile.tableau(0), count: 2 });
    app = press(app, 'right', 'space');
    assert.equal(labels(app.game.tableau[1]!.up), '8H 7S 6H');
    assert.equal(labels(app.game.tableau[0]!.up), 'KS QH JC XD 9C 8D');
    assert.equal(app.selected, undefined);
  });

  test('down stops at the last card; up walks back and, past the first, leaves the column', () => {
    const s = board({ stock: '2C', tableau: ['| 9C 8D 7S'] });
    let app = press(run(s), 'down', 'down', 'down', 'down');
    assert.equal(app.selected, 1);
    app = press(app, 'up', 'up');
    assert.equal(app.selected, 3);
    assert.deepEqual(app.cursor, pile.tableau(0));
    app = press(app, 'up');
    assert.deepEqual(app.cursor, { kind: 'stock' });
    assert.equal(app.selected, undefined);
    // A lone card has nothing to choose between.
    assert.equal(press(run(board({ tableau: ['| 9C'] })), 'down').selected, undefined);
  });

  test('moving the cursor lets the chosen cards go', () => {
    const app = press(run(board({ tableau: ['| 9C 8D 7S'] })), 'down', 'right');
    assert.equal(app.selected, undefined);
    assert.equal(press(app, 'left', 'space').held?.count, undefined);
  });

  test('an exact choice goes exactly: enter sends just those cards to their best spot', () => {
    // Whole run 9C 8D fits on XD; 8D alone fits on 9S.
    const s = board({ tableau: ['| XH 9C 8D', '| XD', '| 9S'] });
    // Two different moves: enter offers both, and enter again takes the first.
    assert.equal(labels(press(run(s), 'enter', 'enter').game.tableau[1]!.up), 'XD 9C 8D');
    const app = press(run(s), 'down', 'down', 'down', 'enter');
    assert.equal(labels(app.game.tableau[2]!.up), '9S 8D');
    assert.equal(labels(app.game.tableau[0]!.up), 'XH 9C');
    // A choice that fits nowhere says so and moves nothing.
    assert.match(press(run(s), 'down', 'enter').message, /10♥ and the 2 cards on it have nowhere to go/);
  });

  test('with more than one place to go, enter asks: the places light up and nothing moves', () => {
    // 7♦ from the waste fits on 8♠ (a) and on 8♣ (s).
    const s = board({ waste: '7D', tableau: ['| 8S', '| 8C'] });
    const app = press(run(s), 'w', 'enter');
    assert.equal(app.history.length, 0);
    assert.deepEqual(app.held?.from, pile.waste);
    assert.deepEqual(viewOf(app, 0).targets, [pile.tableau(0), pile.tableau(1)]);
    assert.deepEqual(app.cursor, pile.tableau(0)); // on the one enter used to take
    assert.match(app.message, /Where to: a or s\? Its key, or arrows and Enter\./);
    const text = renderKlondike(app.game, viewOf(app, 0)).toText();
    assert.match(text, /\(ａ\).*\(ｓ\)/);
    // A key takes its place at once.
    assert.equal(labels(press(app, 's').game.tableau[1]!.up), '8C 7D');
    // Left and right go between the places only, then enter or space takes one.
    assert.deepEqual(press(app, 'right').cursor, pile.tableau(1));
    assert.deepEqual(press(app, 'right', 'right').cursor, pile.tableau(0));
    assert.deepEqual(press(app, 'left').cursor, pile.tableau(1));
    assert.equal(labels(press(app, 'right', 'enter').game.tableau[1]!.up), '8C 7D');
    // Down lets go of the question: the card is put back.
    assert.deepEqual([press(app, 'down').held, viewOf(press(app, 'down'), 0).targets], [undefined, undefined]);
    assert.equal(labels(press(app, 'left', 'space').game.tableau[1]!.up), '8C 7D');
    // Esc puts the card back, and the places go dark.
    const back = press(app, 'escape');
    assert.deepEqual([back.held, viewOf(back, 0).targets], [undefined, undefined]);
    assert.equal(back.game, app.game);
  });

  test('the same key twice asks the same way, and a third time takes the place the cursor is on', () => {
    const s = board({ waste: '7D', tableau: ['| 8S', '| 8C'] });
    const asked = press(run(s), 'w', 'w');
    assert.deepEqual(viewOf(asked, 0).targets, [pile.tableau(0), pile.tableau(1)]);
    assert.equal(labels(press(asked, 'w').game.tableau[0]!.up), '8S 7D');
    assert.equal(labels(press(asked, 'right', 'w').game.tableau[1]!.up), '8C 7D');
  });

  test('however the question is answered, the cursor goes back to where the cards came from', () => {
    // 7♦ on a fits on 8♠ (f) and on 8♣ (j); the cursor waits on f meanwhile.
    const s = board({ tableau: ['2C | 7D', '| 2H', '| 2D', '| 8S', '| 3H', '| 3D', '| 8C'] });
    for (const ask of [['a', 'a'], ['enter']]) {
      const asked = press(run(s), ...ask);
      assert.deepEqual(asked.cursor, pile.tableau(3));
      for (const keys of [['j'], ['f'], ['enter'], ['right', 'enter'], ['right', 'space'], ['right', 'f'], ['a'], ['escape'], ['right', 'escape']]) {
        const app = press(asked, ...keys);
        assert.deepEqual([app.held, app.cursor], [undefined, pile.tableau(0)], keys.join(' '));
      }
      // A place that does not take them is still where the player pointed.
      assert.deepEqual(press(asked, 'd').cursor, pile.tableau(2));
    }
    const waste = press(run(board({ waste: '7D', tableau: ['| 8S', '| 8C'] })), 'w', 'w', 's');
    assert.deepEqual(waste.cursor, pile.waste);
  });

  test('one place to go, or empty columns that all come to the same: no question', () => {
    // Only 8♠ takes 7♦.
    assert.equal(press(run(board({ waste: '7D', tableau: ['| 8S'] })), 'w', 'enter').history.length, 1);
    // A king and six empty columns: the first empty one, at once.
    const king = press(run(board({ waste: 'KD', tableau: ['| 2S'] })), 'w', 'enter');
    assert.equal(labels(king.game.tableau[1]!.up), 'KD');
    assert.equal(viewOf(king, 0).targets, undefined);
  });

  test('a card that can go home goes home at once, other places or not', () => {
    // 2♠ fits on its foundation and on 3♥.
    const s = board({ foundations: ['AS'], tableau: ['| 2S', '| 3H'] });
    for (const keys of [['enter'], ['a', 'a']]) {
      const app = press(run(s), ...keys);
      assert.equal(labels(app.game.foundations[0]!), 'AS 2S', keys.join(' '));
      assert.equal(viewOf(app, 0).targets, undefined);
    }
  });

  test('a move known to lose turns the header amber at once, before any card is picked up', () => {
    const s = board({ stock: '2C', waste: '7D', tableau: ['| 8S', '| 8C'] });
    const start = createApp(s, { verified: true });
    const losing = press(start, 'w', 'a').game;
    const known = applyAhead(start, losing, 'lost');
    assert.equal(atRisk(start), false);
    assert.equal(atRisk(known), true);
    const header = (app: App) => renderKlondike(app.game, viewOf(app, 0)).get(0, 0).bg;
    assert.deepEqual([header(start), header(known)], ['none', 'warning']);
    // A move blocked for having lost before cannot lose it again; nor is anything at risk while unsettled.
    assert.equal(atRisk(withCulprits(known, [{ key: positionKey(losing), proven: true }])), false);
    assert.equal(atRisk({ ...known, status: 'checking' }), false);
  });

  test('a warning about a losing place comes with the question', () => {
    const s = board({ stock: '2C', waste: '7D', tableau: ['| 8S', '| 8C'] });
    const start = createApp(s, { verified: true });
    const lost = press(start, 'w', 'a').game;
    const app = press(applyAhead(start, lost, 'lost'), 'w', 'enter');
    assert.match(app.message, /^Careful: one of its two places loses the game\. Where to: a or s\?/);
    assert.deepEqual(viewOf(app, 0).danger, { message: true, multiple: true });
  });

  test('down with cards in hand puts them back and starts choosing in their column', () => {
    const s = board({ tableau: ['2C | KS QH JC XD', '| 9H'] });
    // Picked with its key: the whole run in hand, waiting for a place.
    const held = press(run(s), 'f', 'a');
    assert.ok(held.held);
    const chose = press(held, 'down');
    assert.deepEqual([chose.held, chose.cursor, chose.selected], [undefined, pile.tableau(0), 4]);
    assert.equal(press(chose, 'down').selected, 3); // and fewer from there
    // Exactly two cards in hand: choosing starts from those two.
    const two = press(run(s), 'down', 'down', 'down', 'space');
    assert.deepEqual(two.held, { from: pile.tableau(0), count: 2 });
    assert.equal(press(two, 'down').selected, 2);
    assert.equal(press(two, 'down', 'down').selected, 1);
    // Places offered for a run: down lets go of them and chooses in the run's column.
    const asked = press(run(board({ tableau: ['| XH 9C 8D', '| XD', '| 9S'] })), 'enter');
    assert.ok(viewOf(asked, 0).targets);
    const fewer = press(asked, 'down');
    assert.deepEqual([fewer.held, viewOf(fewer, 0).targets, fewer.cursor, fewer.selected], [undefined, undefined, pile.tableau(0), 3]); // the whole run, then fewer
    // From the top row, down still carries the cards to the column below.
    const waste = press(run(board({ waste: '7D', tableau: ['| 8S'] })), 'w', 'down');
    assert.deepEqual([waste.held?.from, waste.cursor], [pile.waste, pile.tableau(1)]);
    // Carried to another column, down there lets go and chooses in that column.
    const carried = press(run(board({ tableau: ['| 9S', '| KH QC JD'] })), 'a', 'right', 'down');
    assert.deepEqual([carried.held, carried.cursor, carried.selected], [undefined, pile.tableau(1), 3]);
  });

  test('an exact choice of one card can still go home', () => {
    const app = press(run(board({ foundations: ['AS'], tableau: ['| 3H 2S'] })), 'down', 'down', 'space', 'i');
    assert.equal(labels(app.game.foundations[0]!), 'AS 2S');
  });

  test('the chosen card itself is highlighted, not a count', () => {
    const s = board({ tableau: ['| 9C 8D 7S', '| 9H'] });
    /** The text of every chosen cell, and whether any label shows a count. */
    const look = (app: App) => {
      const buf = renderKlondike(app.game, viewOf(app, 0));
      let chosen = '';
      for (let y = 0; y < buf.height; y++) for (let x = 0; x < buf.width; x++) if (buf.get(x, y).bg === 'chosen') chosen += buf.get(x, y).ch;
      return { chosen: chosen.replace(/\s+/g, ''), count: /×\d/.test(buf.toText()) };
    };
    assert.deepEqual(look(run(s)), { chosen: '', count: false });
    assert.deepEqual(look(press(run(s), 'down')), { chosen: '９♣️', count: false }); // the top of the run
    assert.deepEqual(look(press(run(s), 'down', 'down')), { chosen: '８♦️', count: false });
    // In hand, the first card held stays marked; the cursor going elsewhere does not move it.
    assert.deepEqual(look(press(run(s), 'down', 'down', 'space', 'right')), { chosen: '８♦️', count: false });
    // Cards taken without choosing are not marked.
    assert.deepEqual(look(press(run(s), 'space')), { chosen: '', count: false });
  });

  test('cards cannot go on the stock', () => {
    const app = press(run(board({ tableau: ['| 9S'], stock: '2C' })), 'space', 'up', 'space');
    assert.match(app.message, /cannot go on the stock/);
    assert.deepEqual(app.held?.from, pile.tableau(0));
  });

  test('enter auto-moves the cursor pile', () => {
    const app = press(run(board({ tableau: ['| AS'] })), 'enter');
    assert.equal(labels(app.game.foundations[0]!), 'AS');
  });
});
