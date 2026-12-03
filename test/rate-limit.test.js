'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const { createRateLimiter } = require('../lib/rate-limit');

test('rate limiter reserves in-flight bytes and commits actual bytes', () => {
  const limiter = createRateLimiter({ bytes: 100, windowMs: 1000, now: () => 0 });

  assert.equal(limiter.reserve('ip', 60).ok, true);
  assert.equal(limiter.reserve('ip', 50).ok, false);

  assert.equal(limiter.adjust('ip', 60, 40), true);
  limiter.commit('ip', 40);

  assert.equal(limiter.remaining('ip'), 60);
  assert.equal(limiter.reserve('ip', 60).ok, true);
});

test('releasing a reservation makes the bytes available again', () => {
  const limiter = createRateLimiter({ bytes: 100, windowMs: 1000, now: () => 0 });

  limiter.reserve('ip', 80);
  limiter.release('ip', 80);

  assert.equal(limiter.reserve('ip', 100).ok, true);
});

test('pruning resets expired windows', () => {
  let now = 0;
  const limiter = createRateLimiter({ bytes: 100, windowMs: 1000, now: () => now });

  limiter.reserve('ip', 100);
  assert.equal(limiter.reserve('ip', 1).ok, false);

  now = 1000;
  limiter.prune();
  assert.equal(limiter.size, 0);
  assert.equal(limiter.reserve('ip', 100).ok, true);
});
