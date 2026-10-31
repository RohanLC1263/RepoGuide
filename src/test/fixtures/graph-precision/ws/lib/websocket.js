/* Trimmed excerpt of websockets/ws lib/websocket.js @ b54ca101d1c6927b318f8748523e54c998cdd63e
 * (MIT). Bodies are cut down; the call statements the tests assert on are verbatim.
 * Used by the graph-precision regression tests (ledger #93/#94). */

'use strict';

const EventEmitter = require('events');

const Sender = require('./sender');
const {
  EventTarget: { addEventListener, removeEventListener }
} = require('./event-target');
const { toBuffer } = require('./buffer-util');

class WebSocket extends EventEmitter {
  constructor(address, protocols, options) {
    super();

    this._sender = null;
    this._socket = null;
  }

  setSocket(socket, head, options) {
    const sender = new Sender(socket, this._extensions, options.generateMask);

    this._sender = sender;
    this._socket = socket;
  }

  close(code, data) {
    this._sender.close(code, data, !this._isServer, (err) => {
      if (err) return;

      this._closeFrameSent = true;
    });

    this._readyState = WebSocket.CLOSING;
    setCloseTimer(this);
  }

  pause() {
    this._paused = true;
    this._socket.pause();
  }

  ping(data, mask, cb) {
    if (mask === undefined) mask = !this._isServer;
    this._sender.ping(data || EMPTY_BUFFER, mask, cb);
  }

  send(data, options, cb) {
    if (this.readyState === WebSocket.CONNECTING) {
      throw new Error('WebSocket is not open: readyState 0 (CONNECTING)');
    }

    if (this.readyState !== WebSocket.OPEN) {
      sendAfterClose(this, data, cb);
      return;
    }

    const opts = {
      binary: typeof data !== 'string',
      mask: !this._isServer,
      compress: true,
      fin: true,
      ...options
    };

    this._sender.send(data || EMPTY_BUFFER, opts, cb);
  }
}

['open', 'error', 'close', 'message'].forEach((method) => {
  Object.defineProperty(WebSocket.prototype, `on${method}`, {
    enumerable: true,
    set(handler) {
      this.addEventListener(method, handler, {
        [kForOnEventAttribute]: true
      });
    }
  });
});

WebSocket.prototype.addEventListener = addEventListener;
WebSocket.prototype.removeEventListener = removeEventListener;

module.exports = WebSocket;

function initAsClient(websocket, address, protocols, options) {
  const opts = { ...options };

  websocket.setSocket(socket, head, {
    allowSynchronousEvents: opts.allowSynchronousEvents,
    generateMask: opts.generateMask
  });
}

function sendAfterClose(websocket, data, cb) {
  if (data) {
    const length = isBlob(data) ? data.size : toBuffer(data).length;
    if (websocket._socket) websocket._sender._bufferedBytes += length;
  }
}

function senderOnError(err) {
  const websocket = this[kWebSocket];

  if (websocket.readyState === WebSocket.CLOSED) return;
  if (websocket.readyState === WebSocket.OPEN) {
    websocket._readyState = WebSocket.CLOSING;
    setCloseTimer(websocket);
  }

  this._socket.end();
}

function setCloseTimer(websocket) {
  websocket._closeTimer = setTimeout(
    websocket._socket.destroy.bind(websocket._socket),
    websocket._closeTimeout
  );
}
