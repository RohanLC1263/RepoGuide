'use strict';

const { CLOSE_TIMEOUT, EMPTY_BUFFER } = require('./constants');

class Connection {
  constructor(socket) {
    this.socket = socket;
    this.closed = false;
    this.closeTimer = null;
  }

  ping(data) {
    this.send('ping', data || EMPTY_BUFFER);
  }

  send(type, data) {
    this.socket.write({ type, data });
  }

  close() {
    this.send('close', EMPTY_BUFFER);
    this.closeTimer = setTimeout(() => this.terminate(), CLOSE_TIMEOUT);
  }

  terminate() {
    this.closed = true;
    this.socket.destroy();
  }
}

module.exports = Connection;
