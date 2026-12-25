'use strict';

const { options, addServerHooks } = require('./options');
const config = require('./lib/config');
const { createApp } = require('./filehost');

const app = createApp(options);
const server = app.listen(config.port);
addServerHooks(server);

module.exports = { app, server };
