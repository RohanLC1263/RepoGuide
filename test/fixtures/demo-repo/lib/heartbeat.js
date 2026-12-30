'use strict';

const { HEARTBEAT_INTERVAL } = require('./constants');

function startHeartbeat(connection) {
  return setInterval(() => connection.ping(), HEARTBEAT_INTERVAL);
}

module.exports = { startHeartbeat };
