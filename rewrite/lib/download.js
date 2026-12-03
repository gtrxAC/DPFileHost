'use strict';

const mime = require('./mime');

function encodeRFC5987(value) {
  return encodeURIComponent(value).replace(
    /['()*]/g,
    (character) => '%' + character.charCodeAt(0).toString(16).toUpperCase()
  );
}

function contentDisposition(filename) {
  const name = String(filename || 'file');
  const fallback = name
    .replace(/[^\x20-\x7e]/g, '_')
    .replace(/["\\<>]/g, '_');
  const encoded = encodeRFC5987(name);
  return `attachment; filename="${fallback}"; filename*=UTF-8''${encoded}`;
}

function downloadHeaders(filename, contentType) {
  return {
    'Content-Type': contentType || mime.getMimeForFilename(filename),
    'Content-Disposition': contentDisposition(filename),
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
  };
}

function sendStoredFile(res, next, options) {
  const headers = downloadHeaders(options.filename, options.contentType);

  res.sendFile(options.filePath, { headers }, (error) => {
    if (!error) return;

    if (res.headersSent) {
      res.destroy(error);
      return;
    }

    if (error.code === 'ENOENT') {
      const notFound = new Error('File not found.');
      notFound.status = 404;
      next(notFound);
      return;
    }

    next(error);
  });
}

function sendDataDownload(res, options) {
  res.set(downloadHeaders(options.filename, options.contentType));
  res.send(options.data);
}

module.exports = {
  contentDisposition,
  downloadHeaders,
  sendStoredFile,
  sendDataDownload,
};
