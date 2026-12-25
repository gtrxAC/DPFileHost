'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const AdmZip = require('adm-zip');
const request = require('supertest');
const jadmaker = require('../jadmaker2');

const baseConfig = require('../lib/config');
const { openDatabase } = require('../lib/db');
const { createRateLimiter } = require('../lib/rate-limit');
const { ensureDirectories } = require('../lib/cleanup');
const { createApp, isModernUserAgent } = require('../filehost');

const keyPath = path.join(__dirname, '..', 'exp.pem');
const certPath = path.join(__dirname, '..', 'static', 'fh', 'exp.cer');

function setup(t, overrides) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dpfh-routes-'));
  const config = Object.assign({}, baseConfig, {
    uploadDir: path.join(dir, 'uploads'),
    tempDir: path.join(dir, 'uploads', '.tmp'),
    dbPath: ':memory:',
    baseUrl: 'https://files.test',
    maxFiles: 10,
    maxTotalSize: 10 * 1024 * 1024,
    rateLimitBytes: 100 * 1024 * 1024,
    rateLimitWindowMs: 60 * 60 * 1000,
    signingKeyPath: keyPath,
    signingCertPath: certPath,
  });
  Object.assign(config, overrides || {});

  ensureDirectories(config);

  const db = openDatabase({ path: ':memory:' });
  const rateLimiter = createRateLimiter({
    bytes: config.rateLimitBytes,
    windowMs: config.rateLimitWindowMs,
  });
  const app = createApp({ db, config, rateLimiter, logger: { error() {} } });

  t.after(() => {
    db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  return { app, db, config, rateLimiter, dir };
}

function jarBuffer(manifest) {
  const zip = new AdmZip();
  zip.addFile('META-INF/MANIFEST.MF', Buffer.from(manifest, 'utf8'));
  zip.addFile('Test.class', Buffer.from([0xca, 0xfe, 0xba, 0xbe]));
  return zip.toBuffer();
}

const basicManifest =
  'MIDlet-Name: Test App\r\n' +
  'MIDlet-Version: 1.0\r\n' +
  'MIDlet-Vendor: Test\r\n' +
  'MIDlet-1: Test, , Test\r\n';

test('uploads a file and downloads it by ID and forced extension', async (t) => {
  const { app, db } = setup(t);

  const upload = await request(app)
    .post('/fh')
    .field('duration', '15m')
    .field('perm_http', '1')
    .attach('file', Buffer.from('hello world'), 'hello.txt')
    .expect(200);

  assert.match(upload.text, /hello\.txt/);
  const match = upload.text.match(/https:\/\/files\.test\/([adgjmptw]{6})/);
  assert.ok(match);
  const id = match[1];

  const record = db.getFile(id);
  assert.equal(record.originalName, 'hello.txt');
  assert.equal(record.size, 11);
  assert.equal(record.permissions.length > 0, true);
  assert.equal(record.expiresAt - record.createdAt, 15 * 60 * 1000);

  const byId = await request(app).get('/' + id).expect(200);
  assert.equal(byId.text, 'hello world');
  assert.match(byId.headers['content-disposition'], /hello\.txt/);
  assert.match(byId.headers['content-type'], /text\/plain/);

  const byExtension = await request(app).get('/' + id + '.txt').expect(200);
  assert.equal(byExtension.text, 'hello world');
  assert.match(byExtension.headers['content-disposition'], new RegExp(id + '\\.txt'));
});

test('escapes uploaded filenames in the result page', async (t) => {
  const { app } = setup(t);

  const upload = await request(app)
    .post('/fh')
    .attach('file', Buffer.from('one'), 'first.txt')
    .attach('file', Buffer.from('two'), '<script>alert(1)<X>.txt')
    .expect(200);

  assert.equal(upload.text.includes('<script>alert(1)<X>.txt'), false);
  assert.equal(upload.text.includes('&lt;script&gt;alert(1)&lt;X&gt;.txt'), true);
});

test('applies theme MIME overrides', async (t) => {
  const { app } = setup(t);

  const upload = await request(app)
    .post('/fh')
    .attach('file', Buffer.from('theme'), 'theme.nth')
    .expect(200);
  const id = upload.text.match(/https:\/\/files\.test\/([adgjmptw]{6})/)[1];

  const download = await request(app).get('/' + id + '.nth').expect(200);
  assert.equal(download.headers['content-type'], 'application/vnd.nok-s40theme');
});

test('generates JAD and signed JAD links for JAR uploads', async (t) => {
  const { app } = setup(t);

  const upload = await request(app)
    .post('/fh')
    .attach('file', jarBuffer(basicManifest), 'app.jar')
    .expect(200);
  const id = upload.text.match(/https:\/\/files\.test\/([adgjmptw]{6})/)[1];

  const jar = await request(app).get('/' + id + '.jar').expect(200);
  assert.equal(jar.headers['content-type'], 'application/java-archive');

  const jad = await request(app).get('/' + id + '.jad').expect(200);
  assert.match(jad.headers['content-type'], /^text\/vnd\.sun\.j2me\.app-descriptor/);
  assert.match(jad.text, /MIDlet-Jar-URL: https:\/\/files\.test\/[adgjmptw]{6}\.jar/);

  const signed = await request(app).get('/' + id + '.sjad').expect(200);
  assert.match(signed.text, /MIDlet-Jar-RSA-SHA1:/);
  assert.match(signed.text, /MIDlet-Certificate-1-1:/);
});

test('Samsung mode leaves long JAD lines unwrapped and uses the Samsung certificate', async (t) => {
  const { app, db } = setup(t);
  const longVendor = 'A very long vendor name that would normally be wrapped across multiple JAD lines';
  const manifest =
    'MIDlet-Name: Test App\r\n' +
    'MIDlet-Version: 1.0\r\n' +
    'MIDlet-Vendor: ' + longVendor + '\r\n' +
    'MIDlet-1: Test, , Test\r\n';

  const upload = await request(app)
    .post('/fh')
    .field('signingMode', 'samsung')
    .attach('file', jarBuffer(manifest), 'app.jar')
    .expect(200);
  const id = upload.text.match(/https:\/\/files\.test\/([adgjmptw]{6})/)[1];

  assert.equal(db.getFile(id).signingMode, 'samsung');

  const jad = await request(app).get('/' + id + '.jad').expect(200);
  assert.match(jad.text, new RegExp('^MIDlet-Vendor: ' + longVendor + '$', 'm'));

  const signed = await request(app).get('/' + id + '.sjad').expect(200);
  assert.match(signed.text, new RegExp('^MIDlet-Vendor: ' + longVendor + '$', 'm'));

  const samsungCert = new crypto.X509Certificate(
    fs.readFileSync(path.join(__dirname, '..', 'static', 'fh', 'exp2049.cer'))
  ).raw.toString('base64');
  const nokiaCert = new crypto.X509Certificate(
    fs.readFileSync(certPath)
  ).raw.toString('base64');
  const parsed = jadmaker.parseJad(signed.text);
  assert.equal(parsed.get('MIDlet-Certificate-1-1'), samsungCert);
  assert.notEqual(parsed.get('MIDlet-Certificate-1-1'), nokiaCert);
});

test('serves an uploaded JAD as-is and rejects a signed variant', async (t) => {
  const { app } = setup(t);
  const jadText = 'MIDlet-Name: Uploaded\nMIDlet-Jar-URL: https://example.test/app.jar\n';

  const upload = await request(app)
    .post('/fh')
    .attach('file', Buffer.from(jadText), 'uploaded.jad')
    .expect(200);
  const id = upload.text.match(/https:\/\/files\.test\/([adgjmptw]{6})/)[1];

  const jad = await request(app).get('/' + id + '.jad').expect(200);
  assert.equal(jad.text, jadText);

  await request(app).get('/' + id + '.sjad').expect(400);
});

test('rejects signed JAD requests for non-JAR files', async (t) => {
  const { app } = setup(t);

  const upload = await request(app)
    .post('/fh')
    .attach('file', Buffer.from('not a jar'), 'plain.txt')
    .expect(200);
  const id = upload.text.match(/https:\/\/files\.test\/([adgjmptw]{6})/)[1];

  await request(app).get('/' + id + '.sjad').expect(400);
});

test('reviews expired files and removes missing-file rows on request', async (t) => {
  const { app, db, config } = setup(t);
  const now = Date.now();

  db.insertFile({
    id: 'adgjmj',
    originalName: 'expired.txt',
    size: 1,
    permissions: [],
    expiresAt: now - 1000,
    createdAt: now - 2000,
  });
  fs.writeFileSync(path.join(config.uploadDir, 'adgjmj'), 'x');

  await request(app).get('/adgjmj').expect(404);
  assert.equal(db.getFile('adgjmj'), null);

  db.insertFile({
    id: 'adgjmp',
    originalName: 'missing.txt',
    size: 1,
    permissions: [],
    expiresAt: now + 60000,
    createdAt: now,
  });

  await request(app).get('/adgjmp').expect(404);
  assert.equal(db.getFile('adgjmp'), null);
});

test('sanitizes path-traversal filenames and stores files by ID', async (t) => {
  const { app, db, config } = setup(t);

  const upload = await request(app)
    .post('/fh')
    .attach('file', Buffer.from('safe'), '../../evil.txt')
    .expect(200);

  assert.equal(upload.text.includes('../../evil.txt'), false);
  assert.equal(upload.text.includes('evil.txt'), true);

  const id = upload.text.match(/https:\/\/files\.test\/([adgjmptw]{6})/)[1];
  assert.equal(fs.existsSync(path.join(config.uploadDir, id)), true);
  assert.equal(db.getFile(id).originalName, 'evil.txt');
});

test('rejects an invalid duration', async (t) => {
  const { app } = setup(t);

  const response = await request(app)
    .post('/fh')
    .field('duration', '2h')
    .attach('file', Buffer.from('hello'), 'hello.txt')
    .expect(400);

  assert.match(response.text, /expiry time/i);
});

test('rejects an invalid signing mode', async (t) => {
  const { app } = setup(t);

  const response = await request(app)
    .post('/fh')
    .field('signingMode', 'invalid')
    .attach('file', Buffer.from('hello'), 'hello.txt')
    .expect(400);

  assert.match(response.text, /signing mode/i);
});

test('rejects a request without a file', async (t) => {
  const { app } = setup(t);
  const response = await request(app).post('/fh').field('duration', '1h').expect(400);
  assert.match(response.text, /No file/i);
});

test('rejects too many files', async (t) => {
  const { app } = setup(t, { maxFiles: 2 });

  const response = await request(app)
    .post('/fh')
    .attach('file', Buffer.from('one'), 'one.txt')
    .attach('file', Buffer.from('two'), 'two.txt')
    .attach('file', Buffer.from('three'), 'three.txt')
    .expect(400);

  assert.match(response.text, /Too many files/i);
});

test('rejects files over the total size limit', async (t) => {
  const { app } = setup(t, { maxTotalSize: 10 });

  const response = await request(app)
    .post('/fh')
    .attach('file', Buffer.alloc(20, 1), 'big.bin')
    .expect(413);

  assert.match(response.text, /10 MB total limit/i);
});

test('returns 429 with Retry-After when the rate limit is reached', async (t) => {
  const { app } = setup(t, { rateLimitBytes: 10 });

  const response = await request(app)
    .post('/fh')
    .attach('file', Buffer.from('some file data'), 'file.txt')
    .expect(429);

  assert.equal(Boolean(response.headers['retry-after']), true);
  assert.match(response.text, /upload limit/i);
});

test('detects modern user agents for stylesheet selection', () => {
  assert.equal(isModernUserAgent('Mozilla/5.0 (X11; Linux x86_64)'), true);
  assert.equal(isModernUserAgent('Mozilla/5.0 (Linux; Android 10)'), true);
  assert.equal(isModernUserAgent('Mozilla/5.0 (Windows NT 10.0; Win64; x64)'), true);
  assert.equal(isModernUserAgent('Mozilla/4.0 (compatible; MSIE 6.0; Windows CE)'), false);
  assert.equal(isModernUserAgent('Mozilla/4.0 (compatible; MSIE 6.0; Windows Mobile)'), false);
  assert.equal(isModernUserAgent('Nokia6300/2.0'), false);
});

test('uses the compact stylesheet for non-modern user agents', async (t) => {
  const { app } = setup(t);

  const modern = await request(app)
    .get('/fh/')
    .set('User-Agent', 'Mozilla/5.0 (X11; Linux x86_64)')
    .expect(200);
  assert.match(modern.text, /href="\/fh\/style\.css"/);

  const old = await request(app)
    .get('/fh/')
    .set('User-Agent', 'Mozilla/4.0 (compatible; MSIE 6.0; Windows CE)')
    .expect(200);
  assert.match(old.text, /href="\/fh\/style_compact\.css"/);

  const cert = await request(app)
    .get('/fh/install')
    .set('User-Agent', 'Nokia6300/2.0')
    .expect(200);
  assert.match(cert.text, /href="\/fh\/style_compact\.css"/);
});

test('serves the upload page and certificate pages', async (t) => {
  const { app } = setup(t);

  const upload = await request(app).get('/fh/').expect(200);
  assert.match(upload.text, /The Dumbphone File Host/);
  assert.match(upload.text, /up to 10 files \/ 10 MB total/);

  const guide = await request(app).get('/fh/install').expect(200);
  assert.match(guide.text, /Installing signed J2ME apps/);

  await request(app).get('/').expect(302);
});
