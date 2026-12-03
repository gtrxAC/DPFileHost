'use strict';

function twoDigit(value) {
  return String(value).padStart(2, '0');
}

function utcDateKey(date) {
  return date.getUTCFullYear() + '-' + twoDigit(date.getUTCMonth() + 1) + '-' + twoDigit(date.getUTCDate());
}

/**
 * A complete UTC label that is useful even when client-side JavaScript is
 * unavailable. The date is only included when it differs from today in UTC.
 */
function utcExpiryLabel(expiresAt, now) {
  const expiry = new Date(Number(expiresAt));
  const current = new Date(now === undefined ? Date.now() : Number(now));

  if (Number.isNaN(expiry.getTime())) return 'unknown';

  const time = twoDigit(expiry.getUTCHours()) + ':' + twoDigit(expiry.getUTCMinutes()) + ' UTC';
  if (utcDateKey(expiry) === utcDateKey(current)) return time;
  return utcDateKey(expiry) + ' ' + time;
}

function fileWord(count) {
  return Number(count) === 1 ? 'File' : 'Files';
}

module.exports = {
  utcExpiryLabel,
  fileWord,
};
