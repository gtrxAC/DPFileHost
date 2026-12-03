'use strict';

const config = require('./lib/config');
const { openDatabase } = require('./lib/db');
const { createRateLimiter } = require('./lib/rate-limit');
const { ensureDirectories, startupCleanup, startCleanup } = require('./lib/cleanup');
const { createApp } = require('./filehost');

const logger = console;

ensureDirectories(config);

let db;
try {
  db = openDatabase({ path: config.dbPath });
} catch (error) {
  logger.error('Could not open the database at ' + config.dbPath + ':', error);
  process.exit(1);
}

startupCleanup(db, config, logger);

const rateLimiter = createRateLimiter({
  bytes: config.rateLimitBytes,
  windowMs: config.rateLimitWindowMs,
});

const app = createApp({ db, config, rateLimiter, logger });
const server = app.listen(config.port, () => {
  logger.log('DP File Host is running on port ' + config.port + '. Open http://localhost:' + config.port + '/fh/');
});

const stopCleanup = startCleanup({
  db,
  config,
  rateLimiter,
  logger,
  intervalMs: config.cleanupIntervalMs,
});

let shuttingDown = false;

function shutdown(signal) {
  if (shuttingDown) return;
  shuttingDown = true;
  logger.log('Received ' + signal + ', shutting down...');

  stopCleanup();

  const forceExit = setTimeout(() => {
    logger.error('Shutdown timed out; forcing exit.');
    process.exit(1);
  }, 10000);
  forceExit.unref();

  server.close(() => {
    try {
      db.close();
    } catch (error) {
      logger.error('Could not close the database cleanly:', error);
    }
    clearTimeout(forceExit);
    process.exit(0);
  });
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));

module.exports = { app, server, db };
