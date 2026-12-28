// Stand-ins for the outside services the backend and the app talk to:
//   Resend    POST /emails              kept in memory, read back at GET /outbox?to=
//   Supabase  /storage/v1/*             files in memory
//   Supabase  /realtime/v1/*            relays broadcasts between open screens
import http from 'node:http';
import { createRequire } from 'node:module';
import path from 'node:path';
import { BACKEND, PORTS } from './env.mjs';

const { WebSocketServer } = createRequire(path.join(BACKEND, 'package.json'))('ws');
const files = new Map(); // 'bucket/path' -> { type, body }
const outbox = [];
const sockets = new Map(); // socket -> Map(topic -> join ref)

const broadcast = (topic, payload, except) => {
  for (const [ws, topics] of sockets) {
    if (ws !== except && topics.has(topic)) ws.send(JSON.stringify([topics.get(topic), null, topic, 'broadcast', payload]));
  }
};

const server = http.createServer(async (req, res) => {
  const chunks = [];
  for await (const c of req) chunks.push(c);
  const body = Buffer.concat(chunks);
  const url = new URL(req.url, 'http://localhost');
  const json = (data, status = 200) => { res.writeHead(status, { 'content-type': 'application/json', 'access-control-allow-origin': '*', 'access-control-allow-headers': '*' }); res.end(JSON.stringify(data)); };
  const data = () => { try { return JSON.parse(body.toString() || '{}'); } catch { return {}; } };
  if (req.method === 'OPTIONS') return json({});

  if (url.pathname === '/outbox') return json(outbox.filter((m) => [].concat(m.to).includes(url.searchParams.get('to'))));
  if (url.pathname.startsWith('/emails')) {
    for (const mail of [].concat(data())) outbox.push(mail);
    return json({ id: `local-${outbox.length}`, data: [] });
  }
  if (url.pathname.endsWith('/api/broadcast')) {
    // Only on private topics: the plain names are still sent for older phone apps, and the web app must not need them.
    for (const m of (data().messages || []).filter((x) => x.topic.startsWith('live-'))) broadcast(`realtime:${m.topic}`, { type: 'broadcast', event: m.event, payload: m.payload });
    return json({}, 202);
  }

  const storage = url.pathname.match(/^\/storage\/v1\/(object|bucket)\/?(.*)$/);
  if (!storage) return json({ error: `local world has no ${req.method} ${url.pathname}` }, 404);
  if (storage[1] === 'bucket' && !storage[2] && req.method === 'GET') return json(['avatars', 'contracts'].map((name) => ({ id: name, name, public: name === 'avatars' })));
  if (storage[1] === 'bucket') return json({ id: storage[2], name: storage[2], public: true, allowed_mime_types: null });
  const [, action, rest] = storage[2].match(/^(?:(sign|list|public|authenticated|info)\/)?(.*)$/);
  const key = decodeURIComponent(rest);
  // The path goes back decoded: the client encodes it again itself.
  if (action === 'sign') return files.has(key) ? json({ signedURL: `/object/public/${key}?token=local` }) : json({ error: 'not_found', message: 'Object not found' }, 404);
  if (action === 'list') {
    const prefix = `${key}/${data().prefix || ''}`.replace(/\/*$/, '/');
    return json([...files.keys()].filter((k) => k.startsWith(prefix)).map((k) => ({ name: k.slice(prefix.length), id: k })));
  }
  if (req.method === 'DELETE') { for (const p of data().prefixes || []) files.delete(`${key}/${p}`); return json([]); }
  if (req.method === 'POST' || req.method === 'PUT') { files.set(key, { type: req.headers['content-type'], body }); return json({ Key: key, Id: key }); }
  const file = files.get(key);
  if (!file) return json({ error: 'not_found', message: 'Object not found' }, 404);
  res.writeHead(200, { 'content-type': file.type || 'application/octet-stream', 'access-control-allow-origin': '*' });
  return res.end(file.body);
});

// Realtime, protocol 2: [join ref, ref, topic, event, payload].
new WebSocketServer({ server }).on('connection', (ws) => {
  const topics = new Map();
  sockets.set(ws, topics);
  ws.on('close', () => sockets.delete(ws));
  ws.on('message', (raw) => {
    let message; try { message = JSON.parse(raw); } catch { return; }
    const [joinRef, ref, topic, event, payload] = Array.isArray(message) ? message : [message.join_ref, message.ref, message.topic, message.event, message.payload];
    if (event === 'broadcast') { broadcast(topic, payload, ws); return; }
    if (event === 'phx_join') topics.set(topic, joinRef);
    if (event === 'phx_leave') topics.delete(topic);
    ws.send(JSON.stringify([joinRef, ref, topic, 'phx_reply', { status: 'ok', response: { postgres_changes: [] } }]));
  });
});
server.listen(PORTS.fakes, '127.0.0.1');
