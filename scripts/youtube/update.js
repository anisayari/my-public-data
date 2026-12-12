const fs = require('node:fs/promises');
const path = require('node:path');
const { randomUUID } = require('node:crypto');

const DEFAULT_CHANNEL = 'UCnEHCrot2HkySxMTmDPhZyg';
const DEFAULT_OUTPUT = path.resolve(__dirname, '../../youtube');

function seconds(value) {
  const match = /^P(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/.exec(value);
  if (!match) return 0;
  return match.slice(1).reduce((sum, unit, i) => sum + Number(unit || 0) * [86400, 3600, 60, 1][i], 0);
}

function videoDetails(item) {
  const { id, snippet, statistics = {} } = item;
  const duration = item.contentDetails?.duration || 'PT0S';
  const durationInSeconds = seconds(duration);
  return {
    id,
    title: snippet.title,
    description: snippet.description,
    publishedAt: snippet.publishedAt,
    thumbnails: snippet.thumbnails,
    statistics,
    duration,
    durationInSeconds,
    // Preserve this site's duration heuristic, excluding live streams with zero duration.
    isShort: durationInSeconds > 0 && durationInSeconds < 120,
    url: `https://www.youtube.com/watch?v=${id}`,
    engagement: {
      views: Number(statistics.viewCount) || 0,
      likes: Number(statistics.likeCount) || 0,
      comments: Number(statistics.commentCount) || 0,
    },
  };
}

async function fetchSnapshot(apiKey, channelId = DEFAULT_CHANNEL, request = fetch) {
  if (!apiKey) throw new Error('YouTube API key is required');
  async function get(resource, params) {
    const url = new URL('https://www.googleapis.com/youtube/v3/' + resource);
    url.search = new URLSearchParams({ key: apiKey, ...params });
    const response = await request(url, { signal: AbortSignal.timeout(15000), redirect: 'error' });
    if (!response.ok) throw new Error(`YouTube returned HTTP ${response.status}`);
    const data = await response.json();
    if (!Array.isArray(data.items)) throw new Error('Incomplete YouTube response');
    return data;
  }

  const { items: [channel] } = await get('channels', {
    part: 'snippet,statistics,contentDetails,brandingSettings', id: channelId,
  });
  const playlistId = channel?.contentDetails?.relatedPlaylists?.uploads;
  if (!playlistId) throw new Error('Missing uploads playlist');

  // A channel search can stop at 500 videos. The uploads playlist continues
  // through the complete public archive and is much cheaper in API quota.
  const seenPages = new Set();
  const ids = new Set();
  let pageToken;
  do {
    if (seenPages.has(pageToken)) throw new Error('Repeated playlist page');
    seenPages.add(pageToken);
    const page = await get('playlistItems', {
      playlistId, part: 'contentDetails', maxResults: '50', ...(pageToken && { pageToken }),
    });
    for (const item of page.items) {
      if (item.contentDetails?.videoId) ids.add(item.contentDetails.videoId);
    }
    pageToken = page.nextPageToken;
  } while (pageToken);

  const allIds = [...ids];
  const videos = [];
  for (let i = 0; i < allIds.length; i += 50) {
    const batch = await get('videos', {
      id: allIds.slice(i, i + 50).join(','), part: 'contentDetails,statistics,snippet,status',
    });
    for (const item of batch.items) {
      if (item.status?.privacyStatus === 'public' && item.snippet) videos.push(videoDetails(item));
    }
  }
  if (!videos.length && Number(channel.statistics?.videoCount) > 0) {
    throw new Error('Refusing to overwrite a populated channel with an empty result');
  }
  videos.sort((a, b) => Date.parse(b.publishedAt) - Date.parse(a.publishedAt));
  const lastUpdated = new Date().toISOString();
  const total = field => videos.reduce((sum, video) => sum + video.engagement[field], 0);
  const totalViews = total('views');
  return {
    data: { lastUpdated, totalVideos: videos.length, videos },
    metadata: {
      channelId,
      channelName: channel.snippet.title,
      channelDescription: channel.snippet.description,
      customUrl: channel.snippet.customUrl,
      thumbnails: channel.snippet.thumbnails,
      banner: channel.brandingSettings?.image?.bannerExternalUrl,
      profilePicture: channel.snippet.thumbnails?.default?.url,
      lastFetched: lastUpdated,
      totalVideos: channel.statistics.videoCount,
      subscriberCount: channel.statistics.subscriberCount,
      viewCount: channel.statistics.viewCount,
      statistics: {
        totalViews,
        totalLikes: total('likes'),
        totalComments: total('comments'),
        averageViews: videos.length ? Math.round(totalViews / videos.length) : 0,
        shortVideosCount: videos.filter(video => video.isShort).length,
      },
    },
  };
}

async function writeSnapshot(snapshot, directory = DEFAULT_OUTPUT) {
  await fs.mkdir(directory, { recursive: true });
  for (const name of ['data', 'metadata']) {
    const temp = path.join(directory, '.tmp-' + randomUUID());
    try {
      await fs.writeFile(temp, JSON.stringify(snapshot[name], null, 2), { flag: 'wx' });
      await fs.rename(temp, path.join(directory, name + '.json'));
    } finally {
      await fs.rm(temp, { force: true });
    }
  }
}

if (require.main === module) {
  fetchSnapshot(process.env.YOUTUBE_API_KEY, process.env.YOUTUBE_CHANNEL_ID)
    .then(snapshot => writeSnapshot(snapshot))
    .then(() => console.log('YouTube snapshot updated.'))
    .catch(() => {
      console.error('Unable to update YouTube. Check channel, credentials, quota and storage.');
      process.exitCode = 1;
    });
}

module.exports = { fetchSnapshot, writeSnapshot, videoDetails };
