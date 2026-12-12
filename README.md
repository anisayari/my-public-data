# Public data repository

The website reads `twitter/bookmarks.json`, `youtube/data.json` and each
directory's `metadata.json`. These files are public. Review the diff before
publishing, especially the text, authors and expanded links of bookmarks.
The scripts update local files only. This checkout has no scheduled workflows.

## Test offline

Use Node.js 24 and run these commands from the repository root.

```sh
npm ci --prefix scripts/twitter
npm test --prefix scripts/twitter
npm test --prefix scripts/youtube
```

The tests use temporary directories, synthetic data and mocked HTTP responses.
The Twitter test image also runs without an environment file or a data mount.

## Twitter bookmarks

Copy `.env.example` to `.env` at the repository root. Set
`TWITTER_CLIENT_ID` and `TWITTER_CLIENT_SECRET`. Register the exact redirect
URI `http://127.0.0.1:3000/callback` for the application.

1. Run `npm run auth --prefix scripts/twitter` to authorize read access in
   your browser. The callback uses PKCE with SHA-256 and stores the refresh
   token locally. Keep the one-time authorization URL private.
2. Run `npm run fetch --prefix scripts/twitter` to fetch up to 50 bookmarks
   (5 in development). The previous file is copied into `twitter/backups/`.
3. If you only need to rotate credentials, run
   `npm run refresh --prefix scripts/twitter`. Do not run both jobs at once.

Never commit the environment file or backups. With GitHub Actions, pass
credentials as repository secrets. A rotated token is written to a private
file under `RUNNER_TEMP`. The path is available in `NEW_REFRESH_TOKEN_FILE`
for later steps in the same job. A trusted step must persist that value to
your secret store before the job ends. Never print the file or upload it as
an artifact.

## YouTube

Set `YOUTUBE_API_KEY` in the root environment file and optionally set
`YOUTUBE_CHANNEL_ID` to override the default channel. Run

```sh
node --env-file=.env scripts/youtube/update.js
```

The updater pages through the uploads playlist, reads details in batches
of 50 and exports only videos marked public. The channel's reported video
count may differ from the exported count. The site uses a duration heuristic
for `isShort` (over zero and under 120 seconds). The flag does not certify
that YouTube classifies a video as a Short.
