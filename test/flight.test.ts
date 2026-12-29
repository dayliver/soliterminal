import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { type KlondikeState, deal, draw, move, pile } from '../src/core/klondike.ts';
import { createApp, handleKey } from '../src/app/index.ts';
import { flightBetween } from '../src/ui/flight.ts';
import { renderKlondike } from '../src/ui/layout.ts';
import { board, labels } from './helpers.ts';

const ok = (r: ReturnType<typeof move>): KlondikeState => {
  assert.ok(r.ok);
  return r.state;
};

describe('cards on their way', () => {
  const before = board({ tableau: ['2C | 9H 8S', '| XS'] });
  const after = ok(move(before, pile.tableau(0), pile.tableau(1), 2));

  test('a move and the same move taken back', () => {
    const there = flightBetween(before, after)!;
    assert.deepEqual([there.from, there.to, labels(there.cards)], [pile.tableau(0), pile.tableau(1), '9H 8S']);
    assert.equal(labels(there.rest.tableau[1]!.up), 'XS');
    const back = flightBetween(after, before)!;
    assert.deepEqual([back.from, back.to, labels(back.cards)], [pile.tableau(1), pile.tableau(0), '9H 8S']);
  });

  test('a draw is one, a new deal or an unchanged board is not', () => {
    const start = deal(3, 3);
    const drawn = ok(draw(start));
    assert.equal(flightBetween(start, drawn)!.cards.length, 3);
    assert.equal(flightBetween(drawn, start)!.to.kind, 'stock');
    assert.equal(flightBetween(start, start), undefined);
    assert.equal(flightBetween(start, deal(4, 3)), undefined);
  });

  test('they start where they lay and end exactly where the board has them', () => {
    const pairs: [KlondikeState, KlondikeState][] = [[before, after], [after, before]];
    for (const mode of [1, 3] as const) {
      const start = deal(3, mode);
      const drawn = ok(draw(start));
      pairs.push([start, drawn], [drawn, ok(draw(drawn))]);
    }
    for (const [a, b] of pairs) {
      for (const compact of [false, true]) {
        const at = (progress: number) => renderKlondike(b, { cursor: pile.tableau(0), flight: { before: a, progress } }, { compact }).toText();
        const still = renderKlondike(b, { cursor: pile.tableau(0) }, { compact }).toText();
        assert.equal(at(1), still);
        assert.notEqual(at(0), still);
      }
    }
  });

  test('v turns the animation off and on, and new deals keep it', () => {
    const dealer = () => ({ seed: 5, verified: false });
    let app = createApp(deal(3));
    assert.equal(app.motion, true);
    app = handleKey(app, 'v', 0, dealer);
    assert.equal(app.motion, false);
    for (const key of ['escape', 'n']) app = handleKey(app, key, 0, dealer);
    assert.equal(app.game.seed, 5);
    assert.equal(app.motion, false);
    assert.equal(handleKey(app, 'v', 0, dealer).motion, true);
  });
});
