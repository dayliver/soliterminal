import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { appendFileSync, existsSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApp, withCulprits } from '../src/app/index.ts';
import {
  CULPRIT_MAX_AGE_MS,
  appendCulprits,
  culpritPath,
  parseCulprits,
  readCulpritsIfChanged,
  removeCulprits,
  removeOldCulprits,
} from '../src/culprit-file.ts';
import { deal } from '../src/core/klondike.ts';

function scratch(): { stats: string; done: () => void } {
  const dir = mkdtempSync(join(tmpdir(), 'soliterminal-culprits-'));
  return { stats: join(dir, 'games.jsonl'), done: () => rmSync(dir, { recursive: true, force: true }) };
}

describe('culprit files', () => {
  test('one file per deal: seed, draw mode and redeal limit', () => {
    const a = culpritPath('/s/games.jsonl', { seed: 7, drawMode: 1, limit: 3 });
    assert.equal(a, join('/s', 'culprits', '7-d1-r3.jsonl'));
    assert.notEqual(culpritPath('/s/games.jsonl', { seed: 7, drawMode: 3, limit: 3 }), a);
    assert.match(culpritPath('/s/games.jsonl', { seed: 7, drawMode: 1, limit: Infinity }), /7-d1-ru\.jsonl$/);
  });

  test('damaged lines are skipped', () => {
    assert.deepEqual(parseCulprits('{"key":"a","proven":true}\n{"key":"b","pro\n\nnot json\n{"key":"c","proven":false}\n'), [
      { key: 'a', proven: true },
      { key: 'c', proven: false },
    ]);
  });

  test('two windows on one deal learn each other\'s losing moves through the file', () => {
    const { stats, done } = scratch();
    try {
      const path = culpritPath(stats, { seed: 5, drawMode: 1, limit: 3 });
      let one = createApp(deal(5, 1, 3));
      let two = createApp(deal(5, 1, 3));
      // Window one finds a losing move and writes it out.
      one = withCulprits(one, [{ key: 'lost-here', proven: true }], true);
      assert.equal(appendCulprits(path, one.culpritOutbox), true);
      // Window two picks it up, and only once.
      const read = readCulpritsIfChanged(path, -1)!;
      two = withCulprits(two, read.culprits);
      assert.equal(two.culprits.get('lost-here'), true);
      assert.equal(readCulpritsIfChanged(path, read.size), undefined);
      // A line cut short by a crash does not swallow the next one written.
      appendFileSync(path, '{"key":"half');
      appendCulprits(path, [{ key: 'next', proven: false }]);
      assert.deepEqual(readCulpritsIfChanged(path, read.size)!.culprits.map((c) => c.key), ['lost-here', 'next']);
      // The deal over, the file goes; reading a missing file is no news.
      removeCulprits(path);
      assert.equal(existsSync(path), false);
      assert.equal(readCulpritsIfChanged(path, read.size), undefined);
    } finally {
      done();
    }
  });

  test('old files are cleared at start, except the deal being played', () => {
    const { stats, done } = scratch();
    try {
      const keep = culpritPath(stats, { seed: 1, drawMode: 1, limit: 3 });
      const old = culpritPath(stats, { seed: 2, drawMode: 1, limit: 3 });
      const recent = culpritPath(stats, { seed: 3, drawMode: 1, limit: 3 });
      for (const p of [keep, old, recent]) appendCulprits(p, [{ key: 'k', proven: true }]);
      const long = (Date.now() - CULPRIT_MAX_AGE_MS - 60_000) / 1000;
      utimesSync(keep, long, long);
      utimesSync(old, long, long);
      writeFileSync(recent, '{"key":"k","proven":true}\n');
      removeOldCulprits(stats, keep);
      assert.deepEqual([existsSync(keep), existsSync(old), existsSync(recent)], [true, false, true]);
    } finally {
      done();
    }
  });
});
