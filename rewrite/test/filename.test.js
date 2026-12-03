'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const { sanitizeFilename, baseName, extensionFromFilename, isExtension } = require('../lib/filename');

test('path components are removed from filenames', () => {
  assert.equal(sanitizeFilename('../../etc/passwd'), 'passwd');
  assert.equal(sanitizeFilename('C:\\Windows\\file.txt'), 'file.txt');
  assert.equal(sanitizeFilename('/tmp/../name.txt'), 'name.txt');
});

test('control characters and leading dots are removed', () => {
  assert.equal(sanitizeFilename('a\u0000b\u001fc.txt'), 'abc.txt');
  assert.equal(sanitizeFilename('..hidden.txt'), 'hidden.txt');
  assert.equal(sanitizeFilename('   '), 'file');
});

test('long names are capped while keeping the extension', () => {
  const long = 'a'.repeat(200) + '.jar';
  const result = sanitizeFilename(long);
  assert.equal(result.length, 120);
  assert.equal(result.endsWith('.jar'), true);
});

test('extension helpers are case-insensitive', () => {
  assert.equal(extensionFromFilename('App.JAR'), 'jar');
  assert.equal(baseName('App.JAR'), 'App');
  assert.equal(isExtension('App.JAR', 'jar'), true);
  assert.equal(isExtension('App.JAR', 'jad'), false);
});
