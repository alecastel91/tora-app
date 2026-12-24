// A complete TORA on this Mac: its own Postgres, backend, app and stand-ins for
// the outside services. Nothing of it touches dev, beta or prod (see guard.cjs).
//   node world.mjs run <command...>   fresh world, run the command, stop it all
//   node world.mjs up                 fresh world, stays up until Ctrl-C
//   node world.mjs reset              forget the prepared database and app build
// The database is prepared once (schema + seed) and copied for each run; it is
// prepared again by itself when the schema or the seed changes.
import { spawn, spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { API_URL, APP, APP_URL, BACKEND, DATA, FAKES_URL, HERE, PASSWORD, PORTS, appEnv, serverEnv } from './env.mjs';

const PG = ['/opt/homebrew/opt/postgresql@17/bin', '/usr/local/opt/postgresql@17/bin'].find((p) => fs.existsSync(p));
const PGDATA = path.join(DATA, 'pgdata');
const DIST = path.join(DATA, 'dist');
const servers = [];
const [mode, ...command] = process.argv.slice(2);

const fail = (text) => { throw new Error(text); };
const must = (what, cmd, args, options = {}) => {
  const r = spawnSync(cmd, args, { encoding: 'utf8', ...options });
  if (r.status !== 0) fail(`${what} failed\n${r.error || ''}${r.stdout || ''}${r.stderr || ''}`);
  return r.stdout;
};
const pg = (tool, ...args) => must(tool, path.join(PG, tool), ['-h', 'localhost', '-p', String(PORTS.pg), '-U', 'tora', ...args]);
const portBusy = (port) => new Promise((resolve) => {
  const s = net.connect(port, 'localhost', () => { s.destroy(); resolve(true); }).on('error', () => resolve(false));
});
const serve = (name, cmd, args, options) => {
  const log = fs.openSync(path.join(DATA, `${name}.log`), 'w');
  const child = spawn(cmd, args, { stdio: ['ignore', log, log], ...options });
  child.name = name;
  servers.push(child);
};
const ready = async (name, url) => {
  for (let i = 0; i < 300; i++) {
    const dead = servers.find((s) => s.exitCode !== null);
    if (dead) fail(`${dead.name} stopped while starting: see ${path.join(DATA, `${dead.name}.log`)}`);
    if (await fetch(url).then((r) => r.ok, () => false)) return;
    await new Promise((r) => setTimeout(r, 100));
  }
  fail(`${name} did not answer: see ${path.join(DATA, `${name}.log`)}`);
};
const hashOf = (...files) => files.reduce((h, f) => h.update(fs.readFileSync(f)), crypto.createHash('sha1')).digest('hex').slice(0, 10);

async function start() {
  if (!PG) fail('Postgres 17 is missing: brew install postgresql@17');
  for (const [name, port] of Object.entries(PORTS)) if (await portBusy(port)) fail(`port ${port} (${name}) is taken: is another local world running?`);
  fs.mkdirSync(DATA, { recursive: true });
  fs.writeFileSync(path.join(DATA, 'blocked.log'), '');
  if (!fs.existsSync(path.join(PGDATA, 'PG_VERSION'))) {
    fs.rmSync(PGDATA, { recursive: true, force: true });
    must('initdb', path.join(PG, 'initdb'), ['-D', PGDATA, '-U', 'tora', '--auth=trust', '-E', 'UTF8', '--locale=C']);
  }
  // Durability is off: this data can always be made again.
  serve('postgres', path.join(PG, 'postgres'), ['-D', PGDATA, '-p', String(PORTS.pg), '-c', 'listen_addresses=localhost', '-c', 'unix_socket_directories=', '-c', 'fsync=off', '-c', 'full_page_writes=off', '-c', 'synchronous_commit=off'], { env: { LC_ALL: 'C' } });
  for (let i = 0; spawnSync(path.join(PG, 'pg_isready'), ['-h', 'localhost', '-p', String(PORTS.pg)]).status !== 0; i++) {
    if (i > 100 || servers[0].exitCode !== null) fail(`postgres did not start: see ${path.join(DATA, 'postgres.log')}`);
    await new Promise((r) => setTimeout(r, 100));
  }

  // The seed counts its dates from today, so the prepared copy is also per day.
  const prepared = `ready_${hashOf(path.join(BACKEND, 'prisma/schema.prisma'), path.join(HERE, 'seed.cjs'))}_${new Date().toISOString().slice(0, 10).replace(/-/g, '')}`;
  const existing = pg('psql', '-d', 'postgres', '-Atc', 'select datname from pg_database').split('\n');
  if (!existing.includes(prepared)) {
    console.log('local world: preparing the database (schema + seed)');
    for (const old of existing.filter((d) => /^(ready|making)_/.test(d))) pg('dropdb', old);
    // Built under another name, so an interrupted run never leaves half a database behind.
    const making = prepared.replace('ready', 'making');
    pg('createdb', making);
    const env = serverEnv(making);
    must('prisma generate', 'npx', ['prisma', 'generate'], { cwd: BACKEND, env });
    must('prisma db push', 'npx', ['prisma', 'db', 'push'], { cwd: BACKEND, env });
    must('seed', process.execPath, [path.join(HERE, 'seed.cjs'), PASSWORD], { cwd: BACKEND, env });
    pg('psql', '-d', 'postgres', '-c', `alter database ${making} rename to ${prepared}`);
  }
  pg('dropdb', '--if-exists', 'tora');
  pg('createdb', '-T', prepared, 'tora');

  serve('fakes', process.execPath, [path.join(HERE, 'fakes.mjs')], { env: { PATH: process.env.PATH } });
  serve('backend', process.execPath, ['src/server.js'], { cwd: BACKEND, env: serverEnv() });
  // The app as it ships (a production build), not the dev server.
  if (!process.env.LOCAL_WORLD_KEEP_BUILD || !fs.existsSync(DIST)) {
    await new Promise((resolve, reject) => {
      const log = path.join(DATA, 'build.log');
      const out = fs.openSync(log, 'w');
      spawn('npx', ['vite', 'build', '--outDir', DIST, '--emptyOutDir'], { cwd: APP, env: appEnv, stdio: ['ignore', out, out] })
        .on('exit', (code) => (code === 0 ? resolve() : reject(new Error(`the app does not build: see ${log}`))));
    });
  }
  serve('app', process.execPath, [path.join(APP, 'node_modules/vite/bin/vite.js'), 'preview', '--outDir', DIST, '--host', 'localhost', '--port', String(PORTS.app), '--strictPort'], { cwd: APP, env: appEnv });
  await Promise.all([ready('fakes', `${FAKES_URL}/outbox`), ready('backend', `${API_URL}/health`), ready('app', APP_URL)]);
  provesOffline();
}

// The promise the whole thing rests on, checked on every start: a process with
// the servers' environment can't reach the outside and has no real key.
function provesOffline() {
  const probe = `require('dotenv').config();
    const keys = ['STRIPE_SECRET_KEY','ANTHROPIC_API_KEY','DEEPL_API_KEY','VAPID_PRIVATE_KEY','EXPO_ACCESS_TOKEN','SENTRY_DSN'].filter((k) => process.env[k]);
    if (keys.length || process.env.RESEND_API_KEY !== 're_local') { console.error('real keys present: ' + keys); process.exit(1); }
    fetch('https://example.com').then(() => process.exit(1), (e) => process.exit(/outside this Mac/.test(e.cause && e.cause.message) ? 0 : 1));`;
  must('the offline check', process.execPath, ['-e', probe], { cwd: BACKEND, env: { ...serverEnv(), LOCAL_WORLD_LOG: '/dev/null' } });
}

let stopping = null;
const stop = () => (stopping ||= Promise.all(servers.map((s) => new Promise((resolve) => {
  if (s.exitCode !== null || s.signalCode) { resolve(); return; }
  s.on('exit', resolve);
  s.kill(s.name === 'postgres' ? 'SIGINT' : 'SIGTERM'); // SIGINT: Postgres closes its sessions and leaves
  setTimeout(() => s.kill('SIGKILL'), 8000).unref();
}))));
for (const [signal, code] of [['SIGINT', 130], ['SIGTERM', 143]]) process.on(signal, () => stop().then(() => process.exit(code)));

if (mode === 'reset') {
  if (await portBusy(PORTS.pg)) { console.error('a local world is running: stop it first'); process.exit(1); }
  fs.rmSync(DATA, { recursive: true, force: true });
  process.exit(0);
}
if (mode !== 'up' && !(mode === 'run' && command.length)) { console.error('usage: world.mjs run <command...> | up | reset'); process.exit(2); }
let code = 1;
try {
  await start();
  if (mode === 'up') { console.log(`local world up: ${APP_URL} (password ${PASSWORD}). Ctrl-C stops it`); await new Promise(() => {}); }
  code = await new Promise((resolve) => {
    const child = spawn(command[0], command.slice(1), { stdio: 'inherit', env: { ...process.env, TORA_LOCAL_WORLD: '1' } });
    child.on('error', (e) => { console.error(e.message); resolve(1); });
    child.on('exit', (c, signal) => resolve(signal ? 1 : c));
  });
  const outside = [...new Set(fs.readFileSync(path.join(DATA, 'blocked.log'), 'utf8').split('\n').filter(Boolean))];
  console.log(`local world: outside hosts the backend asked for, all refused: ${outside.join(', ') || 'none'}`);
} catch (e) { console.error(e.message); }
await stop();
process.exit(code);
