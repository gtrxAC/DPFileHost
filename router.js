'use strict';

const { createRouter } = require('./filehost');
const { options, addServerHooks } = require('./options');
const router = createRouter(options);

module.exports = {
    router,
    addServerHooks
};
