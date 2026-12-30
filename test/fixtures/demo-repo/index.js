'use strict';

const Connection = require('./lib/connection');
const { startHeartbeat } = require('./lib/heartbeat');

module.exports = { Connection, startHeartbeat };
