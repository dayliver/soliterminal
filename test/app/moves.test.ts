/** The app: moving cards with the pile keys and the foundation key. */
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { viewOf } from '../../src/app/index.ts';
import { draw, pile } from '../../src/core/klondike.ts';
import { normalizeKey } from '../../src/ui/input.ts';
import { board, cards, labels } from '../helpers.ts';
import { press, run } from './play.ts';

describe('pile keys', () => {
  test('source key then destination key moves the cards', () => {
    const app = press(run(board({ waste: '7D', tableau: ['| 8S'] })), 'w', 'a');
    assert.equal(labels(app.game.tableau[0]!.up), '8S 7D');
    assert.equal(app.held, undefined);
    assert.equal(app.history.length, 1);
  });

  test('the run that fits is worked out on drop', () => {
    const app = press(run(board({ tableau: ['| XH', '2C | KS QH JC XD 9S 8H 7C'] })), 's', 'a');
    assert.equal(labels(app.game.tableau[0]!.up), 'XH 9S 8H 7C');
  });

  test('same key twice moves to the best spot', () => {
    const app = press(run(board({ foundations: ['AS'], tableau: ['| 2S'] })), 'a', 'a');
    assert.equal(labels(app.game.foundations[0]!), 'AS 2S');
  });

  test('a failed drop explains why, puts the cards back and moves the cursor to where they could not go', () => {
    const app = press(run(board({ waste: '7D', tableau: ['| 8D'] })), 'w', 'a');
    assert.equal(app.held, undefined);
    assert.deepEqual(app.cursor, pile.tableau(0));
    assert.match(app.message, /7♦ cannot go on column 1/);
    // Column to column: d then f, and the cursor is on f.
    const cols = press(run(board({ tableau: ['', '', '| 9S', '| 9C'] })), 'd', 'f');
    assert.deepEqual([cols.held, cols.cursor], [undefined, pile.tableau(3)]);
    assert.match(cols.message, /Nothing in column 3 fits on column 4/);
    assert.equal(cols.history.length, 0);
    // A key that is not one of the places offered does the same.
    const asked = press(run(board({ waste: '7D', tableau: ['| 8S', '| 8C', '| 9H'] })), 'w', 'enter', 'd');
    assert.deepEqual([asked.held, viewOf(asked, 0).targets, asked.cursor], [undefined, undefined, pile.tableau(2)]);
  });

  test('picking from an empty waste points at the stock key', () => {
    const app = press(run(board({ stock: '2C' })), 'w');
    assert.equal(app.held, undefined);
    assert.match(app.message, /Press q to draw/);
  });

  test('q draws and drops anything held', () => {
    const app = press(run(board({ stock: '2C 3C', tableau: ['| 8S'] })), 'a', 'q');
    assert.equal(app.held, undefined);
    assert.equal(labels(app.game.waste), '3C');
  });

  test('escape puts the cards back', () => {
    const app = press(run(board({ tableau: ['| 8S'] })), 'a', 'escape');
    assert.equal(app.held, undefined);
  });
});

describe('foundation keys', () => {
  const s = () => board({ foundations: ['AC', 'AD'], tableau: ['3S | 2D'] });

  test('r t y u are exact, and the wrong one suggests i', () => {
    const app = press(run(s()), 'a', 'u');
    assert.equal(app.game.foundations[3]!.length, 0);
    assert.equal(app.message, '2♦ goes on t. Press i to send it there.');
    // Cards are still held, so i finishes the job.
    const done = press(app, 'i');
    assert.equal(labels(done.game.foundations[1]!), 'AD 2D');
    assert.equal(labels(done.game.tableau[0]!.up), '3S');
  });

  test('i with nothing held sends the card under the cursor', () => {
    const app = press(run(s()), 'i');
    assert.equal(labels(app.game.foundations[1]!), 'AD 2D');
  });

  test('an ace goes exactly where it is sent', () => {
    const app = press(run(board({ waste: 'AH' })), 'w', 'y');
    assert.equal(labels(app.game.foundations[2]!), 'AH');
  });
});

describe('normalizeKey', () => {
  test('maps Node keypress events to short names', () => {
    assert.equal(normalizeKey('q', { name: 'q', ctrl: true, sequence: '\x11' }), 'ctrl+q');
    assert.equal(normalizeKey('\t', { name: 'tab', sequence: '\t' }), 'tab');
    assert.equal(normalizeKey('?', { sequence: '?' }), '?');
    assert.equal(normalizeKey('1', { name: '1' }), '1');
    assert.equal(normalizeKey('Q', { name: 'q', shift: true }), 'q');
    assert.equal(normalizeKey(undefined, { name: 'f9', sequence: '\x1b[20~' }), 'f9');
    assert.equal(normalizeKey('\r', { name: 'return' }), 'enter');
    assert.equal(normalizeKey(' ', { name: 'space' }), 'space');
    assert.equal(normalizeKey('\x03', { name: 'c', ctrl: true }), 'ctrl+c');
    assert.equal(normalizeKey('\x1a', { name: 'z', ctrl: true }), undefined);
    assert.equal(normalizeKey('한', undefined), undefined);
  });
});
