// Loaded before anything else in every Node process of the local world
// (NODE_OPTIONS in env.mjs). Two promises:
//   1. no .env file is read, so tora-backend/.env can't add a real key;
//   2. no connection leaves this Mac: anything but localhost is refused and
//      written to the log, whatever library asked for it.
const fs = require('node:fs');
const net = require('node:net');
const dns = require('node:dns');
const Module = require('node:module');

const LOCAL = new Set(['localhost', '127.0.0.1', '::1', '::ffff:127.0.0.1']);
for (const name of ['DATABASE_URL', 'DIRECT_URL']) {
  let host = null;
  try {
    const url = new URL(process.env[name]);
    if (!url.searchParams.has('host')) host = url.hostname.replace(/^\[|\]$/g, ''); // ?host= would win over the address
  } catch { /* missing or unreadable: refused below */ }
  if (!LOCAL.has(host)) { console.error(`local world: ${name} is not on localhost. Stopped.`); process.exit(78); }
}

const load = Module._load;
Module._load = function (request, ...rest) {
  if (request === 'dotenv') return { config: () => ({ parsed: {} }), parse: load.call(this, request, ...rest).parse };
  if (request === 'dotenv/config') return {};
  return load.call(this, request, ...rest);
};

const refuse = (host) => {
  try { fs.appendFileSync(process.env.LOCAL_WORLD_LOG, `${host}\n`); } catch { /* the refusal is what matters */ }
  return Object.assign(new Error(`local world: ${host} is outside this Mac`), { code: 'ECONNREFUSED' });
};
const connect = net.Socket.prototype.connect;
net.Socket.prototype.connect = function (...args) {
  // net.connect() hands over its arguments already normalised: [[options, callback]].
  const [first, second] = Array.isArray(args[0]) ? args[0] : args;
  const isObject = first && typeof first === 'object';
  const unixSocket = isObject ? first.path : typeof first === 'string' && !/^\d+$/.test(first);
  const host = isObject ? first.host : typeof second === 'string' ? second : null;
  if (unixSocket || !host || LOCAL.has(host)) return connect.apply(this, args);
  process.nextTick(() => this.destroy(refuse(host)));
  return this;
};
// Not even the question "where is this host?" goes out.
const lookup = dns.lookup;
dns.lookup = (host, options, callback) => (!host || LOCAL.has(host) || net.isIP(host) ? lookup(host, options, callback)
  : process.nextTick(typeof options === 'function' ? options : callback, refuse(host)));
const askPromise = dns.promises.lookup;
dns.promises.lookup = (host, options) => (!host || LOCAL.has(host) || net.isIP(host) ? askPromise(host, options) : Promise.reject(refuse(host)));
