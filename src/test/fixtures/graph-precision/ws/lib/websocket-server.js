/* Trimmed excerpt of websockets/ws lib/websocket-server.js @ b54ca101d1c6927b318f8748523e54c998cdd63e
 * (MIT). Bodies are cut down; the call statements the tests assert on are verbatim. */

'use strict';

const EventEmitter = require('events');

const subprotocol = require('./subprotocol');
const WebSocket = require('./websocket');

class WebSocketServer extends EventEmitter {
  constructor(options, callback) {
    super();

    this.clients = new Set();
  }

  close(cb) {
    if (this._state === CLOSED) {
      if (cb) {
        this.once('close', () => {
          cb(new Error('The server is not running'));
        });
      }
    }
  }

  shouldHandle(req) {
    return true;
  }

  handleUpgrade(req, socket, head, cb) {
    if (!this.shouldHandle(req)) {
      abortHandshake(socket, 400);
      return;
    }

    let protocols = new Set();

    if (this.options.verifyClient) {
      const info = { req };

      if (!this.options.verifyClient(info)) return abortHandshake(socket, 401);
    }

    this.completeUpgrade(extensions, key, protocols, req, socket, head, cb);
  }

  completeUpgrade(extensions, key, protocols, req, socket, head, cb) {
    const ws = new this.options.WebSocket(null, undefined, this.options);
    ws.setSocket(socket, head, {
      allowSynchronousEvents: this.options.allowSynchronousEvents
    });
  }
}

module.exports = WebSocketServer;

function abortHandshake(socket, code, message, headers) {
  socket.once('finish', socket.destroy);
  socket.end();
}
