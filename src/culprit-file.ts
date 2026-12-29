import { appendFileSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import type { Culprit } from './app/index.ts';
import type { DrawMode } from './core/klondike.ts';

/**
 * The moves that lost a deal, kept while the deal is played so every window
 * on it learns them: one file per deal in `culprits/` next to the statistics,
 * a line per culprit, only ever appended to. Two windows writing at once each
 * add whole lines. A file is removed once the deal is over (won, or given up
 * for another); one left behind by a window that was killed is removed by a
 * later start once it is old. What a file says is never wrong for its deal: a
 * position proven lost stays lost.
 */

/** A deal, as far as the culprits go: the same seed and draw mode with another redeal limit is another deal. */
export interface DealId {
  readonly seed: number;
  readonly drawMode: DrawMode;
  /** Redeals the deal allows (`Infinity` for no limit). */
  readonly limit: number;
}

export const culpritDir = (statsFile: string): string => join(dirname(statsFile), 'culprits');

export function culpritPath(statsFile: string, d: DealId): string {
  const limit = Number.isFinite(d.limit) ? String(d.limit) : 'u';
  return join(culpritDir(statsFile), `${d.seed}-d${d.drawMode}-r${limit}.jsonl`);
}

const isCulprit = (x: unknown): x is Culprit =>
  typeof x === 'object' && x !== null && typeof (x as Culprit).key === 'string' && typeof (x as Culprit).proven === 'boolean';

/** The culprits written so far. A missing file is none; a damaged line is skipped. */
export function parseCulprits(text: string): Culprit[] {
  const out: Culprit[] = [];
  for (const line of text.split('\n')) {
    if (!line.trim()) continue;
    try {
      const c: unknown = JSON.parse(line);
      if (isCulprit(c)) out.push({ key: c.key, proven: c.proven });
    } catch {
      // A line cut short by a crash.
    }
  }
  return out;
}

/** Adds culprits in a single write, each on a line of its own. Never throws. */
export function appendCulprits(path: string, culprits: readonly Culprit[]): boolean {
  if (culprits.length === 0) return true;
  try {
    mkdirSync(dirname(path), { recursive: true });
    // A leading newline keeps a line cut short from swallowing the first one written here.
    appendFileSync(path, '\n' + culprits.map((c) => JSON.stringify({ key: c.key, proven: c.proven })).join('\n') + '\n');
    return true;
  } catch {
    return false;
  }
}

/**
 * Reads a deal's culprits when the file changed since `seen` (its size, as
 * it only grows). Returns undefined when nothing new is there.
 */
export function readCulpritsIfChanged(path: string, seen: number): { culprits: Culprit[]; size: number } | undefined {
  let size: number;
  try {
    size = statSync(path).size;
  } catch {
    return undefined;
  }
  if (size === seen) return undefined;
  try {
    return { culprits: parseCulprits(readFileSync(path, 'utf8')), size };
  } catch {
    return undefined;
  }
}

export function removeCulprits(path: string): void {
  try {
    rmSync(path, { force: true });
  } catch {
    // Nothing worth stopping for.
  }
}

/** Files older than this are from deals no window is playing any more. */
export const CULPRIT_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;

/** Removes old files, except `keep`: the deal being played, however long ago it was lost. */
export function removeOldCulprits(statsFile: string, keep: string, now = Date.now()): void {
  const dir = culpritDir(statsFile);
  let names: string[];
  try {
    names = readdirSync(dir);
  } catch {
    return;
  }
  for (const name of names) {
    const path = join(dir, name);
    if (path === keep || !name.endsWith('.jsonl')) continue;
    try {
      if (now - statSync(path).mtimeMs > CULPRIT_MAX_AGE_MS) rmSync(path, { force: true });
    } catch {
      // Removed by another window meanwhile.
    }
  }
}
