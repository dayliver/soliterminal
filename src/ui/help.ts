import { ScreenBuffer } from './screen.ts';
import type { DrawMode } from '../core/klondike.ts';
import { type GameRecord, type ModeStats, type Stats, flawlessRate, lostBefore, statsFor, winRate } from '../stats.ts';

const HELP: [string, string][] = [
  ['', 'Press where cards come from, then where they go.'],
  ['', ''],
  ['q', 'draw from the stock'],
  ['w', 'the waste'],
  ['a s d f g h j', 'tableau columns 1 to 7'],
  ['i', 'send to its foundation (the usual way)'],
  ['r t y u', 'one particular foundation'],
  ['same key twice', 'send them on, as enter does (a third time takes the cursor\'s)'],
  ['', ''],
  ['arrows', 'move round the board; up and down change rows'],
  ['down in a column', 'choose cards from the top of the run, one fewer each time'],
  ['', '  (cards in hand are put back first, and chosen from)'],
  ['space', 'pick up / put down at the cursor; draw on the stock'],
  ['enter', "send the cursor's cards on (home first); with a choice of places,"],
  ['', '  they light up as (r) (s): press one, or arrows and enter'],
  ['z', 'undo'],
  ['? or /', 'a hint: the solver\'s next move (asks first)'],
  ['tab', 'large / compact cards'],
  ['b', 'dim the screen, a step at a time'],
  ['v', 'card animation on / off'],
  ['esc', 'put held cards back; otherwise the menu:'],
  ['', '  new game, restart, Draw 1 / 3, hint, seeds, statistics, keys'],
  ['x', 'quit (asks first; the game is kept for next time)'],
  ['ctrl+q', 'quit at once (ctrl+c too); the game is still kept'],
  ['', ''],
  ['', 'Win ✓ in the header: this position can still be won.'],
  ['', 'Win 0%: it cannot. You will be offered a retry.'],
  ['', '↺3 under the stock: redeals left (turning the waste over).'],
  ['', 'A trip through the stock with no move: the game says one is there.'],
  ['', 'The cursor stays where cards came from: what turns up there is next.'],
];

export function renderHelp(width: number, height: number, ascii = false): ScreenBuffer {
  const buf = new ScreenBuffer(width, height);
  const sep = ascii ? '-' : '·';
  buf.put(1, 0, `soliterminal ${sep} Help`, { fg: 'header' });
  HELP.forEach(([key, text], i) => {
    const y = i + 2;
    if (!key) {
      buf.put(3, y, ascii ? text.replace('✓', 'ok').replace('↺', 'O') : text, { fg: 'text' });
      return;
    }
    buf.put(3, y, key, { fg: 'key' });
    buf.put(20, y, text, { fg: 'text' });
  });
  buf.put(1, Math.min(height - 1, HELP.length + 3), 'Press any key to go back to the game.', { fg: 'message' });
  return buf;
}

/** Time on the clock, like 03:41. */
export function formatTime(ms: number): string {
  const s = Math.floor(ms / 1000);
  return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
}

/** Statistics for both draw modes, side by side. */
export function renderStats(width: number, height: number, stats: Stats, ascii = false): ScreenBuffer {
  const buf = new ScreenBuffer(width, height);
  buf.put(1, 0, `soliterminal ${ascii ? '-' : '·'} Statistics`, { fg: 'header' });
  const rows: [string, (m: ModeStats) => string][] = [
    ['Deals played', (m) => String(m.played)],
    ['Won', (m) => String(m.won)],
    ['Win rate', (m) => `${winRate(m)}%`],
    ['Flawless', (m) => `${m.flawless} (${flawlessRate(m)}%)`],
    ['Comebacks', (m) => String(m.won - m.flawless)],
    ['Streak', (m) => String(m.streak)],
    ['Longest streak', (m) => String(m.bestStreak)],
    ['Best time', (m) => (m.bestMs === undefined ? '-' : formatTime(m.bestMs))],
    ['Fewest moves', (m) => (m.fewestMoves === undefined ? '-' : String(m.fewestMoves))],
  ];
  const col = [20, 32];
  buf.put(col[0]!, 2, 'Draw 1', { fg: 'key', bold: true });
  buf.put(col[1]!, 2, 'Draw 3', { fg: 'key', bold: true });
  rows.forEach(([label, value], i) => {
    const y = 4 + i;
    buf.put(3, y, label, { fg: 'text' });
    buf.put(col[0]!, y, value(statsFor(stats, 1)), { fg: 'text', bold: true });
    buf.put(col[1]!, y, value(statsFor(stats, 3)), { fg: 'text', bold: true });
  });
  buf.put(3, 5 + rows.length, 'A deal counts once, however often it was lost on the way.', { fg: 'dim' });
  buf.put(3, 6 + rows.length, 'Flawless: never lost. Comeback: won after a loss. Not won: ends the streak.', { fg: 'dim' });
  buf.put(1, Math.min(height - 1, rows.length + 8), 'Press any key to go back to the game.', { fg: 'message' });
  return buf;
}

/** The game on screen, so its row in the list shows the clock as it runs. */
export interface CurrentGame {
  readonly seed: number;
  readonly drawMode: DrawMode;
  readonly ms: number;
  readonly moves: number;
  /** Under way: a card has moved and it is not finished. */
  readonly playing: boolean;
}

/** A date and time in the player's own time zone, like 11-26 14:02. */
export const formatWhen = (at: number): string => {
  if (at <= 0) return '';
  const d = new Date(at);
  const two = (n: number) => String(n).padStart(2, '0');
  return `${two(d.getMonth() + 1)}-${two(d.getDate())} ${two(d.getHours())}:${two(d.getMinutes())}`;
};

/** The deals screen: a seed to type, and recent games to choose from. */
export function renderDeals(
  width: number,
  height: number,
  recent: readonly GameRecord[],
  screen: { readonly typed: string; readonly index: number; readonly drawMode: DrawMode; readonly note?: string },
  current: CurrentGame,
  ascii = false,
): ScreenBuffer {
  const buf = new ScreenBuffer(width, height);
  buf.put(1, 0, `soliterminal ${ascii ? '-' : '·'} Deals`, { fg: 'header' });
  let x = buf.put(3, 2, 'Seed  ', { fg: 'text' });
  x = buf.put(x, 2, screen.typed, { fg: 'key', bold: true });
  buf.put(x, 2, ' ', { bg: 'cursor' });
  buf.put(Math.max(x + 3, 24), 2, `Draw ${screen.drawMode}  (${ascii ? 'left / right' : '← →'} switches)`, { fg: 'dim' });
  // What became of the typed deal before.
  if (screen.typed) {
    const seed = Number(screen.typed);
    const won = recent.find((g) => g.seed === seed && g.drawMode === screen.drawMode && g.result === 'won');
    const lost = recent.find((g) => g.seed === seed && g.drawMode === screen.drawMode && g.result === 'lost');
    if (won) buf.put(9, 3, `Won on ${formatWhen(won.at)}: won deals are not played again.`, { fg: 'red' });
    else if (lost) buf.put(9, 3, `Lost on ${formatWhen(lost.at)}.`, { fg: 'message' });
  }

  buf.put(3, 4, 'Your games', { fg: 'key', bold: true });
  const cols = [5, 16, 22, 35, 41, 47, 55, 61, 69];
  ['Seed', 'Draw', 'Result', 'Time', 'Moves', 'Redeals', 'Hints', 'Level', 'When'].forEach((h, i) => buf.put(cols[i]!, 5, h, { fg: 'dim' }));
  const room = Math.max(1, height - 11);
  // Keep the chosen row in view.
  const first = Math.max(0, Math.min(screen.index - room + 1, recent.length - room));
  if (recent.length === 0) buf.put(5, 6, 'None yet: games are listed once they are won or given up.', { fg: 'dim' });
  recent.slice(first, first + room).forEach((g, k) => {
    const i = first + k;
    const y = 6 + k;
    const chosen = screen.typed === '' && i === screen.index;
    // A loss proven in play says at which move; one given up while it might still be won says so.
    const lost = g.lostAt === undefined ? (['gave up', 'message'] as const) : g.lostAt === 0 ? (['no win', 'red'] as const) : ([`lost @${g.lostAt}`, 'red'] as const);
    // A win after losing the deal says how many times it was lost first.
    const before = g.result === 'won' ? lostBefore(recent, g) : 0;
    const won = before === 0 ? 'won' : `won, ${before} lost`;
    const [result, fg] = g.result === 'won' ? ([won, 'key'] as const) : lost;
    if (chosen) buf.put(3, y, ascii ? '>' : '›', { fg: 'key', bold: true });
    buf.put(cols[0]!, y, String(g.seed), { fg: chosen ? 'key' : 'text', bold: chosen });
    buf.put(cols[1]!, y, String(g.drawMode), { fg: 'text' });
    buf.put(cols[2]!, y, result, { fg });
    buf.put(cols[3]!, y, formatTime(g.ms), { fg: 'text' });
    buf.put(cols[4]!, y, String(g.moves).padStart(5), { fg: 'text' });
    buf.put(cols[6]!, y, String(g.hints ?? 0).padStart(3), { fg: g.hints ? 'text' : 'dim' });
    buf.put(cols[8]!, y, formatWhen(g.at), { fg: 'dim' });
    // Deals are rated in the background: … until then, ? if no win was found to rate them by.
    const level = g.level === undefined ? (ascii ? '..' : '…') : (['?', 'easy', 'medium', 'hard'] as const)[g.level];
    buf.put(cols[7]!, y, level, { fg: g.level === 3 ? 'red' : g.level === undefined ? 'dim' : 'text' });
    if (g.result === 'won' && g.redeals !== undefined) buf.put(cols[5]!, y, String(g.redeals).padStart(3), { fg: 'text' });
  });

  const foot = Math.min(height - 3, 7 + Math.min(room, Math.max(recent.length, 1)));
  const arrows = ascii ? 'up / down' : '↑ ↓';
  buf.put(1, foot, `Type a seed, or choose a game with ${arrows}. Enter plays it; esc goes back.`, { fg: 'message' });
  if (screen.note) buf.put(1, foot + 1, screen.note, { fg: 'red', bold: true });
  else if (current.playing) buf.put(1, foot + 1, `Playing another deal gives up seed ${current.seed}: it counts as a loss.`, { fg: 'dim' });
  return buf;
}

/** A centred notice, used when the window is too small to draw the board. */
export function renderNotice(width: number, height: number, lines: string[]): ScreenBuffer {
  const buf = new ScreenBuffer(Math.max(width, 1), Math.max(height, 1));
  const top = Math.max(0, Math.floor((height - lines.length) / 2));
  lines.forEach((line, i) => {
    const x = Math.max(0, Math.floor((width - line.length) / 2));
    buf.put(x, top + i, line, { fg: i === 0 ? 'message' : 'text' });
  });
  return buf;
}
