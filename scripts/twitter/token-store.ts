import { createHash, randomBytes } from 'node:crypto';
import { promises as fs } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const source = new URL(import.meta.url);
export const root = fileURLToPath(new URL(source.pathname.includes('/twitter/dist/') ? '../../../' : '../../', source));
export const envPath = join(root, '.env');

export function isMain(moduleUrl: string) {
  return !!process.argv[1] && fileURLToPath(moduleUrl) === resolve(process.argv[1]);
}

export function pkceChallenge(verifier: string) {
  return createHash('sha256').update(verifier).digest('base64url');
}

export async function writeAtomic(file: string, content: string) {
  const temp = join(dirname(file), `.tmp-${randomBytes(16).toString('hex')}`);
  try {
    await fs.writeFile(temp, content, { mode: 0o600, flag: 'wx' });
    await fs.rename(temp, file);
  } finally {
    await fs.rm(temp, { force: true });
  }
}

export function validateToken(token: unknown): asserts token is string {
  if (typeof token !== 'string' || !token || /[\s\x00-\x1f#"'\\`]/u.test(token)) {
    throw new Error('Invalid refresh token');
  }
}

export async function storeToken(
  token: string,
  expiresIn: number,
  file = envPath,
  env: NodeJS.ProcessEnv = process.env,
) {
  validateToken(token);
  if (!Number.isSafeInteger(expiresIn) || expiresIn <= 0) throw new Error('Invalid token lifetime');
  const expires = new Date(Date.now() + expiresIn * 1000).toISOString();
  if (env.GITHUB_ACTIONS === 'true') {
    // Later steps may log their environment. Expose a file path only.
    if (!env.GITHUB_ENV || !env.RUNNER_TEMP) throw new Error('Missing runner configuration');
    const file = join(env.RUNNER_TEMP, `twitter-${randomBytes(16).toString('hex')}`);
    await fs.writeFile(file, token, { mode: 0o600, flag: 'wx' });
    await fs.appendFile(env.GITHUB_ENV, `NEW_REFRESH_TOKEN_FILE=${file}\n`, { mode: 0o600 });
    return;
  }
  const original = await fs.readFile(file, 'utf8').catch((err: NodeJS.ErrnoException) => {
    if (err.code === 'ENOENT') return '';
    throw err;
  });
  const separator = original.includes('\r\n') ? '\r\n' : '\n';
  const lines = original.split(/\r?\n/).filter(line =>
    !/^\s*(?:export\s+)?TWITTER_(?:REFRESH_TOKEN|TOKEN_EXPIRES_AT)\s*=/.test(line),
  );
  if (lines.at(-1) === '') lines.pop();
  lines.push(`TWITTER_REFRESH_TOKEN=${token}`, `TWITTER_TOKEN_EXPIRES_AT=${expires}`, '');
  await writeAtomic(file, lines.join(separator));
}
