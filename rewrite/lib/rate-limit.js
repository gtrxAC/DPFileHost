'use strict';

function createRateLimiter(options) {
  const limitBytes = Number(options.bytes) > 0 ? Number(options.bytes) : 50 * 1024 * 1024;
  const windowMs = Number(options.windowMs) > 0 ? Number(options.windowMs) : 60 * 60 * 1000;
  const maxEntries = Number(options.maxEntries) > 0 ? Number(options.maxEntries) : 10000;
  const clock = typeof options.now === 'function' ? options.now : Date.now;

  const entries = new Map();

  function getEntry(ip) {
    const now = clock();
    let entry = entries.get(ip);

    if (!entry || now - entry.windowStart >= windowMs) {
      entry = {
        windowStart: now,
        bytes: 0,
        pending: 0,
        lastSeen: now,
      };
      entries.set(ip, entry);
    } else {
      entry.lastSeen = now;
    }

    return entry;
  }

  function prune() {
    const now = clock();

    for (const [ip, entry] of entries) {
      if (now - entry.windowStart >= windowMs) entries.delete(ip);
    }

    if (entries.size > maxEntries) {
      const sorted = Array.from(entries.entries()).sort(
        (a, b) => a[1].lastSeen - b[1].lastSeen
      );
      const removeCount = entries.size - maxEntries;
      for (let i = 0; i < removeCount; i++) {
        entries.delete(sorted[i][0]);
      }
    }
  }

  function retryAfterSeconds(entry) {
    return Math.max(1, Math.ceil((entry.windowStart + windowMs - clock()) / 1000));
  }

  return {
    reserve(ip, amount) {
      prune();
      const entry = getEntry(ip);
      const requested = Math.max(0, Number(amount) || 0);

      if (entry.bytes + entry.pending + requested > limitBytes) {
        return {
          ok: false,
          retryAfter: retryAfterSeconds(entry),
          remaining: Math.max(0, limitBytes - entry.bytes - entry.pending),
        };
      }

      entry.pending += requested;
      return { ok: true, reserved: requested };
    },

    adjust(ip, reserved, actual) {
      const entry = entries.get(ip);
      if (!entry) return false;

      const oldReserved = Math.max(0, Number(reserved) || 0);
      const newReserved = Math.max(0, Number(actual) || 0);
      const difference = newReserved - oldReserved;

      if (entry.bytes + entry.pending + difference > limitBytes) {
        return false;
      }

      entry.pending = Math.max(0, entry.pending + difference);
      return true;
    },

    commit(ip, actual) {
      const entry = entries.get(ip);
      if (!entry) return;

      const bytes = Math.max(0, Number(actual) || 0);
      entry.pending = Math.max(0, entry.pending - bytes);
      entry.bytes += bytes;
      entry.lastSeen = clock();
    },

    release(ip, reserved) {
      const entry = entries.get(ip);
      if (!entry) return;
      entry.pending = Math.max(0, entry.pending - Math.max(0, Number(reserved) || 0));
    },

    retryAfter(ip) {
      const entry = entries.get(ip);
      return entry ? retryAfterSeconds(entry) : 1;
    },

    remaining(ip) {
      const entry = entries.get(ip);
      if (!entry) return limitBytes;
      return Math.max(0, limitBytes - entry.bytes - entry.pending);
    },

    prune,

    get size() {
      return entries.size;
    },

    reset() {
      entries.clear();
    },
  };
}

module.exports = {
  createRateLimiter,
};
