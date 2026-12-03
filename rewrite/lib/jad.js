'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');

const jadmaker = require('../jadmaker2');
const { HttpError } = require('./errors');
const { baseName, sanitizeFilename } = require('./filename');
const permissions = require('./permissions');

const signingCache = new Map();

function loadSigningMaterial(config) {
  const cacheKey = config.signingKeyPath + '\u0000' + config.signingCertPath;
  if (signingCache.has(cacheKey)) return signingCache.get(cacheKey);

  try {
    const privateKey = fs.readFileSync(config.signingKeyPath, 'utf8');
    crypto.createPrivateKey(privateKey);

    const rawCertificate = fs.readFileSync(config.signingCertPath);
    let certificate;

    const text = rawCertificate.toString('utf8');
    if (text.includes('BEGIN CERTIFICATE')) {
      certificate = new crypto.X509Certificate(text).raw;
    } else {
      try {
        certificate = new crypto.X509Certificate(rawCertificate).raw;
      } catch {
        certificate = Buffer.from(text.replace(/\s+/g, ''), 'base64');
      }
    }

    if (!certificate || certificate.length === 0) {
      throw new Error('The signing certificate is empty.');
    }

    const material = {
      privateKey,
      certificate,
    };
    signingCache.set(cacheKey, material);
    return material;
  } catch (cause) {
    const error = new HttpError(
      503,
      'Signed JAD generation is not available right now because the signing key or certificate could not be loaded.'
    );
    error.cause = cause;
    throw error;
  }
}

function jadDownloadName(record) {
  const name = baseName(record.originalName) + '.jad';
  return sanitizeFilename(name, record.id + '.jad');
}

function generateJad(record, options) {
  const config = options.config;
  const sign = Boolean(options.sign);
  const baseUrl = options.baseUrl;
  const filePath = options.filePath;

  let material = null;
  if (sign) material = loadSigningMaterial(config);

  try {
    return jadmaker.createJadFromJar(filePath, {
      jarUrl: baseUrl + '/' + record.id + '.jar',
      infoUrl: baseUrl,
      sign,
      permissions: sign ? permissions.patternsFor(record.permissions) : [],
      privateKey: material && material.privateKey,
      certificate: material && material.certificate,
    });
  } catch (cause) {
    if (cause && cause.status) throw cause;

    const error = new HttpError(
      422,
      'A JAD could not be generated from this file. It may not be a valid JAR, or its manifest may be missing or malformed.'
    );
    error.cause = cause;
    throw error;
  }
}

module.exports = {
  loadSigningMaterial,
  generateJad,
  jadDownloadName,
};
