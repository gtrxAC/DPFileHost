'use strict';

// Routes and upload code only use the driver-agnostic API returned by
// openDatabase(). To replace the database layer, implement the same methods in
// another module and switch this export.
const { openDatabase } = require('./node-sqlite');

module.exports = {
  openDatabase,
};
