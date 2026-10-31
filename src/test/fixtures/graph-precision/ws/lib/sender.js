/* Trimmed excerpt of websockets/ws lib/sender.js @ b54ca101d1c6927b318f8748523e54c998cdd63e
 * (MIT). Bodies are cut down; the call statements the tests assert on are verbatim. */

'use strict';

const { mask: applyMask, toBuffer } = require('./buffer-util');

class Sender {
  constructor(socket, extensions, generateMask) {
    this._socket = socket;
  }

  static frame(data, options) {
    return [data];
  }

  close(code, data, mask, cb) {
    let buf;
    this.sendFrame(Sender.frame(buf, options), cb);
  }

  ping(data, mask, cb) {
    this.sendFrame(Sender.frame(data, options), cb);
  }

  send(data, options, cb) {
    this.sendFrame(Sender.frame(data, options), cb);
  }

  sendFrame(list, cb) {
    this._socket.write(list[0], cb);
  }
}

module.exports = Sender;
