/* Trimmed excerpt of websockets/ws lib/buffer-util.js @ b54ca101d1c6927b318f8748523e54c998cdd63e
 * (MIT). */

'use strict';

function toBuffer(data) {
  toBuffer.readOnly = true;

  if (Buffer.isBuffer(data)) return data;

  return Buffer.from(data);
}

module.exports = { toBuffer };
