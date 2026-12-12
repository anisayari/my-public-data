import test from 'node:test';
import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parse } from 'dotenv';
import { pkceChallenge, storeToken } from './token-store.js';

test('S256 challenge matches the public RFC 7636 test vector', () => {
  const challenge = pkceChallenge('dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk');
  assert.equal(challenge, 'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM');
});

test('local rotation inserts missing entries and removes stale duplicates', async t => {
  const dir = await fs.mkdtemp(join(tmpdir(), 'twitter-local-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const file = join(dir, '.env');
  await fs.writeFile(file, '# note\r\nANOTHER_TWITTER_REFRESH_TOKEN=keep\r\n');
  await storeToken('mock-1', 300, file, {});
  await fs.appendFile(file, 'export TWITTER_REFRESH_TOKEN = obsolete\r\n');
  await storeToken('mock-$&-2=', 600, file, {});
  const raw = await fs.readFile(file, 'utf8');
  assert.equal(parse(raw).TWITTER_REFRESH_TOKEN, 'mock-$&-2=');
  assert.equal(parse(raw).ANOTHER_TWITTER_REFRESH_TOKEN, 'keep');
  assert.ok(raw.startsWith('# note\r\n'));
  assert.ok(!raw.includes('obsolete'));
  assert.equal(raw.match(/^TWITTER_REFRESH_TOKEN=/gm)?.length, 1);
  assert.ok(Date.parse(parse(raw).TWITTER_TOKEN_EXPIRES_AT) > Date.now());
  if (process.platform !== 'win32') assert.equal((await fs.stat(file)).mode & 0o777, 0o600);
});

test('CI passes the private file path without exporting the credential', async t => {
  const dir = await fs.mkdtemp(join(tmpdir(), 'twitter-ci-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const env = { GITHUB_ACTIONS: 'true', RUNNER_TEMP: dir, GITHUB_ENV: join(dir, 'runner') };
  const path = join(dir, '.env');
  await storeToken('mock-token', 300, path, env);
  await assert.rejects(storeToken('bad\nKEY=other', 300, path, env));
  await assert.rejects(storeToken('mock-token', -1, path, env));
  await assert.rejects(fs.access(path));
  const exports = await fs.readFile(env.GITHUB_ENV, 'utf8');
  assert.ok(!exports.includes('mock-token'));
  const privateFile = parse(exports).NEW_REFRESH_TOKEN_FILE;
  assert.equal(await fs.readFile(privateFile, 'utf8'), 'mock-token');
});
