// Preload for the checker run: refuses and counts every fetch and outbound TCP connection (local pipes pass).
const net = require('net'), fs = require('fs');
const hit = what => { if (process.env.BLOCK_LOG) { fs.appendFileSync(process.env.BLOCK_LOG, what + '\n'); } };
const connect = net.Socket.prototype.connect;
globalThis.fetch = async url => { hit(`fetch ${url}`); throw new Error('fetch failed (connect blocked)'); };
net.Socket.prototype.connect = function (...args) {
    const o = Array.isArray(args[0]) ? args[0][0] : args[0];
    if (o && typeof o === 'object' && o.path) { return connect.apply(this, args); }
    hit(`tcp ${JSON.stringify(o)}`);
    process.nextTick(() => this.destroy(new Error('connect blocked')));
    return this;
};
