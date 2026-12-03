'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const mime = require('../lib/mime');

test('MIME lookups are case-insensitive and accept leading dots', () => {
  assert.equal(mime.getMimeForExtension('.JAR'), 'application/java-archive');
  assert.equal(mime.getMimeForExtension('jad'), 'text/vnd.sun.j2me.app-descriptor');
});

test('Nokia and Ericsson theme overrides are present', () => {
  assert.equal(mime.getMimeForExtension('nth'), 'application/vnd.nok-s40theme');
  assert.equal(mime.getMimeForExtension('thm'), 'application/vnd.eri.thm');
});

test('MIME lookups fall back to octet-stream', () => {
  assert.equal(mime.getMimeForExtension('not-a-real-extension'), 'application/octet-stream');
  assert.equal(mime.getMimeForFilename('README'), 'application/octet-stream');
});

test('filename lookups use the final extension', () => {
  assert.equal(mime.getMimeForFilename('photo.JPG'), 'image/jpeg');
  assert.equal(mime.getMimeForFilename('archive.tar.gz'), 'application/gzip');
});

test('createMime can use a custom table', () => {
  const custom = mime.createMime({ foo: 'application/x-foo' });
  assert.equal(custom.getMimeForExtension('FOO'), 'application/x-foo');
  assert.equal(custom.getMimeForExtension('bar'), 'application/octet-stream');
});
