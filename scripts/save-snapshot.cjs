const fs = require('node:fs/promises');
const { randomUUID } = require('node:crypto');
const { join } = require('node:path');

async function existingFile(path) {
  try {
    const stat = await fs.lstat(path);
    if (!stat.isFile()) throw new Error('Expected a regular snapshot file');
    return true;
  } catch (error) {
    if (error.code === 'ENOENT') return false;
    throw error;
  }
}

// A fixed, private staging directory also prevents two scripts from
// interleaving their renames. Never remove another writer's directory.
async function saveSnapshot(directory, filename, data, metadata) {
  const bookmarks = filename === 'bookmarks.json';
  if (!bookmarks && filename !== 'data.json') throw new Error('Unknown snapshot type');
  const current = join(directory, filename);
  const info = join(directory, 'metadata.json');
  const staging = join(directory, '.tmp-snapshot');
  const next = join(staging, filename);
  const nextInfo = join(staging, 'metadata.json');
  const previous = join(staging, 'previous-' + filename);
  const contents = JSON.stringify(data, null, 2);
  const details = JSON.stringify(metadata, null, 2);
  const options = { flag: 'wx', mode: bookmarks ? 0o600 : 0o666 };

  await fs.mkdir(directory, { recursive: true });
  await fs.mkdir(staging, { mode: 0o700 });
  let keepRecovery = false;
  try {
    const hadPrevious = await existingFile(current);
    await existingFile(info);
    await fs.writeFile(next, contents, options);
    await fs.writeFile(nextInfo, details, options);

    if (hadPrevious) {
      await fs.copyFile(current, previous);
      if (bookmarks) {
        const backups = join(directory, 'backups');
        await fs.mkdir(backups, { recursive: true, mode: 0o700 });
        if (!(await fs.lstat(backups)).isDirectory()) throw new Error('Invalid backup directory');
        const stamp = new Date().toISOString().replace(/[:.]/g, '-');
        const backup = join(staging, 'backup');
        await fs.copyFile(previous, backup);
        await fs.chmod(backup, 0o600);
        await fs.rename(backup, join(backups, `bookmarks-${stamp}-${randomUUID()}.json`));
      }
    }

    await fs.rename(next, current);
    try {
      await fs.rename(nextInfo, info);
    } catch (error) {
      try {
        // An independent manual edit must survive a failed update.
        if (!await existingFile(current) || await fs.readFile(current, 'utf8') !== contents) {
          throw new Error('Data changed during publication');
        }
        if (hadPrevious) await fs.rename(previous, current);
        else await fs.unlink(current);
      } catch (rollbackError) {
        keepRecovery = true;
        throw new AggregateError([error, rollbackError], 'Review .tmp-snapshot before retrying');
      }
      throw error;
    }
  } finally {
    if (!keepRecovery) await fs.rm(staging, { recursive: true, force: true });
  }
}

module.exports = saveSnapshot;
