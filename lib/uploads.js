'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { Transform, pipeline } = require('node:stream');

const multer = require('multer');

const { HttpError } = require('./errors');
const { insertWithRetry } = require('./ids');
const { sanitizeFilename } = require('./filename');
const permissions = require('./permissions');
const { parseSigningMode } = require('./signing');

const DURATIONS = {
  '15m': 15 * 60 * 1000,
  '30m': 30 * 60 * 1000,
  '1h': 60 * 60 * 1000,
};

const DEFAULT_DURATION = '1h';

function parseDuration(value) {
  if (value === undefined || value === null || value === '') {
    return { key: DEFAULT_DURATION, ms: DURATIONS[DEFAULT_DURATION] };
  }

  const key = String(value);
  if (!Object.prototype.hasOwnProperty.call(DURATIONS, key)) {
    throw new HttpError(400, 'Invalid expiry time. Choose 15 minutes, 30 minutes, or 1 hour.');
  }

  return { key, ms: DURATIONS[key] };
}

function removeTempDir(req) {
  if (req.uploadTempDir && !req.uploadTempDirRemoved) {
    req.uploadTempDirRemoved = true;
    fs.rm(req.uploadTempDir, { recursive: true, force: true }, () => {});
  }
}

function prepareTempDir(config) {
  return function (req, res, next) {
    const requestId = crypto.randomBytes(8).toString('hex');
    const directory = path.join(config.tempDir, requestId);

    try {
      fs.mkdirSync(directory, { recursive: true });
    } catch (error) {
      next(error);
      return;
    }

    req.uploadBytes = 0;
    req.uploadInFlightBytes = 0;
    req.uploadTempDir = directory;
    req.uploadTempDirRemoved = false;

    res.on('close', () => removeTempDir(req));
    next();
  };
}

function createStorage(config) {
  return {
    _handleFile(req, file, callback) {
      const directory = req.uploadTempDir;
      const name = crypto.randomBytes(8).toString('hex');
      const destination = path.join(directory, name);
      const output = fs.createWriteStream(destination);

      let bytes = 0;
      let bytesInFlight = 0;
      let finished = false;

      function settleInFlight() {
        req.uploadInFlightBytes = Math.max(0, (req.uploadInFlightBytes || 0) - bytesInFlight);
        bytesInFlight = 0;
      }

      function finish(error, info) {
        if (finished) return;
        finished = true;

        if (error) {
          settleInFlight();
          fs.rm(destination, { force: true }, () => {});
          callback(error);
          return;
        }

        req.uploadBytes = (req.uploadBytes || 0) + bytes;
        req.uploadInFlightBytes = Math.max(0, (req.uploadInFlightBytes || 0) - bytes);
        bytesInFlight = 0;

        callback(null, {
          destination,
          filename: name,
          path: destination,
          size: bytes,
        });
      }

      const counter = new Transform({
        transform(chunk, encoding, nextChunk) {
          bytes += chunk.length;
          bytesInFlight += chunk.length;
          req.uploadInFlightBytes = (req.uploadInFlightBytes || 0) + chunk.length;

          if ((req.uploadBytes || 0) + (req.uploadInFlightBytes || 0) > config.maxTotalSize) {
            const error = new HttpError(
              413,
              'The uploaded files are larger than the 10 MB total limit. Please upload a smaller file or fewer files.'
            );
            error.code = 'TOTAL_TOO_LARGE';
            nextChunk(error);
            return;
          }

          nextChunk(null, chunk);
        },
      });

      pipeline(file.stream, counter, output, (error) => {
        finish(error || null);
      });
    },

    _removeFile(req, file, callback) {
      fs.rm(file.path, { force: true }, callback);
    },
  };
}

function createUploader(config) {
  return multer({
    storage: createStorage(config),
    limits: {
      fileSize: config.maxTotalSize,
      files: config.maxFiles,
      fields: 64,
      fieldNameSize: 100,
      fieldSize: 4096,
      parts: config.maxFiles + 64,
    },
  });
}

function processUpload(req, db, config) {
  const files = Array.isArray(req.files) ? req.files : [];

  if (files.length === 0) {
    throw new HttpError(400, 'No file was selected. Please choose at least one file to upload.');
  }

  if (files.length > config.maxFiles) {
    throw new HttpError(400, `Too many files. You can upload up to ${config.maxFiles} files at once.`);
  }

  const totalSize = files.reduce((sum, file) => sum + Number(file.size || 0), 0);

  if (totalSize < 1) {
    throw new HttpError(400, 'The selected file is empty. Please choose a file with content.');
  }

  if (totalSize > config.maxTotalSize) {
    throw new HttpError(413, 'The uploaded files are larger than the 10 MB total limit.');
  }

  const duration = parseDuration(req.body && req.body.duration);
  const signingMode = parseSigningMode(req.body && req.body.signingMode);
  const selectedPermissions = permissions.selectedFromBody(req.body);
  const createdAt = Date.now();
  const expiresAt = createdAt + duration.ms;

  const records = [];
  const movedPaths = [];

  function cleanupCreated() {
    for (const record of records) {
      try {
        db.deleteFile(record.id);
      } catch {
        // Keep cleaning the other records.
      }
    }
    for (const filePath of movedPaths) {
      try {
        fs.rmSync(filePath, { force: true });
      } catch {
        // Keep cleaning the other files.
      }
    }
  }

  try {
    for (const file of files) {
      const originalName = sanitizeFilename(file.originalname);

      const inserted = insertWithRetry((id) => {
        const record = {
          id,
          originalName,
          size: Number(file.size || 0),
          permissions: selectedPermissions,
          signingMode,
          expiresAt,
          createdAt,
        };
        db.insertFile(record);
        return record;
      });

      const record = inserted.value;
      const finalPath = path.join(config.uploadDir, record.id);

      try {
        fs.renameSync(file.path, finalPath);
      } catch (error) {
        try {
          db.deleteFile(record.id);
        } catch {
          // Ignore; the request fails either way.
        }
        throw error;
      }

      records.push(record);
      movedPaths.push(finalPath);
    }
  } catch (error) {
    cleanupCreated();
    throw error;
  }

  return {
    records,
    duration,
    expiresAt,
  };
}

module.exports = {
  DURATIONS,
  DEFAULT_DURATION,
  parseDuration,
  prepareTempDir,
  createUploader,
  processUpload,
  removeTempDir,
};
