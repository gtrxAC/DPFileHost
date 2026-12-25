'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const AdmZip = require('adm-zip');

const jadmaker = require('../jadmaker2');

const keyPath = path.join(__dirname, '..', 'exp.pem');
const certPath = path.join(__dirname, '..', 'static', 'fh', 'exp.cer');

function makeJar(manifest, extraFiles) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dpfh-jar-'));
  const jarPath = path.join(dir, 'app.jar');
  const zip = new AdmZip();

  zip.addFile('META-INF/MANIFEST.MF', Buffer.from(manifest, 'utf8'));
  for (const [name, data] of Object.entries(extraFiles || {})) {
    zip.addFile(name, Buffer.from(data));
  }
  zip.writeZip(jarPath);

  return { dir, jarPath };
}

const basicManifest =
  'MIDlet-Name: Test App\r\n' +
  'MIDlet-Version: 1.0\r\n' +
  'MIDlet-Vendor: Test\r\n' +
  'MIDlet-1: Test, , Test\r\n';

test('parseJad handles a final attribute without a trailing newline', () => {
  const parsed = jadmaker.parseJad('A: one\r\nB: two');
  assert.equal(parsed.get('A'), 'one');
  assert.equal(parsed.get('B'), 'two');
});

test('parseJad handles continuation lines and CR line endings', () => {
  const parsed = jadmaker.parseJad('A: first\r second\rB: third');
  assert.equal(parsed.get('A'), 'firstsecond');
  assert.equal(parsed.get('B'), 'third');
});

test('parseJad rejects duplicate attributes', () => {
  assert.throws(
    () => jadmaker.parseJad('A: one\nA: two\n'),
    /duplicate attribute/i
  );
});

test('createJad wraps long attributes', () => {
  const map = new Map();
  map.set('MIDlet-Description', 'x'.repeat(150));
  const output = jadmaker.createJad(map);
  for (const line of output.split('\n').filter(Boolean)) {
    assert.equal(line.length <= 70, true);
  }
});

test('createJad can leave long attributes on one line', () => {
  const map = new Map();
  map.set('MIDlet-Description', 'x'.repeat(150));
  const output = jadmaker.createJad(map, { wrap: false });
  const lines = output.split('\n').filter(Boolean);

  assert.equal(lines.length, 1);
  assert.equal(lines[0], 'MIDlet-Description: ' + 'x'.repeat(150));
});

test('createJadFromJar sets size and URLs', () => {
  const { dir, jarPath } = makeJar(basicManifest);
  const output = jadmaker.createJadFromJar(jarPath, {
    jarUrl: 'https://example.test/adgjmj.jar',
    infoUrl: 'https://example.test',
    sign: false,
  });
  const parsed = jadmaker.parseJad(output);
  const expectedSize = fs.statSync(jarPath).size;

  assert.equal(parsed.get('MIDlet-Jar-Size'), String(expectedSize));
  assert.equal(parsed.get('MIDlet-Jar-URL'), 'https://example.test/adgjmj.jar');
  assert.equal(parsed.get('MIDlet-Info-URL'), 'https://example.test');
  assert.equal(parsed.has('MIDlet-Jar-RSA-SHA1'), false);

  fs.rmSync(dir, { recursive: true, force: true });
});

test('signed JADs merge optional permissions and keep required ones', () => {
  const manifest =
    basicManifest +
    'MIDlet-Permissions: javax.microedition.io.Connector.http\r\n' +
    'MIDlet-Permissions-Opt: javax.microedition.io.Connector.socket\r\n';
  const { dir, jarPath } = makeJar(manifest);

  const output = jadmaker.createJadFromJar(jarPath, {
    jarUrl: 'https://example.test/adgjmj.jar',
    infoUrl: 'https://example.test',
    sign: true,
    permissions: [
      'javax.microedition.io.Connector.http',
      'javax.microedition.io.Connector.socket',
      'javax.microedition.io.Connector.file.read',
    ],
    privateKey: fs.readFileSync(keyPath, 'utf8'),
    certificate: fs.readFileSync(certPath),
  });
  const parsed = jadmaker.parseJad(output);

  assert.equal(
    parsed.get('MIDlet-Permissions'),
    'javax.microedition.io.Connector.http'
  );
  assert.equal(
    parsed.get('MIDlet-Permissions-Opt'),
    'javax.microedition.io.Connector.socket, javax.microedition.io.Connector.file.read'
  );
  assert.equal(Boolean(parsed.get('MIDlet-Jar-RSA-SHA1')), true);
  assert.equal(Boolean(parsed.get('MIDlet-Certificate-1-1')), true);

  fs.rmSync(dir, { recursive: true, force: true });
});

test('unsigned JADs ignore selected permissions', () => {
  const { dir, jarPath } = makeJar(basicManifest);
  const output = jadmaker.createJadFromJar(jarPath, {
    jarUrl: 'https://example.test/adgjmj.jar',
    infoUrl: 'https://example.test',
    sign: false,
    permissions: ['javax.microedition.io.Connector.http'],
  });
  const parsed = jadmaker.parseJad(output);

  assert.equal(parsed.has('MIDlet-Permissions-Opt'), false);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('JARs without a manifest are rejected', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dpfh-jar-'));
  const jarPath = path.join(dir, 'empty.jar');
  const zip = new AdmZip();
  zip.addFile('data.txt', Buffer.from('hello'));
  zip.writeZip(jarPath);

  assert.throws(() =>
    jadmaker.createJadFromJar(jarPath, {
      jarUrl: 'https://example.test/adgjmj.jar',
      infoUrl: 'https://example.test',
      sign: false,
    })
  );

  fs.rmSync(dir, { recursive: true, force: true });
});
