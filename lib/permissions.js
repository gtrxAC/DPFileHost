'use strict';

const catalog = require('../permissions.json');

const byId = new Map(catalog.map((entry) => [entry.id, entry]));

function getCatalog() {
  return catalog.map((entry) => ({
    id: entry.id,
    label: entry.label,
    patterns: entry.patterns.slice(),
    default: Boolean(entry.default),
    advanced: Boolean(entry.advanced),
  }));
}

function getCommon() {
  return getCatalog().filter((entry) => !entry.advanced);
}

function getAdvanced() {
  return getCatalog().filter((entry) => entry.advanced);
}

function getDefaultIds() {
  return catalog.filter((entry) => entry.default).map((entry) => entry.id);
}

function normalizeSelected(ids) {
  const wanted = new Set((Array.isArray(ids) ? ids : []).map(String));
  return catalog
    .filter((entry) => wanted.has(entry.id))
    .map((entry) => entry.id);
}

function selectedFromBody(body) {
  const source = body || {};
  const selected = catalog
    .filter((entry) => Boolean(source['perm_' + entry.id]))
    .map((entry) => entry.id);
  return selected;
}

function patternsFor(ids) {
  const patterns = [];
  const seen = new Set();

  for (const id of normalizeSelected(ids)) {
    const entry = byId.get(id);
    if (!entry) continue;
    for (const pattern of entry.patterns) {
      if (seen.has(pattern)) continue;
      seen.add(pattern);
      patterns.push(pattern);
    }
  }

  return patterns;
}

function splitList(value) {
  if (value === undefined || value === null) return [];
  return String(value)
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean);
}

module.exports = {
  getCatalog,
  getCommon,
  getAdvanced,
  getDefaultIds,
  normalizeSelected,
  selectedFromBody,
  patternsFor,
  splitList,
};
