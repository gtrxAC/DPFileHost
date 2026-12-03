'use strict';

const MAX_FILENAME_LENGTH = 120;
const MAX_EXTENSION_LENGTH = 12;

function extensionFromFilename(filename) {
  const name = String(filename || '');
  const dot = name.lastIndexOf('.');
  if (dot <= 0 || dot === name.length - 1) return '';
  return name.slice(dot + 1).toLowerCase();
}

/**
 * Produce a display/download filename. The result never contains path
 * separators, control characters, or leading dots, and it is length capped
 * while keeping a useful extension.
 */
function sanitizeFilename(input, fallback) {
  const defaultName = fallback || 'file';
  if (typeof input !== 'string') return defaultName;

  // Some browsers submit a full path; keep only the final component.
  let name = input.replace(/\\/g, '/');
  name = name.slice(name.lastIndexOf('/') + 1);

  name = name
    .replace(/[\u0000-\u001f\u007f]/g, '')
    .replace(/[\\/]/g, '_')
    .trim();

  // A name consisting only of dots is not useful as a download name.
  name = name.replace(/^\.+/, '').trim();
  if (!name) return defaultName;

  if (name.length > MAX_FILENAME_LENGTH) {
    const rawExtension = name.slice(name.lastIndexOf('.') + 1);
    const hasExtension =
      name.lastIndexOf('.') > 0 &&
      rawExtension.length > 0 &&
      rawExtension.length <= MAX_EXTENSION_LENGTH &&
      !rawExtension.includes('.');

    if (hasExtension) {
      const extension = '.' + rawExtension;
      const base = name.slice(0, name.length - extension.length);
      const maxBase = Math.max(1, MAX_FILENAME_LENGTH - extension.length);
      name = base.slice(0, maxBase) + extension;
    } else {
      name = name.slice(0, MAX_FILENAME_LENGTH);
    }
  }

  return name || defaultName;
}

function baseName(filename) {
  const name = String(filename || '');
  const dot = name.lastIndexOf('.');
  return dot > 0 ? name.slice(0, dot) : name;
}

function isExtension(filename, extension) {
  return extensionFromFilename(filename) === String(extension || '').toLowerCase();
}

module.exports = {
  MAX_FILENAME_LENGTH,
  extensionFromFilename,
  sanitizeFilename,
  baseName,
  isExtension,
};
