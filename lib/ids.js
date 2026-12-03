'use strict';

const crypto = require('node:crypto');

// First letters of the T9 keys. These are easy to type on a numeric keypad.
const ALPHABET = ['a', 'd', 'g', 'j', 'm', 'p', 't', 'w'];
const ID_LENGTH = 6;
const ID_PATTERN = /^[adgjmptw]{6}$/i;

function generateId(randomBytes) {
  const bytes = randomBytes || crypto.randomBytes;
  let id = '';
  let last = '';

  while (id.length < ID_LENGTH) {
    const random = bytes(1)[0];
    const letter = ALPHABET[random % ALPHABET.length];
    if (letter === last) continue;
    id += letter;
    last = letter;
  }

  return id;
}

function normalizeId(id) {
  return String(id || '').toLowerCase();
}

function isValidId(id) {
  return ID_PATTERN.test(String(id || ''));
}

/**
 * Insert something under a generated ID, retrying when the database reports a
 * primary key collision. `tryInsert` must throw an error with the code
 * `ID_COLLISION` for a collision and return the inserted value otherwise.
 */
function insertWithRetry(tryInsert, options) {
  const attempts = (options && options.attempts) || 20;
  const generate = (options && options.generate) || generateId;

  for (let i = 0; i < attempts; i++) {
    const id = generate();
    try {
      return { id, value: tryInsert(id) };
    } catch (error) {
      if (error && error.code === 'ID_COLLISION') continue;
      throw error;
    }
  }

  const error = new Error('Could not allocate a unique file ID.');
  error.code = 'ID_EXHAUSTED';
  throw error;
}

module.exports = {
  ALPHABET,
  ID_LENGTH,
  ID_PATTERN,
  generateId,
  normalizeId,
  isValidId,
  insertWithRetry,
};
