'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');

const { migrate } = require('./schema');

function isUniqueConstraintError(error) {
  if (!error) return false;
  if (error.code === 'SQLITE_CONSTRAINT_UNIQUE' || error.code === 'SQLITE_CONSTRAINT_PRIMARYKEY') {
    return true;
  }
  return /UNIQUE constraint failed|PRIMARY KEY constraint failed/i.test(String(error.message || ''));
}

function tagConstraintError(error) {
  if (!isUniqueConstraintError(error)) return error;
  error.isUniqueConstraint = true;
  if (/files\.id/i.test(String(error.message || '')) || /PRIMARY KEY/i.test(String(error.message || ''))) {
    error.code = 'ID_COLLISION';
  }
  return error;
}

function rowToRecord(row) {
  if (!row) return null;

  let permissions = [];
  try {
    const parsed = JSON.parse(row.permissions);
    if (Array.isArray(parsed)) permissions = parsed;
  } catch {
    permissions = [];
  }

  return {
    id: row.id,
    originalName: row.original_name,
    size: Number(row.size),
    permissions,
    signingMode: row.signing_mode || 'nokia',
    expiresAt: Number(row.expires_at),
    createdAt: Number(row.created_at),
  };
}

function openDatabase(options) {
  const dbPath = options && options.path;
  if (!dbPath) throw new Error('openDatabase requires a path');

  const inMemory = dbPath === ':memory:';
  if (!inMemory) {
    fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  }

  const db = new DatabaseSync(dbPath);

  try {
    db.exec('PRAGMA busy_timeout = 5000');
    if (!inMemory) {
      db.exec('PRAGMA journal_mode = WAL');
      db.exec('PRAGMA synchronous = NORMAL');
    }
    migrate(db);
  } catch (error) {
    try {
      db.close();
    } catch {
      // Ignore cleanup failure.
    }
    throw error;
  }

  const statements = {
    insert: db.prepare(`
      INSERT INTO files (id, original_name, size, permissions, signing_mode, expires_at, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `),
    get: db.prepare(`
      SELECT id, original_name, size, permissions, signing_mode, expires_at, created_at
      FROM files WHERE id = ?
    `),
    remove: db.prepare('DELETE FROM files WHERE id = ?'),
    expired: db.prepare(`
      SELECT id, original_name, size, permissions, signing_mode, expires_at, created_at
      FROM files WHERE expires_at <= ?
      ORDER BY expires_at ASC
    `),
    all: db.prepare(`
      SELECT id, original_name, size, permissions, signing_mode, expires_at, created_at
      FROM files ORDER BY created_at ASC
    `),
    allIds: db.prepare('SELECT id FROM files'),
  };

  let closed = false;

  function transaction(fn) {
    db.exec('BEGIN IMMEDIATE');
    try {
      const result = fn();
      db.exec('COMMIT');
      return result;
    } catch (error) {
      try {
        db.exec('ROLLBACK');
      } catch {
        // Ignore rollback errors.
      }
      throw error;
    }
  }

  return {
    insertFile(record) {
      try {
        statements.insert.run(
          record.id,
          record.originalName,
          record.size,
          JSON.stringify(Array.isArray(record.permissions) ? record.permissions : []),
          record.signingMode || 'nokia',
          record.expiresAt,
          record.createdAt
        );
      } catch (error) {
        throw tagConstraintError(error);
      }
      return record;
    },

    getFile(id) {
      return rowToRecord(statements.get.get(id));
    },

    deleteFile(id) {
      statements.remove.run(id);
    },

    deleteMany(ids) {
      if (!Array.isArray(ids) || ids.length === 0) return 0;
      return transaction(() => {
        let deleted = 0;
        for (const id of ids) {
          const result = statements.remove.run(id);
          deleted += Number(result.changes) || 0;
        }
        return deleted;
      });
    },

    listExpired(now) {
      return statements.expired.all(now).map(rowToRecord);
    },

    listAll() {
      return statements.all.all().map(rowToRecord);
    },

    listIds() {
      return statements.allIds.all().map((row) => row.id);
    },

    transaction,

    close() {
      if (closed) return;
      closed = true;
      db.close();
    },
  };
}

module.exports = {
  openDatabase,
  isUniqueConstraintError,
};
