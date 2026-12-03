'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const permissions = require('../lib/permissions');

test('default permissions are the common selections', () => {
  assert.deepEqual(permissions.getDefaultIds(), [
    'http',
    'socket',
    'file-read',
    'file-write',
    'bt-client',
    'bt-server',
  ]);
});

test('selected permissions come from perm_ fields and ignore unknown IDs', () => {
  const selected = permissions.selectedFromBody({
    perm_http: '1',
    perm_socket: 'on',
    perm_unknown: '1',
    other: '1',
  });

  assert.deepEqual(selected, ['http', 'socket']);
});

test('patterns are deduplicated and shaped by the catalog order', () => {
  const patterns = permissions.patternsFor(['obex-client', 'http', 'http', 'unknown']);
  assert.deepEqual(patterns, [
    'javax.microedition.io.Connector.http',
    'javax.microedition.io.Connector.https',
    'javax.microedition.io.Connector.obex.client',
    'javax.microedition.io.Connector.obex.client.tcp',
  ]);
});

test('PIM read-only and read-write patterns are not swapped', () => {
  const readOnly = permissions.patternsFor(['pim-readonly']);
  const readWrite = permissions.patternsFor(['pim-readwrite']);

  assert.equal(readOnly.every((pattern) => pattern.endsWith('.readonly')), true);
  assert.equal(readWrite.every((pattern) => pattern.endsWith('.readwrite')), true);
});

test('common and advanced groups are separated', () => {
  assert.equal(permissions.getCommon().every((entry) => !entry.advanced), true);
  assert.equal(permissions.getAdvanced().every((entry) => entry.advanced), true);
  assert.equal(permissions.getCatalog().length, permissions.getCommon().length + permissions.getAdvanced().length);
});

test('splitList trims comma-separated values', () => {
  assert.deepEqual(permissions.splitList(' a, b ,, c '), ['a', 'b', 'c']);
  assert.deepEqual(permissions.splitList(null), []);
});
