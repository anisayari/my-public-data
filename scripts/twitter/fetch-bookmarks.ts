import { TwitterApi, type TweetV2, type UserV2 } from 'twitter-api-v2';
import { promises as fs } from 'node:fs';
import { join } from 'node:path';
import dotenv from 'dotenv';
import { getAccessToken } from './refresh-token.js';
import { envPath, isMain, root, writeAtomic } from './token-store.js';

export function formatBookmarks(tweets: TweetV2[], users: UserV2[]) {
  const authors = new Map(users.map(user => [user.id, user]));
  return tweets.map(tweet => {
    const author = tweet.author_id && authors.get(tweet.author_id);
    const urls = tweet.entities?.urls?.map(url => url.expanded_url).filter(Boolean);
    return {
      id: tweet.id,
      text: tweet.text,
      created_at: tweet.created_at,
      author_id: tweet.author_id,
      author_username: author ? author.username : undefined,
      author_name: author ? author.name : undefined,
      urls: urls?.length ? urls : undefined,
    };
  });
}

export async function saveBookmarks(bookmarks: ReturnType<typeof formatBookmarks>, directory: string) {
  await fs.mkdir(directory, { recursive: true });
  const path = join(directory, 'bookmarks.json');
  const previous = await fs.readFile(path, 'utf8').catch((err: NodeJS.ErrnoException) => {
    if (err.code === 'ENOENT') return null;
    throw err;
  });
  if (previous !== null) {
    const backups = join(directory, 'backups');
    await fs.mkdir(backups, { recursive: true });
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    await writeAtomic(join(backups, `bookmarks-${stamp}.json`), previous);
  }
  const last_updated = new Date().toISOString();
  await writeAtomic(path, JSON.stringify({ bookmarks, last_updated }, null, 2));
  await writeAtomic(join(directory, 'metadata.json'), JSON.stringify({
    last_updated, bookmark_count: bookmarks.length,
  }, null, 2));
}

export async function fetchBookmarks() {
  dotenv.config({ path: envPath });
  const client = new TwitterApi(await getAccessToken());
  const page = await client.v2.bookmarks({
    max_results: process.env.NODE_ENV === 'development' ? 5 : 50,
    expansions: ['author_id'],
    'tweet.fields': ['created_at', 'entities'],
    'user.fields': ['username', 'name'],
  });
  const bookmarks = formatBookmarks(page.tweets, page.includes.users ?? []);
  await saveBookmarks(bookmarks, join(root, 'twitter'));
  console.log(`Saved ${bookmarks.length} bookmarks.`);
}

if (isMain(import.meta.url)) {
  fetchBookmarks().catch(() => {
    // SDK errors may include response payloads and Authorization headers.
    console.error('Unable to fetch bookmarks. Check credentials, API access and local storage.');
    process.exitCode = 1;
  });
}
