/** What the app tests share: a dealer, key presses on a clock that only runs forward, and the menu. */
import { type App, createApp, handleKey } from '../../src/app/index.ts';
import { draw } from '../../src/core/klondike.ts';
import { board } from '../helpers.ts';

/** A dealer that hands out 1000, 1001, … and does not claim they are winnable. */
export const seeds = () => {
  let n = 1000;
  return () => ({ seed: n++, verified: false });
};

/** The clock for `press`: it only runs forward, so a dialog never sees a key sent before it came up. */
let clock = 10_000;

/** Presses keys in order, one second apart. */
export function press(app: App, ...keys: string[]): App {
  const next = seeds();
  for (const k of keys) app = handleKey(app, k, (clock += 1000), next);
  return app;
}

export const run = (s: ReturnType<typeof board>) => createApp(s);

/** The esc menu, top to bottom. */
export const MENU = ['back', 'new', 'restart', 'draw', 'hint', 'deals', 'stats', 'help', 'lights', 'animation', 'quit'] as const;
/** The keys that choose an item from the esc menu. */
export const menu = (item: (typeof MENU)[number]): string[] => ['escape', ...Array<string>(MENU.indexOf(item)).fill('down'), 'enter'];
