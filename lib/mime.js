'use strict';

const defaultTypes = require('../mime.json');

const FALLBACK_TYPE = 'application/octet-stream';

function normalizeExtension(extension) {
  if (extension === undefined || extension === null) return '';
  return String(extension).trim().toLowerCase().replace(/^\.+/, '');
}

function extensionFromFilename(filename) {
  const name = String(filename || '');
  const dot = name.lastIndexOf('.');
  if (dot <= 0 || dot === name.length - 1) return '';
  return normalizeExtension(name.slice(dot + 1));
}

function createMime(types) {
  const table = Object.create(null);
  const source = types || defaultTypes;

  for (const [key, value] of Object.entries(source)) {
    table[normalizeExtension(key)] = String(value);
  }

  function getMimeForExtension(extension) {
    return table[normalizeExtension(extension)] || FALLBACK_TYPE;
  }

  function getMimeForFilename(filename) {
    return getMimeForExtension(extensionFromFilename(filename));
  }

  return {
    getMimeForExtension,
    getMimeForFilename,
    extensionFromFilename,
  };
}

const defaultMime = createMime(defaultTypes);

module.exports = {
  FALLBACK_TYPE,
  normalizeExtension,
  extensionFromFilename,
  createMime,
  getMimeForExtension: defaultMime.getMimeForExtension,
  getMimeForFilename: defaultMime.getMimeForFilename,
};
