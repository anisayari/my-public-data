const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { fetchSnapshot, videoDetails, writeSnapshot } = require('./update');

const channel = {
  snippet: { title: 'test' },
  statistics: { videoCount: '51' },
  contentDetails: { relatedPlaylists: { uploads: 'playlist' } },
};
const video = id => ({
  id,
  snippet: { title: id, publishedAt: '2021-01-01' },
  statistics: { viewCount: '10' },
  status: { privacyStatus: 'public' },
});
const entry = id => ({ contentDetails: { videoId: id } });

test('uploads paginate, ignore duplicates and exclude non-public videos', async () => {
  const calls = [];
  const snapshot = await fetchSnapshot('fake', 'channel', async url => {
    const resource = url.pathname.split('/').pop();
    calls.push(resource);
    if (resource === 'channels') return Response.json({ items: [channel] });
    if (resource === 'playlistItems') {
      return Response.json(url.searchParams.get('pageToken')
        ? { items: [entry('49'), entry('50'), entry('hidden')] }
        : { items: Array.from({ length: 50 }, (_, i) => entry(String(i))), nextPageToken: 'next' });
    }
    const ids = url.searchParams.get('id').split(',');
    assert.ok(ids.length <= 50);
    return Response.json({ items: ids.map(id => id === 'hidden'
      ? { ...video(id), status: { privacyStatus: 'unlisted' } } : video(id)) });
  });
  assert.deepEqual(calls, ['channels', 'playlistItems', 'playlistItems', 'videos', 'videos']);
  assert.equal(snapshot.data.totalVideos, 51);
  assert.equal(snapshot.metadata.statistics.totalViews, 510);
  assert.equal(snapshot.metadata.lastFetched, snapshot.data.lastUpdated);
});

test('repeating tokens and incomplete downloads cannot replace an archive', async () => {
  const mock = page => async url => Response.json(url.pathname.endsWith('/channels') ? { items: [channel] } : page);
  await assert.rejects(fetchSnapshot('fake', 'id', mock({ items: [], nextPageToken: 'same' })), /Repeated/);
  await assert.rejects(fetchSnapshot('fake', 'id', mock({ items: [] })), /empty/);
  await assert.rejects(fetchSnapshot('fake', 'id', mock({})), /Incomplete/);
});

test('empty channels have a numeric average and can be saved to a new directory', async t => {
  const dir = await fs.mkdtemp(join(tmpdir(), 'yt-fixture-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const snapshot = await fetchSnapshot('fake', 'id', async url => Response.json({
    items: url.pathname.endsWith('/channels') ? [{ ...channel, statistics: { videoCount: '0' } }] : [],
  }));
  await writeSnapshot(snapshot, dir);
  assert.deepEqual((await fs.readdir(dir)).sort(), ['data.json', 'metadata.json']);
  assert.equal(JSON.parse(await fs.readFile(join(dir, 'metadata.json'))).statistics.averageViews, 0);
});

test('zero or unknown duration is not a short video', () => {
  for (const [duration, expected, short] of [
    ['P1DT1H2M3S', 90123, false], ['PT2M', 120, false], ['PT59S', 59, true],
    ['P0D', 0, false], ['bad', 0, false],
  ]) {
    const row = videoDetails({ ...video('id'), contentDetails: { duration } });
    assert.equal(row.durationInSeconds, expected);
    assert.equal(row.isShort, short);
  }
});
