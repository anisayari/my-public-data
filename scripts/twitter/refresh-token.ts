import dotenv from 'dotenv';
import { envPath, isMain, storeToken } from './token-store.js';

export async function getAccessToken() {
  const { TWITTER_CLIENT_ID: id, TWITTER_CLIENT_SECRET: secret, TWITTER_REFRESH_TOKEN: current } = process.env;
  if (!id || !secret || !current) throw new Error('Missing Twitter credentials');
  const response = await fetch('https://api.twitter.com/2/oauth2/token', {
    method: 'POST',
    headers: { Authorization: `Basic ${Buffer.from(`${id}:${secret}`).toString('base64')}` },
    body: new URLSearchParams({ grant_type: 'refresh_token', refresh_token: current, client_id: id }),
    redirect: 'error',
    signal: AbortSignal.timeout(15000),
  });
  if (!response.ok) throw new Error('Twitter refresh failed');
  const data = await response.json() as { access_token: string; refresh_token?: string; expires_in: number };
  if (!data?.access_token) throw new Error('Missing access token');
  if (data.refresh_token) {
    await storeToken(data.refresh_token, data.expires_in);
    process.env.TWITTER_REFRESH_TOKEN = data.refresh_token;
  }
  return data.access_token as string;
}

export async function refreshToken() {
  await getAccessToken();
  return process.env.TWITTER_REFRESH_TOKEN;
}

if (isMain(import.meta.url)) {
  dotenv.config({ path: envPath });
  refreshToken().then(() => console.log('Token refreshed.')).catch(() => {
    console.error('Token refresh failed. Check Twitter credentials and write access.');
    process.exitCode = 1;
  });
}
