'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const { openDatabase } = require('../lib/db');

function record(overrides) {
  return Object.assign(
    {
      id: 'adgjmj',
      originalName: 'file.txt',
      size: 10,
      permissions: ['http'],
      signingMode: 'nokia',
      expiresAt: Date.now() + 60000,
      createdAt: Date.now(),
    },
    overrides
  );
}

test('database stores and retrieves file records', () => {
  const db = openDatabase({ path: ':memory:' });
  const item = record();

  db.insertFile(item);
  assert.deepEqual(db.getFile(item.id), item);
  assert.equal(db.listAll().length, 1);
  assert.deepEqual(db.listIds(), [item.id]);

  db.deleteFile(item.id);
  assert.equal(db.getFile(item.id), null);
  db.close();
});

test('database stores a samsung signing mode', () => {
  const db = openDatabase({ path: ':memory:' });
  db.insertFile(record({ signingMode: 'samsung' }));

  assert.equal(db.getFile('adgjmj').signingMode, 'samsung');
  db.close();
});

test('database lists expired records before their expiry time', () => {
  const db = openDatabase({ path: ':memory:' });
  const now = Date.now();
  db.insertFile(record({ id: 'adgjmj', expiresAt: now - 1 }));
  db.insertFile(record({ id: 'adgjmp', expiresAt: now + 60000 }));

  const expired = db.listExpired(now);
  assert.equal(expired.length, 1);
  assert.equal(expired[0].id, 'adgjmj');
  db.close();
});

test('database deleteMany removes all requested rows', () => {
  const db = openDatabase({ path: ':memory:' });
  db.insertFile(record({ id: 'adgjmj' }));
  db.insertFile(record({ id: 'adgjmp' }));

  assert.equal(db.deleteMany(['adgjmj', 'adgjmp']), 2);
  assert.equal(db.listAll().length, 0);
  db.close();
});

test('database marks primary key collisions', () => {
  const db = openDatabase({ path: ':memory:' });
  db.insertFile(record());

  assert.throws(
    () => db.insertFile(record()),
    (error) => error.code === 'ID_COLLISION'
  );
  db.close();
});

test('database transactions roll back on error', () => {
  const db = openDatabase({ path: ':memory:' });

  assert.throws(() =>
    db.transaction(() => {
      db.insertFile(record());
      throw new Error('rollback');
    })
  );

  assert.equal(db.listAll().length, 0);
  db.close();
});

test('database persists to a file path', () => {
  const fs = require('node:fs');
  const os = require('node:os');
  const path = require('node:path');

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dpfh-db-'));
  const dbPath = path.join(dir, 'nested', 'test.sqlite');

  const first = openDatabase({ path: dbPath });
  first.insertFile(record());
  first.close();

  const second = openDatabase({ path: dbPath });
  assert.equal(second.getFile('adgjmj').originalName, 'file.txt');
  second.close();

  fs.rmSync(dir, { recursive: true, force: true });
});
