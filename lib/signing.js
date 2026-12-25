'use strict';

const { HttpError } = require('./errors');

const SIGNING_MODES = ['nokia', 'samsung'];
const DEFAULT_SIGNING_MODE = 'nokia';

function normalizeSigningMode(value) {
  const mode = String(value === undefined || value === null ? '' : value)
    .trim()
    .toLowerCase();

  if (!mode) return DEFAULT_SIGNING_MODE;
  return SIGNING_MODES.includes(mode) ? mode : null;
}

function parseSigningMode(value) {
  if (value === undefined || value === null || value === '') {
    return DEFAULT_SIGNING_MODE;
  }

  const mode = normalizeSigningMode(value);
  if (!mode) {
    throw new HttpError(
      400,
      'Invalid signing mode. Choose Nokia/Sony Ericsson or Samsung.'
    );
  }
  return mode;
}

module.exports = {
  SIGNING_MODES,
  DEFAULT_SIGNING_MODE,
  normalizeSigningMode,
  parseSigningMode,
};
