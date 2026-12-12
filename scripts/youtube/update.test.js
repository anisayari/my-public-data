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

const sample = stamp => ({
  data: { lastUpdated: stamp, totalVideos: 0, videos: [] },
  metadata: { lastFetched: stamp },
});

test('metadata publication failure restores the old pair or removes a first data file', async t => {
  const dir = await fs.mkdtemp(join(tmpdir(), 'yt-pair-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const data = join(dir, 'data.json');
  const metadata = join(dir, 'metadata.json');
  const rename = fs.rename;
  const failSecond = t.mock.method(fs, 'rename', async (source, target) => {
    if (target === metadata) throw new Error('test interruption');
    return rename(source, target);
  });

  await assert.rejects(writeSnapshot(sample('first'), dir), /interruption/);
  assert.deepEqual(await fs.readdir(dir), []);
  await fs.writeFile(data, 'original data');
  await fs.writeFile(metadata, 'original metadata');
  await assert.rejects(writeSnapshot(sample('second'), dir), /interruption/);
  assert.equal(await fs.readFile(data, 'utf8'), 'original data');
  assert.equal(await fs.readFile(metadata, 'utf8'), 'original metadata');

  failSecond.mock.restore();
  await writeSnapshot(sample('retry'), dir);
  assert.equal(JSON.parse(await fs.readFile(data, 'utf8')).lastUpdated, 'retry');
  assert.equal(JSON.parse(await fs.readFile(metadata, 'utf8')).lastFetched, 'retry');
  assert.deepEqual((await fs.readdir(dir)).sort(), ['data.json', 'metadata.json']);
});

test('an independent edit during rollback is preserved alongside recovery files', async t => {
  const dir = await fs.mkdtemp(join(tmpdir(), 'yt-edit-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const data = join(dir, 'data.json');
  const metadata = join(dir, 'metadata.json');
  await writeSnapshot(sample('previous'), dir);
  const rename = fs.rename;
  t.mock.method(fs, 'rename', async (source, target) => {
    if (target === metadata) {
      await fs.writeFile(data, 'independent edit');
      throw new Error('test interruption');
    }
    return rename(source, target);
  });
  await assert.rejects(writeSnapshot(sample('next'), dir), /Review .tmp-snapshot/);
  await assert.rejects(writeSnapshot(sample('another'), dir), { code: 'EEXIST' });
  assert.equal(await fs.readFile(data, 'utf8'), 'independent edit');
  assert.equal(JSON.parse(await fs.readFile(metadata, 'utf8')).lastFetched, 'previous');
  const backup = join(dir, '.tmp-snapshot', 'previous-data.json');
  assert.equal(JSON.parse(await fs.readFile(backup, 'utf8')).lastUpdated, 'previous');
});

test('competing writers cannot publish a mixed snapshot', async t => {
  const dir = await fs.mkdtemp(join(tmpdir(), 'yt-race-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const results = await Promise.allSettled(Array.from(
    { length: 12 }, (_, i) => writeSnapshot(sample(String(i)), dir),
  ));
  assert.ok(results.some(result => result.status === 'fulfilled'));
  for (const result of results) {
    if (result.status === 'rejected') assert.equal(result.reason.code, 'EEXIST');
  }
  const data = JSON.parse(await fs.readFile(join(dir, 'data.json'), 'utf8'));
  const info = JSON.parse(await fs.readFile(join(dir, 'metadata.json'), 'utf8'));
  assert.equal(data.lastUpdated, info.lastFetched);

  const mismatch = sample('old');
  mismatch.metadata.lastFetched = 'new';
  await assert.rejects(writeSnapshot(mismatch, dir), /dates differ/);
  const cyclic = sample('broken');
  cyclic.metadata.loop = cyclic;
  await assert.rejects(writeSnapshot(cyclic, dir), TypeError);
  assert.deepEqual(JSON.parse(await fs.readFile(join(dir, 'data.json'), 'utf8')), data);
});
