'use strict';

const fs = require('node:fs');
const path = require('node:path');

function ensureDirectories(config) {
  fs.mkdirSync(config.uploadDir, { recursive: true });
  fs.mkdirSync(config.tempDir, { recursive: true });
}

function clearTempDirectory(tempDir) {
  let entries;
  try {
    entries = fs.readdirSync(tempDir);
  } catch {
    return;
  }

  for (const entry of entries) {
    try {
      fs.rmSync(path.join(tempDir, entry), { recursive: true, force: true });
    } catch {
      // A leftover temp directory is harmless; the next startup tries again.
    }
  }
}

function startupCleanup(db, config, logger) {
  const log = logger || console;

  ensureDirectories(config);
  clearTempDirectory(config.tempDir);

  let validIds;
  try {
    validIds = new Set(db.listIds());
  } catch (error) {
    log.error('Could not list database IDs during startup cleanup:', error);
    return;
  }

  let entries;
  try {
    entries = fs.readdirSync(config.uploadDir, { withFileTypes: true });
  } catch (error) {
    log.error('Could not read the upload directory during startup cleanup:', error);
    return;
  }

  for (const entry of entries) {
    if (entry.name === '.tmp') continue;
    if (validIds.has(entry.name)) continue;

    try {
      fs.rmSync(path.join(config.uploadDir, entry.name), { recursive: true, force: true });
    } catch (error) {
      log.error('Could not remove orphaned upload "' + entry.name + '":', error);
    }
  }
}

function runExpiredCleanup(db, config, logger) {
  const log = logger || console;

  let expired;
  try {
    expired = db.listExpired(Date.now());
  } catch (error) {
    log.error('Could not list expired files:', error);
    return;
  }

  for (const record of expired) {
    const filePath = path.join(config.uploadDir, record.id);

    try {
      fs.rmSync(filePath, { force: true });
    } catch (error) {
      log.error('Could not remove expired file "' + record.id + '":', error);
      continue;
    }

    try {
      db.deleteFile(record.id);
    } catch (error) {
      log.error('Could not remove expired database row "' + record.id + '":', error);
    }
  }
}

function startCleanup(options) {
  const log = options.logger || console;
  const intervalMs = options.intervalMs || 60 * 1000;

  runExpiredCleanup(options.db, options.config, log);
  if (options.rateLimiter && typeof options.rateLimiter.prune === 'function') {
    options.rateLimiter.prune();
  }

  const timer = setInterval(() => {
    runExpiredCleanup(options.db, options.config, log);
    if (options.rateLimiter && typeof options.rateLimiter.prune === 'function') {
      options.rateLimiter.prune();
    }
  }, intervalMs);

  if (typeof timer.unref === 'function') timer.unref();

  return function stopCleanup() {
    clearInterval(timer);
  };
}

module.exports = {
  ensureDirectories,
  clearTempDirectory,
  startupCleanup,
  runExpiredCleanup,
  startCleanup,
};
