'use strict';

class HttpError extends Error {
  constructor(status, message, options) {
    super(message);
    this.name = 'HttpError';
    this.status = status;
    this.expose = true;
    if (options && options.title) this.title = options.title;
    if (options && options.suggestions) this.suggestions = options.suggestions;
    if (options && options.retryAfter) this.retryAfter = options.retryAfter;
  }
}

function notFound(message) {
  return new HttpError(404, message || 'File not found. The file ID is invalid or the file has expired.');
}

module.exports = {
  HttpError,
  notFound,
};
