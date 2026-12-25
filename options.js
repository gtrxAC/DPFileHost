'use strict';

const config = require('./lib/config');
const { openDatabase } = require('./lib/db');
const { createRateLimiter } = require('./lib/rate-limit');
const { ensureDirectories, startupCleanup, startCleanup } = require('./lib/cleanup');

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

let stopCleanup = function () {};
let shuttingDown = false;
let started = false;

function addServerHooks(server) {
  server.once('listening', () => {
    started = true;
    logger.log('DP File Host is running on port ' + config.port + '. Open http://localhost:' + config.port + '/fh/');
  });

  server.on('error', (error) => {
    if (shuttingDown) return;

    if (started) {
      logger.error('The HTTP server stopped because of an error:');
    } else {
      logger.error('Could not start the HTTP server on port ' + config.port + '.');
    }

    if (error && error.code === 'EADDRINUSE') {
      logger.error(
        'Port ' + config.port + ' is already in use. Stop the other process or set PORT to a different port.'
      );
    } else {
      logger.error(error);
    }

    stopCleanup();

    try {
      db.close();
    } catch (closeError) {
      logger.error('Could not close the database after the startup failure:', closeError);
    }

    process.exit(1);
  });

  stopCleanup = startCleanup({
    db,
    config,
    rateLimiter,
    logger,
    intervalMs: config.cleanupIntervalMs,
  });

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
}

module.exports = {
  options: { db, config, rateLimiter, logger },
  addServerHooks
};