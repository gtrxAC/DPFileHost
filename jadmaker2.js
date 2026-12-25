'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');

const AdmZip = require('adm-zip');

const MAX_MANIFEST_SIZE = 1024 * 1024;

function splitPermissionList(value) {
  if (value === undefined || value === null) return [];
  return String(value)
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean);
}

function mergePermissions(manifest, selectedPatterns) {
  if (!Array.isArray(selectedPatterns) || selectedPatterns.length === 0) {
    return manifest;
  }

  const required = splitPermissionList(manifest.get('MIDlet-Permissions'));
  const optional = splitPermissionList(manifest.get('MIDlet-Permissions-Opt'));
  const seen = new Set(required.concat(optional));
  const additions = [];

  for (const pattern of selectedPatterns) {
    if (seen.has(pattern)) continue;
    seen.add(pattern);
    additions.push(pattern);
  }

  if (additions.length > 0) {
    manifest.set('MIDlet-Permissions-Opt', optional.concat(additions).join(', '));
  }

  return manifest;
}

/**
 * Parse a JAD/manifest into an insertion-ordered Map.
 *
 * - CRLF and CR line endings are normalized.
 * - A leading space marks a continuation of the previous attribute.
 * - The attribute is split on its first colon.
 * - The final attribute does not need a trailing newline.
 */
function parseJad(input) {
  const normalized = String(input === undefined || input === null ? '' : input).replace(
    /\r\n?/g,
    '\n'
  );
  const lines = normalized.split('\n');
  const result = new Map();

  let currentKey = null;
  let currentValue = '';

  function commit() {
    if (currentKey === null) return;
    if (result.has(currentKey)) {
      throw new Error(`The JAD file has a duplicate attribute: "${currentKey}"`);
    }
    result.set(currentKey, currentValue);
    currentKey = null;
    currentValue = '';
  }

  for (const line of lines) {
    if (line === '') {
      commit();
      continue;
    }

    if (line.charAt(0) === ' ') {
      if (currentKey === null) {
        throw new Error('The JAD file has a continuation line without an attribute.');
      }
      currentValue += line.slice(1);
      continue;
    }

    commit();

    const colon = line.indexOf(':');
    if (colon < 0) {
      throw new Error(`The JAD file has an invalid line: "${line}"`);
    }

    const key = line.slice(0, colon).trim();
    if (!key) {
      throw new Error('The JAD file has an attribute with an empty name.');
    }

    currentKey = key;
    currentValue = line.slice(colon + 1).replace(/^ +/, '');
  }

  commit();
  return result;
}

function createJad(attributes, options) {
  const wrap = !options || options.wrap !== false;
  let result = '';

  for (const [key, rawValue] of attributes) {
    const value = String(rawValue);
    result += key + ':';

    if (value.length === 0) {
      result += '\n';
      continue;
    }

    if (!wrap) {
      result += ' ' + value + '\n';
      continue;
    }

    let available = 70 - key.length - 2; // key, colon, and separating space
    let remaining = value;
    while (remaining.length > 0) {
      result += ' ' + remaining.slice(0, available) + '\n';
      remaining = remaining.slice(available);
      available = 69; // continuation lines start with one space
    }
  }

  return result;
}

function normalizeCertificate(certificate) {
  if (Buffer.isBuffer(certificate)) return certificate.toString('base64');

  const value = String(certificate || '').trim();
  if (!value) throw new Error('The signing certificate is empty.');

  if (/-----BEGIN [^-]+-----/.test(value)) {
    return value
      .replace(/-----BEGIN [^-]+-----/g, '')
      .replace(/-----END [^-]+-----/g, '')
      .replace(/\s+/g, '');
  }

  return value.replace(/\s+/g, '');
}

/**
 * Create a JAD from a JAR's manifest.
 *
 * Options:
 *   jarUrl        - absolute URL of the JAR
 *   infoUrl       - absolute URL used for MIDlet-Info-URL
 *   sign          - sign the JAR and add certificate attributes
 *   permissions   - permission patterns to merge into MIDlet-Permissions-Opt
 *   privateKey    - PEM private key (Buffer or string)
 *   certificate   - certificate (Buffer of DER, PEM string, or base64 string)
 *   wrap          - wrap long attributes at 70 columns (default true)
 */
function createJadFromJar(jarPath, options) {
  const settings = options || {};
  const jar = fs.readFileSync(jarPath);
  const zip = new AdmZip(jar);

  const manifestEntry = zip
    .getEntries()
    .find((entry) => entry.entryName.replace(/\\/g, '/').toLowerCase() === 'meta-inf/manifest.mf');

  if (!manifestEntry) {
    throw new Error('The JAR file does not have a manifest.');
  }

  const manifestSize = Number(manifestEntry.header && manifestEntry.header.size) || 0;
  if (manifestSize > MAX_MANIFEST_SIZE) {
    throw new Error('The JAR manifest is too large.');
  }

  const manifest = parseJad(manifestEntry.getData().toString('utf8'));

  manifest.set('MIDlet-Jar-Size', jar.length);
  manifest.set('MIDlet-Jar-URL', settings.jarUrl);
  manifest.set('MIDlet-Info-URL', settings.infoUrl);

  if (settings.sign) {
    if (!settings.privateKey) {
      throw new Error('The signing key is not available.');
    }

    if (Array.isArray(settings.permissions) && settings.permissions.length > 0) {
      mergePermissions(manifest, settings.permissions);
    }

    const signer = crypto.createSign('RSA-SHA1');
    signer.update(jar);
    signer.end();

    const signature = signer.sign(settings.privateKey).toString('base64');
    manifest.set('MIDlet-Jar-RSA-SHA1', signature);
    manifest.set('MIDlet-Certificate-1-1', normalizeCertificate(settings.certificate));
  }

  return createJad(manifest, { wrap: settings.wrap });
}

module.exports = {
  MAX_MANIFEST_SIZE,
  parseJad,
  createJad,
  mergePermissions,
  createJadFromJar,
};
