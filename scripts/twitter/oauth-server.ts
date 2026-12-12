import express from 'express';
import dotenv from 'dotenv';
import { randomBytes } from 'node:crypto';
import { envPath, pkceChallenge, storeToken } from './token-store.js';

dotenv.config({ path: envPath });
const id = process.env.TWITTER_CLIENT_ID;
const secret = process.env.TWITTER_CLIENT_SECRET;
if (!id || !secret) throw new Error('Configure TWITTER_CLIENT_ID and TWITTER_CLIENT_SECRET first');

const redirect = 'http://127.0.0.1:3000/callback';
const verifier = randomBytes(32).toString('base64url');
const state = randomBytes(32).toString('base64url');
const url = new URL('https://twitter.com/i/oauth2/authorize');
url.search = new URLSearchParams({
  response_type: 'code',
  client_id: id,
  redirect_uri: redirect,
  scope: 'tweet.read users.read bookmark.read offline.access',
  state,
  code_challenge: pkceChallenge(verifier),
  code_challenge_method: 'S256',
}).toString();

const app = express();
let used = false;
app.get('/callback', async (req, res) => {
  res.set({ 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' });
  const code = req.query.code;
  if (used || req.query.state !== state || typeof code !== 'string' || !code) {
    res.status(400).send('Invalid or expired callback.');
    return;
  }
  used = true;
  try {
    const response = await fetch('https://api.twitter.com/2/oauth2/token', {
      method: 'POST',
      headers: { Authorization: `Basic ${Buffer.from(`${id}:${secret}`).toString('base64')}` },
      body: new URLSearchParams({
        grant_type: 'authorization_code', code, redirect_uri: redirect, code_verifier: verifier,
      }),
      redirect: 'error',
      signal: AbortSignal.timeout(15000),
    });
    if (!response.ok) throw new Error('OAuth exchange failed');
    const data = await response.json() as { refresh_token: string; expires_in: number };
    await storeToken(data.refresh_token, data.expires_in);
    res.send('Authentication complete. You can close this window.');
  } catch {
    res.status(502).send('Authentication failed. Retry from the terminal.');
    process.exitCode = 1;
  } finally {
    server.close();
  }
});

const server = app.listen(3000, '127.0.0.1', () => {
  console.log('Open the following one-time authorization URL in your browser:');
  console.log(url.toString());
});
server.on('error', () => {
  console.error('Cannot start OAuth listener on 127.0.0.1:3000.');
  process.exitCode = 1;
});
process.on('SIGINT', () => server.close());
