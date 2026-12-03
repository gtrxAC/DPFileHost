'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const ids = require('../lib/ids');

function fixedBytes(values) {
  let index = 0;
  return function () {
    return Buffer.from([values[index++ % values.length]]);
  };
}

test('generated IDs use the T9 alphabet and avoid consecutive duplicates', () => {
  for (let i = 0; i < 200; i++) {
    const id = ids.generateId();
    assert.match(id, /^[adgjmptw]{6}$/);
    for (let j = 1; j < id.length; j++) {
      assert.notEqual(id[j], id[j - 1]);
    }
  }
});

test('ID generation skips a repeated random letter', () => {
  // 0 -> a, 0 -> a (skip), 1 -> d, then keep generating deterministic values.
  const id = ids.generateId(fixedBytes([0, 0, 1, 2, 3, 4, 5, 6]));
  assert.equal(id, 'adgjmp');
});

test('IDs are validated and normalized', () => {
  assert.equal(ids.isValidId('adgjmj'), true);
  assert.equal(ids.isValidId('ADGJMJ'), true);
  assert.equal(ids.isValidId('abcdef'), false);
  assert.equal(ids.isValidId('adgjmja'), false);
  assert.equal(ids.normalizeId('ADGJMJ'), 'adgjmj');
});

test('insertWithRetry retries on collisions', () => {
  let attempts = 0;
  const result = ids.insertWithRetry(
    (id) => {
      attempts++;
      if (attempts < 3) {
        const error = new Error('collision');
        error.code = 'ID_COLLISION';
        throw error;
      }
      return id;
    },
    {
      generate: () => 'adgjmj',
    }
  );

  assert.equal(attempts, 3);
  assert.equal(result.id, 'adgjmj');
  assert.equal(result.value, 'adgjmj');
});

test('insertWithRetry gives up after repeated collisions', () => {
  assert.throws(
    () =>
      ids.insertWithRetry(
        () => {
          const error = new Error('collision');
          error.code = 'ID_COLLISION';
          throw error;
        },
        { attempts: 2, generate: () => 'adgjmj' }
      ),
    (error) => error.code === 'ID_EXHAUSTED'
  );
});
