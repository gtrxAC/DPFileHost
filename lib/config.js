'use strict';

require('dotenv').config();

const path = require('node:path');

const rootDir = path.resolve(__dirname, '..');

function envString(name, fallback) {
  const value = process.env[name];
  return value === undefined || value === '' ? fallback : value;
}

function envInt(name, fallback) {
  const raw = process.env[name];
  if (raw === undefined || raw === '') return fallback;
  const value = Number(raw);
  return Number.isFinite(value) && value >= 0 ? Math.floor(value) : fallback;
}

function envBool(name, fallback) {
  const raw = process.env[name];
  if (raw === undefined || raw === '') return fallback;
  return /^(1|true|yes|on)$/i.test(raw);
}

function resolveFromRoot(value) {
  return path.isAbsolute(value) ? value : path.resolve(rootDir, value);
}

function loadConfig(overrides) {
  const config = {
    rootDir,
    port: envInt('PORT', 3000),
    baseUrl: envString('BASE_URL', '').replace(/\/+$/, ''),
    uploadDir: resolveFromRoot(envString('UPLOAD_DIR', 'uploads')),
    dbPath: resolveFromRoot(envString('DB_PATH', 'data/filehost.sqlite')),
    maxFiles: envInt('MAX_FILES', 10),
    maxTotalSize: envInt('MAX_TOTAL_SIZE', 10 * 1024 * 1024),
    rateLimitBytes: envInt('RATE_LIMIT_BYTES', 50 * 1024 * 1024),
    rateLimitWindowMs: envInt('RATE_LIMIT_WINDOW_MS', 60 * 60 * 1000),
    signingKeyPath: resolveFromRoot(envString('SIGNING_KEY_PATH', 'exp.pem')),
    signingCertPath: resolveFromRoot(envString('SIGNING_CERT_PATH', 'static/fh/exp.cer')),
    signingSamsungCertPath: resolveFromRoot(
      envString('SIGNING_SAMSUNG_CERT_PATH', 'static/fh/exp2049.cer')
    ),
    trustProxy: envBool('TRUST_PROXY', false),
    cleanupIntervalMs: envInt('CLEANUP_INTERVAL_MS', 60 * 1000),
    staticDir: path.join(rootDir, 'static'),
    viewsDir: path.join(rootDir, 'views'),
  };

  Object.assign(config, overrides || {});
  if (!overrides || !Object.prototype.hasOwnProperty.call(overrides, 'tempDir')) {
    config.tempDir = path.join(config.uploadDir, '.tmp');
  }
  return config;
}

module.exports = loadConfig();
module.exports.loadConfig = loadConfig;
