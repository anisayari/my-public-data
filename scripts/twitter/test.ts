import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { formatBookmarks, saveBookmarks } from './fetch-bookmarks.js';

test('bookmarks retain their order even when some authors are unavailable', () => {
  const posts = formatBookmarks([
    { id: '1', text: 'first', author_id: 'a', edit_history_tweet_ids: ['1'] },
    { id: '2', text: 'second', author_id: 'b', edit_history_tweet_ids: ['2'] },
  ], [{ id: 'b', name: 'Example', username: 'test' }]);
  assert.deepEqual(posts.map(post => post.author_username), [undefined, 'test']);
});

test('snapshot and metadata share a timestamp and the previous file is backed up', async t => {
  const dir = await fs.mkdtemp(join(tmpdir(), 'bookmarks-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const path = join(dir, 'bookmarks.json');
  await fs.writeFile(path, 'old');
  await saveBookmarks([], dir);
  const backups = join(dir, 'backups');
  const [backup] = await fs.readdir(backups);
  assert.equal(await fs.readFile(join(backups, backup), 'utf8'), 'old');
  const snapshot = JSON.parse(await fs.readFile(path, 'utf8'));
  const metadata = JSON.parse(await fs.readFile(join(dir, 'metadata.json'), 'utf8'));
  assert.deepEqual(snapshot.bookmarks, []);
  assert.deepEqual(metadata, { last_updated: snapshot.last_updated, bookmark_count: 0 });
});
