'use strict';

const SCHEMA_VERSION = 2;

const CREATE_FILES_TABLE = `
CREATE TABLE IF NOT EXISTS files (
  id            TEXT PRIMARY KEY,
  original_name TEXT NOT NULL,
  size          INTEGER NOT NULL,
  permissions   TEXT NOT NULL DEFAULT '[]',
  expires_at    INTEGER NOT NULL,
  created_at    INTEGER NOT NULL
)`;

const CREATE_EXPIRY_INDEX = `
CREATE INDEX IF NOT EXISTS idx_files_expires_at ON files(expires_at)`;

const ADD_SIGNING_MODE = `
ALTER TABLE files ADD COLUMN signing_mode TEXT NOT NULL DEFAULT 'nokia'`;

/**
 * Bring a database up to the current schema version.
 *
 * The adapter calls this once when the database is opened. Keeping the
 * migrations here makes it possible to replace the SQLite driver without
 * touching route or upload code.
 */
function migrate(db) {
  const row = db.prepare('PRAGMA user_version').get();
  const version = Number(row && row.user_version) || 0;

  if (version >= SCHEMA_VERSION) return version;

  db.exec('BEGIN');
  try {
    if (version < 1) {
      db.exec(CREATE_FILES_TABLE);
      db.exec(CREATE_EXPIRY_INDEX);
    }
    if (version < 2) {
      db.exec(ADD_SIGNING_MODE);
    }
    db.exec(`PRAGMA user_version = ${SCHEMA_VERSION}`);
    db.exec('COMMIT');
  } catch (error) {
    try {
      db.exec('ROLLBACK');
    } catch {
      // Ignore rollback errors; the original error is more useful.
    }
    throw error;
  }

  return SCHEMA_VERSION;
}

module.exports = {
  SCHEMA_VERSION,
  migrate,
};
