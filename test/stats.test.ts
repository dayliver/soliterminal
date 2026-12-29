import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { appendFileSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { EMPTY_STATS, type GameRecord, type Stats, dealLevel, dealPlays, flawlessRate, eventLine, foldLog, lostBefore, parseLegacyStats, pastGame, recordLoss, recordWin, statsFor, unrated, winRate, withLevel } from '../src/stats.ts';
import { appendStats, loadSettings, loadStats, saveSettings, saveShare, sharePath, statsPath } from '../src/stats-file.ts';

const gid = (seed: number) => seed.toString(16).padStart(8, '0');
const won = (seed: number, redeals = 0) => ({ id: gid(seed), seed, at: seed, redeals });
const lost = (seed: number, extra: object = {}) => ({ id: gid(seed), seed, ms: 5_000, moves: 9, at: seed, ...extra });

describe('stats', () => {
  test('worked out from the games finished, per draw mode', () => {
    let s = recordWin(EMPTY_STATS, 1, 90_000, 120, won(1)).stats;
    s = recordWin(s, 1, 80_000, 130, won(2)).stats;
    s = recordLoss(s, 1, lost(3)).stats;
    const m = statsFor(s, 1);
    assert.deepEqual(m, { played: 3, won: 2, flawless: 2, streak: 0, bestStreak: 2, bestMs: 80_000, fewestMoves: 120 });
    assert.equal(winRate(m), 67);
    assert.deepEqual(statsFor(s, 3), statsFor(EMPTY_STATS, 3));
    s = recordWin(s, 1, 1, 1, won(4)).stats;
    assert.deepEqual([statsFor(s, 1).streak, statsFor(s, 1).played], [1, 4]);
  });

  test('a game is counted once, however many times it is finished', () => {
    // The same game played on in two windows: the first to finish it counts.
    let s = recordWin(EMPTY_STATS, 1, 9, 9, won(1)).stats;
    s = recordLoss(s, 1, lost(1)).stats;
    assert.deepEqual(s.games.map((g) => g.result), ['won']);
  });

  test('a win reports new records, but not on the very first win', () => {
    const first = recordWin(EMPTY_STATS, 3, 100_000, 100, won(1));
    assert.equal(first.record.bestTime, false);
    const second = recordWin(first.stats, 3, 90_000, 110, won(2, 2));
    assert.deepEqual([second.record.bestTime, second.record.fewestMoves, second.record.redeals], [true, false, 2]);
  });

  test('a loss keeps the redeal limit of the deal and the move that lost it; the level comes later', () => {
    let s = recordLoss(EMPTY_STATS, 1, lost(5, { limit: 3, lostAt: 38 })).stats;
    s = recordLoss(s, 1, lost(6, { limit: Infinity })).stats; // given up
    assert.deepEqual(s.games.map((g) => [g.seed, g.limit, g.lostAt]), [[6, null, undefined], [5, 3, 38]]);
    const first = unrated(s)!;
    assert.equal(first.seed, 6); // newest first
    s = withLevel(s, first.id, 2);
    assert.equal(unrated(s)!.seed, 5);
    s = withLevel(s, unrated(s)!.id, 0);
    assert.equal(unrated(s), undefined);
    assert.equal(pastGame(s, 5, 1, 'lost', 3)?.lostAt, 38);
    assert.equal(pastGame(s, 5, 3, 'lost', 3), undefined); // the other draw mode is another deal
    assert.equal(pastGame(s, 5, 1, 'lost', Infinity), undefined); // and so is another redeal limit
    assert.equal(pastGame(s, 6, 1, 'lost', Infinity)?.seed, 6);
    assert.equal(pastGame({ games: [{ ...s.games[1]!, limit: undefined }] }, 5, 1, 'lost', 0)?.seed, 5); // a record from before limits
  });
});

describe('deals, not tries', () => {
  const rec = (id: string, seed: number, result: 'won' | 'lost', extra: Partial<GameRecord> = {}): GameRecord => ({ id, seed, drawMode: 1, result, ms: 1, moves: 1, at: 1, limit: 3, ...extra });
  /** Newest first, as the log folds them. */
  const s = (...oldestFirst: GameRecord[]): Stats => ({ games: [...oldestFirst].reverse() });

  test('losses on the way to a win make one deal, a comeback, and keep the streak', () => {
    const m = statsFor(s(rec('a0000001', 1, 'won', { play: 'a0000001' }), rec('b0000001', 2, 'lost', { play: 'b0000000', lostAt: 3 }), rec('b0000002', 2, 'lost', { play: 'b0000000', lostAt: 5 }), rec('b0000000', 2, 'won', { play: 'b0000000' })), 1);
    assert.deepEqual([m.played, m.won, m.flawless, m.streak, m.bestStreak], [2, 2, 1, 2, 2]);
    assert.equal(flawlessRate(m), 50);
  });

  test('a deal lost and not won since counts as not won, and ends the streak', () => {
    const m = statsFor(s(rec('a0000001', 1, 'won', { play: 'a0000001' }), rec('b0000001', 2, 'lost', { play: 'b0000000', lostAt: 3 })), 1);
    assert.deepEqual([m.played, m.won, m.streak, m.bestStreak], [2, 1, 0, 1]);
  });

  test('records from before plays were kept: tries that follow on at the same deal are one deal', () => {
    const plays = dealPlays(s(rec('00000001', 5, 'lost', { lostAt: 2 }), rec('00000002', 5, 'lost', { lostAt: 4 }), rec('00000003', 5, 'won'), rec('00000004', 5, 'lost', { lostAt: 1 }), rec('00000005', 6, 'lost'), rec('00000006', 7, 'won', { limit: null })).games);
    assert.deepEqual(plays.map((p) => [p.records.length, p.win?.id, p.losses]), [[3, '00000003', 2], [1, undefined, 1], [1, undefined, 1], [1, '00000006', 0]]);
    // A new play of a deal does not join an old one.
    assert.equal(dealPlays(s(rec('00000001', 5, 'lost'), rec('c0000000', 5, 'won', { play: 'c0000000' })).games).length, 2);
  });

  test('the play of a record is read back from the log', () => {
    const line = eventLine({ game: rec('b0000001', 2, 'lost', { play: 'b0000000' }) });
    assert.equal(foldLog(line + eventLine({ game: rec('b0000002', 2, 'lost', { play: 'not hex' }) })).games.map((g) => g.play).join(','), ',b0000000');
  });
});

describe('moving the old statistics file', () => {
  test('two windows moving the same file name each game alike', () => {
    const old = { games: [{ seed: 1, drawMode: 1, result: 'won', ms: 5, moves: 9, at: 1 }, { seed: 1, drawMode: 1, result: 'won', ms: 5, moves: 9, at: 1 }] };
    const a = parseLegacyStats(old).games.map((g) => g.id);
    assert.deepEqual(a, parseLegacyStats(JSON.parse(JSON.stringify(old))).games.map((g) => g.id));
    assert.notEqual(a[0], a[1]); // two equal games are still two
  });

  test('a log that appeared meanwhile is left as it is', () => {
    const dir = mkdtempSync(join(tmpdir(), 'soliterminal-'));
    try {
      const log = join(dir, 'games.jsonl');
      writeFileSync(join(dir, 'stats.json'), JSON.stringify({ games: [{ seed: 1, drawMode: 1, result: 'won', ms: 5, moves: 9, at: 1 }] }));
      assert.equal(loadStats(log).games.length, 1);
      appendStats(log, [{ game: { id: 'abcdef01', seed: 2, drawMode: 1, result: 'lost', ms: 1, moves: 1, at: 2 } }]);
      assert.equal(loadStats(log).games.length, 2); // not moved over again
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('levels and tries per deal', () => {
  const rec = (id: string, seed: number, result: 'won' | 'lost', extra: Partial<GameRecord> = {}): GameRecord => ({ id, seed, drawMode: 1, result, ms: 1, moves: 1, at: 1, limit: 3, ...extra });

  test('a deal is rated once: its other games, won ones too, take that level', () => {
    const s: Stats = { games: [rec('0000000c', 5, 'won'), rec('0000000b', 5, 'lost', { level: 3 }), rec('0000000a', 6, 'lost')] };
    assert.equal(unrated(s)!.id, '0000000c'); // wins are rated too
    assert.equal(dealLevel(s, s.games[0]!), 3);
    assert.equal(dealLevel(s, s.games[2]!), undefined);
    // Another limit, or the other draw mode, is another deal.
    assert.equal(dealLevel(s, rec('0000000d', 5, 'won', { limit: null })), undefined);
    assert.equal(dealLevel(s, rec('0000000d', 5, 'won', { drawMode: 3 })), undefined);
  });

  test('a win counts the losses of its deal before it', () => {
    const games = [rec('00000004', 5, 'won'), rec('00000003', 6, 'lost'), rec('00000002', 5, 'lost'), rec('00000001', 5, 'lost')];
    assert.equal(lostBefore(games, games[0]!), 2);
    assert.equal(lostBefore(games, games[2]!), 1);
  });

  test('levels of wins and hints are read back from the log', () => {
    const s = foldLog(
      eventLine({ game: rec('0000000a', 5, 'won', { hints: 3 }) }) + eventLine({ level: { id: '0000000a', level: 2 } }),
    );
    assert.deepEqual([s.games[0]!.level, s.games[0]!.hints], [2, 3]);
  });
});

describe('settings', () => {
  test('the dim level is kept next to the statistics; a missing or odd file means normal', () => {
    const dir = mkdtempSync(join(tmpdir(), 'soliterminal-'));
    try {
      const stats = join(dir, 'games.jsonl');
      assert.deepEqual(loadSettings(stats), { dim: 0, motion: true });
      assert.equal(saveSettings(stats, { dim: 2, motion: false }), true);
      assert.deepEqual(loadSettings(stats), { dim: 2, motion: false });
      writeFileSync(join(dir, 'settings.json'), '{"dim":9}');
      assert.deepEqual(loadSettings(stats), { dim: 0, motion: true });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('the statistics log', () => {
  const sample = (): { lines: string; stats: Stats } => {
    const w = recordWin(EMPTY_STATS, 1, 90_000, 120, won(7, 2));
    const l = recordLoss(w.stats, 3, lost(8, { lostAt: 4 }));
    const lines = eventLine({ game: w.game }) + eventLine({ game: l.game }) + eventLine({ level: { id: gid(8), level: 3 } }) + eventLine({ sent: [gid(7)] });
    return { lines, stats: l.stats };
  };

  test('folds into the games, newest first, with levels and sent marks applied', () => {
    const s = foldLog(sample().lines);
    assert.deepEqual(s.games.map((g) => [g.seed, g.result, g.level, g.sent]), [[8, 'lost', 3, undefined], [7, 'won', undefined, true]]);
  });

  test('skips damaged lines and counts a game finished twice once', () => {
    const { lines } = sample();
    const again = eventLine({ game: { id: gid(7), seed: 7, drawMode: 1, result: 'lost', ms: 1, moves: 1, at: 7 } });
    const s = foldLog('{ not json\n' + lines + again + '{"game":{"seed":1}}\n' + '{"game":{"id":"00');
    assert.deepEqual(s.games.map((g) => [g.seed, g.result]), [[8, 'lost'], [7, 'won']]);
  });

  test('lives in the usual state folder for each platform', () => {
    assert.equal(statsPath({}, 'linux', '/home/a'), '/home/a/.local/state/soliterminal/games.jsonl');
    assert.equal(statsPath({ XDG_STATE_HOME: '/x' }, 'linux', '/home/a'), '/x/soliterminal/games.jsonl');
    assert.equal(statsPath({ LOCALAPPDATA: 'C:\\L' }, 'win32', 'C:\\U'), join('C:\\L', 'soliterminal', 'games.jsonl'));
    assert.equal(statsPath({ SOLITERMINAL_STATS: '/tmp/s.jsonl' }, 'linux'), '/tmp/s.jsonl');
  });

  test('two windows appending at once both keep their games', () => {
    const dir = mkdtempSync(join(tmpdir(), 'soliterminal-'));
    try {
      const path = join(dir, 'a', 'b', 'games.jsonl');
      assert.deepEqual(loadStats(path), EMPTY_STATS);
      // Both start from an empty record, and each appends its own game.
      const a = recordWin(loadStats(path), 1, 1000, 50, won(1));
      const b = recordLoss(loadStats(path), 1, lost(2));
      assert.equal(appendStats(path, [{ game: a.game }]), true);
      assert.equal(appendStats(path, [{ game: b.game }]), true);
      assert.deepEqual(loadStats(path).games.map((g) => g.seed), [2, 1]);
      // A write cut short does not swallow the next line.
      appendFileSync(path, '{"game":{"id":"0000');
      appendStats(path, [{ level: { id: gid(2), level: 1 } }]);
      assert.equal(loadStats(path).games[0]!.level, 1);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test('the share state is a file of its own next to the log', () => {
    const dir = mkdtempSync(join(tmpdir(), 'soliterminal-'));
    try {
      const path = join(dir, 'games.jsonl');
      const share = { id: '0b7c2b8e-6f1a-4d3e-9c55-2f0e8a1b3c4d', asked: 100, pending: true };
      assert.equal(saveShare(path, share), true);
      assert.deepEqual(loadStats(path), { games: [], share });
      writeFileSync(sharePath(path), '{ broken');
      assert.deepEqual(loadStats(path), EMPTY_STATS);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("an earlier version's stats.json moves into the log once, unfinished games left out", () => {
    const dir = mkdtempSync(join(tmpdir(), 'soliterminal-'));
    try {
      const share = { id: '0b7c2b8e-6f1a-4d3e-9c55-2f0e8a1b3c4d', sent: 0, asked: 0, pending: false };
      const old = {
        games: [
          { seed: 3, drawMode: 1, result: 'playing', ms: 0, moves: 0, at: 30 },
          { seed: 2, drawMode: 1, result: 'lost', ms: 9, moves: 9, at: 20, level: 2 },
          { seed: 1, drawMode: 3, result: 'won', ms: 8, moves: 8, at: 10, redeals: 1, sent: true },
        ],
        share,
      };
      writeFileSync(join(dir, 'stats.json'), JSON.stringify(old));
      const path = join(dir, 'games.jsonl');
      const s = loadStats(path);
      assert.deepEqual(s.games.map((g) => [g.seed, g.result, g.level, g.sent]), [[2, 'lost', 2, undefined], [1, 'won', undefined, true]]);
      assert.ok(s.games.every((g) => /^[0-9a-f]{16}$/.test(g.id)));
      assert.deepEqual(s.share, { id: share.id, asked: 0, pending: false });
      assert.ok(existsSync(join(dir, 'stats.json'))); // left where it was
      // Only once: the ids given on the way over stay.
      assert.deepEqual(loadStats(path).games.map((g) => g.id), s.games.map((g) => g.id));
      assert.equal(readFileSync(path, 'utf8').trim().split('\n').length, 2);
      // Old files with bare counts bring nothing over.
      assert.deepEqual(parseLegacyStats({ draw1: { played: 31, won: 17 } }).games, []);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
