'use strict';

const fs = require('node:fs');
const path = require('node:path');

const express = require('express');

const defaultConfig = require('./lib/config');
const { HttpError, notFound } = require('./lib/errors');
const { extensionFromFilename, sanitizeFilename } = require('./lib/filename');
const ids = require('./lib/ids');
const mime = require('./lib/mime');
const permissions = require('./lib/permissions');
const { generateJad, jadDownloadName } = require('./lib/jad');
const { sendStoredFile, sendDataDownload } = require('./lib/download');
const { createUploader, prepareTempDir, processUpload, removeTempDir } = require('./lib/uploads');
const { utcExpiryLabel } = require('./lib/views');

const JAD_MIME = 'text/vnd.sun.j2me.app-descriptor';
const SAFE_EXTENSION = /^[a-z0-9]{1,12}$/i;

function getBaseUrl(req, config) {
  if (config.baseUrl) return config.baseUrl;

  const protocol = req.protocol === 'https' ? 'https' : 'http';
  let host = req.get('host') || 'localhost';

  if (
    host.length > 255 ||
    !/^[a-z0-9.\-:[\]]+$/i.test(host) ||
    /[\s<>"']/.test(host)
  ) {
    host = 'localhost';
  }

  return protocol + '://' + host;
}

function safeExtension(originalName) {
  const extension = extensionFromFilename(originalName);
  return SAFE_EXTENSION.test(extension) ? extension.toLowerCase() : '';
}

function buildFileView(record, baseUrl) {
  const extension = safeExtension(record.originalName);
  const suffix = extension ? '.' + extension : '';
  const downloadUrl = baseUrl + '/' + record.id + suffix;
  const isJar = extension === 'jar';
  const isJad = extension === 'jad';

  return {
    record,
    downloadUrl,
    jarUrl: baseUrl + '/' + record.id + '.jar',
    jadUrl: baseUrl + '/' + record.id + '.jad',
    sjadUrl: baseUrl + '/' + record.id + '.sjad',
    pageUrl: baseUrl + '/' + record.id + '/d',
    isJar,
    isJad,
  };
}

function loadActiveFile(db, config, id) {
  const record = db.getFile(id);
  if (!record) return null;

  if (record.expiresAt <= Date.now()) {
    try {
      db.deleteFile(record.id);
    } catch {
      // The row will be retried by the cleanup timer if deletion fails.
    }
    fs.rm(path.join(config.uploadDir, record.id), { force: true }, () => {});
    return null;
  }

  const filePath = path.join(config.uploadDir, record.id);
  if (!fs.existsSync(filePath)) {
    try {
      db.deleteFile(record.id);
    } catch {
      // Ignore; the file is gone either way.
    }
    return null;
  }

  return { record, filePath };
}

function statusTitle(status) {
  switch (status) {
    case 400:
      return 'Bad request';
    case 404:
      return 'File not found';
    case 413:
      return 'Upload too large';
    case 422:
      return 'Invalid JAR file';
    case 429:
      return 'Upload limit reached';
    case 503:
      return 'Service unavailable';
    default:
      return 'Something went wrong';
  }
}

function defaultSuggestions(status) {
  switch (status) {
    case 400:
      return [
        'Check that at least one file is selected and that the form fields are valid.',
        'Choose an expiry time of 15 minutes, 30 minutes, or 1 hour.',
      ];
    case 404:
      return [
        'Check that the file ID in the link is correct.',
        'The file may have expired. Upload it again to get a new link.',
      ];
    case 413:
      return [
        'Upload fewer files or a smaller file.',
        'The total limit is 10 MB across up to 10 files.',
      ];
    case 422:
      return [
        'Check that the uploaded file is really a JAR and has a valid manifest.',
        'Try downloading the JAR directly, or upload a different build of the app.',
      ];
    case 429:
      return [
        'Wait for the current upload window to pass, then try again.',
        'Upload a smaller file to stay within the 50 MB per hour limit.',
      ];
    case 503:
      return [
        'Try again later, or use the regular JAD or JAR download instead.',
      ];
    default:
      return [
        'Try again in a moment.',
        'If the problem continues, contact the person who runs this service.',
      ];
  }
}

function mapMulterError(error) {
  if (!error || !error.code) return error;

  if (error.code === 'TOTAL_TOO_LARGE' || error.code === 'LIMIT_FILE_SIZE') {
    return new HttpError(413, 'The uploaded files are larger than the 10 MB total limit.');
  }

  if (
    error.code === 'LIMIT_FILE_COUNT' ||
    error.code === 'LIMIT_UNEXPECTED_FILE'
  ) {
    return new HttpError(400, 'Too many files were uploaded. The limit is 10 files at once.');
  }

  if (
    error.code === 'LIMIT_FIELD_COUNT' ||
    error.code === 'LIMIT_FIELD_SIZE' ||
    error.code === 'LIMIT_FIELD_KEY'
  ) {
    return new HttpError(400, 'The upload form contained too many or overly large fields.');
  }

  if (error.code === 'LIMIT_PART_COUNT') {
    return new HttpError(400, 'The upload contained too many parts.');
  }

  return error;
}

function createRouter(options) {
  const db = options.db;
  const config = options.config || defaultConfig;
  const rateLimiter = options.rateLimiter;
  const logger = options.logger || console;

  const router = express.Router();
  const upload = createUploader(config);

  router.use((req, res, next) => {
    res.locals.baseUrl = getBaseUrl(req, config);
    next();
  });

  function reserveRateLimit(req, res, next) {
    const ip = req.ip || req.socket.remoteAddress || 'unknown';
    const contentLength = Number(req.get('content-length')) || 0;
    const toReserve = contentLength > 0 ? Math.min(contentLength, config.maxTotalSize) : 0;
    const result = rateLimiter.reserve(ip, toReserve);

    if (!result.ok) {
      res.set('Retry-After', String(result.retryAfter));
      next(
        new HttpError(
          429,
          'You have reached the upload limit of 50 MB per hour. Please wait a while or upload a smaller file.',
          { retryAfter: result.retryAfter }
        )
      );
      return;
    }

    req.rateIp = ip;
    req.rateReserved = toReserve;

    let settled = false;
    req.settleRateLimit = function (actualBytes) {
      if (settled) return;
      settled = true;

      if (actualBytes === null || actualBytes === undefined) {
        rateLimiter.release(ip, req.rateReserved);
      } else {
        rateLimiter.commit(ip, actualBytes);
      }
    };

    res.on('close', () => {
      if (typeof req.settleRateLimit === 'function') req.settleRateLimit(null);
    });

    next();
  }

  router.get('/', (req, res) => {
    res.redirect('/fh/');
  });

  router.get(['/fh', '/fh/'], (req, res) => {
    res.set('Cache-Control', 'no-store');
    res.render('upload', {
      commonPermissions: permissions.getCommon(),
      advancedPermissions: permissions.getAdvanced(),
    });
  });

  router.post(
    '/fh',
    reserveRateLimit,
    prepareTempDir(config),
    (req, res, next) => {
      upload.array('file', config.maxFiles)(req, res, (error) => {
        if (error) {
          next(error);
          return;
        }
        next();
      });
    },
    (req, res, next) => {
      try {
        const files = Array.isArray(req.files) ? req.files : [];
        const totalSize = files.reduce((sum, file) => sum + Number(file.size || 0), 0);

        if (!rateLimiter.adjust(req.rateIp, req.rateReserved, totalSize)) {
          const retryAfter = rateLimiter.retryAfter(req.rateIp);
          res.set('Retry-After', String(retryAfter));
          req.settleRateLimit(null);
          throw new HttpError(
            429,
            'You have reached the upload limit of 50 MB per hour. Please wait a while or upload a smaller file.'
          );
        }

        req.rateReserved = totalSize;
        const result = processUpload(req, db, config);
        req.settleRateLimit(totalSize);
        removeTempDir(req);

        const filesView = result.records.map((record) => buildFileView(record, res.locals.baseUrl));
        const hasJars = filesView.some((file) => file.isJar);

        res.set('Cache-Control', 'no-store');
        res.render('result', {
          files: filesView,
          hasJars,
          expiresAt: result.expiresAt,
          expiryLabel: utcExpiryLabel(result.expiresAt),
        });
      } catch (error) {
        next(error);
      }
    }
  );

  router.get(/^\/([adgjmptw]{6})$/i, (req, res, next) => {
    const id = ids.normalizeId(req.params[0]);
    const found = loadActiveFile(db, config, id);
    if (!found) {
      next(notFound());
      return;
    }

    const filename = sanitizeFilename(found.record.originalName, found.record.id);
    sendStoredFile(res, next, {
      filePath: found.filePath,
      filename,
      contentType: mime.getMimeForFilename(filename),
    });
  });

  router.get(/^\/([adgjmptw]{6})\/(d)$/i, (req, res, next) => {
    const id = ids.normalizeId(req.params[0]);
    const found = loadActiveFile(db, config, id);
    if (!found) {
      next(notFound());
      return;
    }

    const view = buildFileView(found.record, res.locals.baseUrl);
    res.set('Cache-Control', 'no-store');
    res.render('download', {
      record: found.record,
      downloadUrl: view.downloadUrl,
      jarUrl: view.jarUrl,
      jadUrl: view.jadUrl,
      sjadUrl: view.sjadUrl,
      isJar: view.isJar,
      isJad: view.isJad,
      expiresAt: found.record.expiresAt,
      expiryLabel: utcExpiryLabel(found.record.expiresAt),
    });
  });

  router.get(/^\/([adgjmptw]{6})\.([a-z0-9]{1,12})$/i, (req, res, next) => {
    const id = ids.normalizeId(req.params[0]);
    const requestedExtension = String(req.params[1] || '').toLowerCase();
    const found = loadActiveFile(db, config, id);
    if (!found) {
      next(notFound());
      return;
    }

    if (requestedExtension === 'jad' || requestedExtension === 'sjad') {
      const sign = requestedExtension === 'sjad';
      const originalExtension = extensionFromFilename(found.record.originalName);

      if (originalExtension === 'jad') {
        if (sign) {
          next(new HttpError(400, 'A signed JAD cannot be generated from an uploaded JAD. Upload the JAR file instead.'));
          return;
        }

        sendStoredFile(res, next, {
          filePath: found.filePath,
          filename: found.record.id + '.jad',
          contentType: JAD_MIME,
        });
        return;
      }

      if (originalExtension !== 'jar') {
        next(
          new HttpError(
            400,
            sign
              ? 'A signed JAD can only be generated for a JAR file.'
              : 'A JAD can only be generated for a JAR file.'
          )
        );
        return;
      }

      try {
        const jad = generateJad(found.record, {
          config,
          baseUrl: res.locals.baseUrl,
          sign,
          filePath: found.filePath,
        });
        sendDataDownload(res, {
          data: jad,
          filename: jadDownloadName(found.record),
          contentType: JAD_MIME,
        });
      } catch (error) {
        next(error);
      }
      return;
    }

    sendStoredFile(res, next, {
      filePath: found.filePath,
      filename: found.record.id + '.' + requestedExtension,
      contentType: mime.getMimeForExtension(requestedExtension),
    });
  });

  router.get('/fh/cert', (req, res, next) => {
    res.sendFile(path.join(config.staticDir, 'fh', 'cert', 'index.html'), (error) => {
      if (error) next(error);
    });
  });

  router.get('/fh/cert/', (req, res, next) => {
    res.sendFile(path.join(config.staticDir, 'fh', 'cert', 'index.html'), (error) => {
      if (error) next(error);
    });
  });

  router.get('/fh/install', (req, res, next) => {
    res.sendFile(path.join(config.staticDir, 'fh', 'install.html'), (error) => {
      if (error) next(error);
    });
  });

  router.get('/fh/exp.cer', (req, res, next) => {
    res.sendFile(path.join(config.staticDir, 'fh', 'exp.cer'), (error) => {
      if (error) next(error);
    });
  });

  router.use((req, res, next) => {
    next(notFound('The requested page was not found.'));
  });

  router.use((error, req, res, next) => {
    if (res.headersSent) {
      next(error);
      return;
    }

    let mapped = mapMulterError(error);

    if (mapped && mapped.code === 'ENOENT') {
      mapped = notFound();
    }

    let status = Number(mapped && (mapped.status || mapped.statusCode)) || 0;
    if (!status) status = 500;

    if (mapped && mapped.retryAfter && !res.get('Retry-After')) {
      res.set('Retry-After', String(mapped.retryAfter));
    }

    if (typeof req.settleRateLimit === 'function') req.settleRateLimit(null);
    removeTempDir(req);

    let message;
    if (status >= 500) {
      logger.error('Unexpected request error:', mapped);
      message =
        'An unexpected problem occurred while handling your request. The server could not complete it.';
    } else {
      message = mapped && mapped.message ? mapped.message : 'The request could not be completed.';
    }

    res.status(status);
    res.set('Cache-Control', 'no-store');
    res.render('error', {
      title: statusTitle(status),
      status,
      message,
      suggestions: (mapped && mapped.suggestions) || defaultSuggestions(status),
    });
  });

  return router;
}

function createApp(options) {
  const config = (options && options.config) || defaultConfig;
  const app = express();

  app.disable('x-powered-by');
  app.set('view engine', 'ejs');
  app.set('views', config.viewsDir);

  if (config.trustProxy) app.set('trust proxy', config.trustProxy);

  app.use((req, res, next) => {
    res.set('X-Content-Type-Options', 'nosniff');
    res.set('X-Frame-Options', 'DENY');
    res.set('Referrer-Policy', 'no-referrer');
    next();
  });

  app.use(
    express.static(config.staticDir, {
      index: false,
      redirect: false,
      dotfiles: 'ignore',
    })
  );

  app.use(createRouter(Object.assign({}, options, { config })));

  return app;
}

module.exports = {
  createApp,
  createRouter,
  getBaseUrl,
};
