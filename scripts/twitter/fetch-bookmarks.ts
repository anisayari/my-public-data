import { TwitterApi, type TweetV2, type UserV2 } from 'twitter-api-v2';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import dotenv from 'dotenv';
import { getAccessToken } from './refresh-token.js';
import { envPath, isMain, root } from './token-store.js';

// Resolve from the project root both in source and under dist/.
const saveSnapshot: (
  directory: string, filename: 'bookmarks.json', data: object, metadata: object
) => Promise<void> = createRequire(import.meta.url)(join(root, 'scripts', 'save-snapshot.cjs'));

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
  const last_updated = new Date().toISOString();
  await saveSnapshot(directory, 'bookmarks.json', { bookmarks, last_updated }, {
    last_updated, bookmark_count: bookmarks.length,
  });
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
