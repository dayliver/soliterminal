import type { Card } from '../core/card.ts';
import { type KlondikeState, type PileId, pile } from '../core/klondike.ts';

/** How long moved cards take to glide to their new place. */
export const FLIGHT_MS = 150;

type Place = PileId | { readonly kind: 'stock' };

export interface Flight {
  readonly from: Place;
  readonly to: Place;
  /** The cards on their way, in the order they lie at the end, top last. */
  readonly cards: readonly Card[];
  /** The new position without them: what lies on the board meanwhile. */
  readonly rest: KlondikeState;
}

const STOCK = { kind: 'stock' } as const;

function piles(s: KlondikeState): [Place, readonly Card[]][] {
  return [
    [STOCK, s.stock],
    [pile.waste, s.waste],
    ...s.foundations.map((f, i): [Place, readonly Card[]] => [pile.foundation(i), f]),
    ...s.tableau.map((c, i): [Place, readonly Card[]] => [pile.tableau(i), [...c.down, ...c.up]]),
  ];
}

/**
 * The cards that went from one pile to another between two positions: a move,
 * a draw, a redeal, or any of them taken back. Nothing if cards went more than
 * one way, as after a new deal or several moves taken back at once.
 */
export function flightBetween(before: KlondikeState, after: KlondikeState): Flight | undefined {
  if (before.seed !== after.seed || before.drawMode !== after.drawMode) return undefined;
  const id = (c: Card) => c.suit + c.rank;
  const was = new Map<string, number>();
  const old = piles(before);
  old.forEach(([, cards], i) => cards.forEach((c) => was.set(id(c), i)));
  let from: number | undefined;
  let to: number | undefined;
  let count = 0;
  const now = piles(after);
  for (let i = 0; i < now.length; i++) {
    for (const c of now[i]![1]) {
      const source = was.get(id(c));
      if (source === i) continue;
      if (source === undefined || (from !== undefined && (source !== from || i !== to))) return undefined;
      from = source;
      to = i;
      count++;
    }
  }
  if (from === undefined || to === undefined) return undefined;
  const target = now[to]![0];
  return { from: old[from]![0], to: target, cards: now[to]![1].slice(-count), rest: without(after, target, count) };
}

function without(s: KlondikeState, at: Place, count: number): KlondikeState {
  switch (at.kind) {
    case 'stock':
      return { ...s, stock: s.stock.slice(0, -count) };
    case 'waste':
      return { ...s, waste: s.waste.slice(0, -count) };
    case 'foundation':
      return { ...s, foundations: s.foundations.map((f, i) => (i === at.index ? f.slice(0, -count) : f)) };
    case 'tableau':
      return { ...s, tableau: s.tableau.map((c, i) => (i === at.index ? { ...c, up: c.up.slice(0, -count) } : c)) };
  }
}
