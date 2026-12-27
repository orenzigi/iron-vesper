// Room-code relay for players who cannot connect directly. The rooms themselves live in rooms.mjs.
// Run alone:  node server/relay.mjs   (PORT, default 8787)
import { WebSocketServer } from 'ws';
import { createServer } from 'node:http';
import { pathToFileURL } from 'node:url';
import { createHub } from './rooms.mjs';

const MAX_MSG = 48 * 1024;

export function startRelay(port = 8787, host = '0.0.0.0') {
  const hub = createHub();
  const http = createServer((q, r) => { r.writeHead(200, { 'content-type': 'text/plain' }); r.end('Iron Vesper relay\n'); });
  const wss = new WebSocketServer({ server: http, maxPayload: MAX_MSG, perMessageDeflate: false });
  wss.on('connection', ws => {
    const client = hub.attach(ws); ws.alive = true; ws.on('pong', () => { ws.alive = true; }); ws.on('error', () => {}); ws.on('close', client.closed);
    ws.on('message', raw => { try { client.message(raw); } catch (e) { console.error('dropped a client after a bad message:', e.message); ws.terminate(); } });
  });
  const beat = setInterval(() => { for (const ws of wss.clients) { if (!ws.alive) { ws.terminate(); continue; } ws.alive = false; ws.ping(); } }, 10000);
  return new Promise((ok, no) => { http.once('error', no); http.listen(port, host, () => ok({ port: http.address().port, rooms: hub.rooms, stop: () => { clearInterval(beat); for (const r of hub.rooms.values()) r.stop?.(); for (const c of wss.clients) c.terminate(); wss.close(); return new Promise(d => http.close(d)); } })); });
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) { const p = Number(process.env.PORT) || 8787; startRelay(p).then(r => console.log(`Iron Vesper relay listening on port ${r.port}`)); }
