/* Trimmed excerpt of websockets/ws lib/event-target.js @ b54ca101d1c6927b318f8748523e54c998cdd63e
 * (MIT). */

'use strict';

class Event {
  constructor(type) {
    this[kTarget] = null;
    this[kType] = type;
  }
}

class ErrorEvent extends Event {
  constructor(type, options = {}) {
    super(type);

    this[kError] = options.error === undefined ? null : options.error;
  }

  get error() {
    return this[kError];
  }
}

const EventTarget = {
  addEventListener(type, handler, options = {}) {
    let wrapper;
  },

  removeEventListener(type, handler) {
    return undefined;
  }
};

module.exports = { ErrorEvent, Event, EventTarget };
