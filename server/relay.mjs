// Room-code relay. It only orders and forwards commands; every player runs the same simulation.
// Run alone:  node server/relay.mjs   (PORT, default 8787)
import { WebSocketServer } from 'ws';
import { createServer } from 'node:http';
import { randomInt, randomBytes } from 'node:crypto';
import { pathToFileURL } from 'node:url';

const TURN_MS = 100, GRACE_MS = 45000, MAX_ROOMS = 500, MAX_MSG = 48 * 1024, MAX_CMDS = 40;
const MAPS = { cinder: 2, scar: 2, graves: 4 };
const isMap = v => typeof v === 'string' && Object.hasOwn(MAPS, v);
const LETTERS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const text = (v, n, d) => (typeof v === 'string' ? v.replace(/[\u0000-\u001f<>]/g, '').trim().slice(0, n) : '') || d;
const int = (v, lo, hi, d) => (Number.isInteger(v) && v >= lo && v <= hi ? v : d);

export function startRelay(port = 8787, host = '0.0.0.0') {
  const rooms = new Map();
  const http = createServer((q, r) => { r.writeHead(200, { 'content-type': 'text/plain' }); r.end('Iron Vesper relay\n'); });
  const wss = new WebSocketServer({ server: http, maxPayload: MAX_MSG, perMessageDeflate: false });
  const send = (ws, m) => { if (ws && ws.readyState === 1) ws.send(typeof m === 'string' ? m : JSON.stringify(m)); };
  const all = (room, m) => { const s = JSON.stringify(m); for (const p of room.slots) if (p.ws) send(p.ws, s); };
  const pub = r => ({ t: 'room', code: r.code, map: r.map, host: r.slots.findIndex(s => s.kind === 'human' && s.token === r.host), slots: r.slots.map(s => ({ kind: s.kind, name: s.name, color: s.color, team: s.team, lvl: s.lvl, ready: s.ready, on: !!s.ws })) });
  const share = r => r.slots.forEach((s, i) => { if (s.ws) send(s.ws, { ...pub(r), you: i }); });
  const open = i => ({ kind: 'open', name: '', color: i, team: i, lvl: 2, ready: false, ws: null, token: '' });
  const seat = (r, ws, name) => {
    const i = r.slots.findIndex(s => s.kind === 'open'); if (i < 0) return -1; const used = new Set(r.slots.filter(s => s.kind === 'human' || s.kind === 'ai').map(s => s.color)); let c = 0; while (used.has(c)) c++;
    const token = randomBytes(12).toString('hex'); r.slots[i] = { ...open(i), kind: 'human', name, color: c, ws, token }; ws.room = r; ws.token = token; send(ws, { t: 'seat', code: r.code, token }); return i;
  };
  const close = r => { clearInterval(r.timer); rooms.delete(r.code); };
  const inject = (r, p, c) => r.pending.push([p, c]);
  const quit = (ws, explicit) => {
    const r = ws.room; if (!r) return; ws.room = null; const i = r.slots.findIndex(s => s.ws === ws); if (i < 0) return; const s = r.slots[i]; s.ws = null;
    if (!r.live) {
      r.slots[i] = open(i); const next = r.slots.find(x => x.kind === 'human'); if (!next) return close(r); if (r.host === ws.token) r.host = next.token; share(r); return;
    }
    if (explicit) { s.gone = true; inject(r, r.index[i], { k: 'surrender' }); all(r, { t: 'left', p: r.index[i] }); } else { s.lostAt = Date.now(); all(r, { t: 'wait', p: r.index[i], on: true }); }
    if (!r.slots.some(x => x.ws)) r.emptyAt = Date.now();
  };
  const turn = r => {
    const now = Date.now(); if (!r.slots.some(s => s.ws)) { if (now - r.emptyAt > GRACE_MS) close(r); return; }
    for (let i = 0; i < r.slots.length; i++) { const s = r.slots[i]; if (s.kind === 'human' && !s.ws && !s.gone) { if (now - s.lostAt < GRACE_MS) return; s.gone = true; inject(r, r.index[i], { k: 'surrender' }); all(r, { t: 'left', p: r.index[i] }); } }
    const c = r.pending; r.pending = []; for (const s of r.slots) s.sent = 0; r.log.push(c); all(r, { t: 'turn', n: r.log.length - 1, c });
  };
  const start = r => {
    const seats = r.slots.map((s, i) => [s, i]).filter(([s]) => s.kind === 'human' || s.kind === 'ai'); if (seats.length < 2 || new Set(seats.map(([s]) => s.team)).size < 2 || seats.some(([s]) => s.kind === 'human' && !s.ready && s.token !== r.host)) return false;
    r.live = true; r.index = r.slots.map((_, i) => seats.findIndex(([, j]) => j === i)); r.log = []; r.pending = []; r.sums = new Map();
    r.setup = { map: r.map, seed: randomInt(1, 2 ** 31), players: seats.map(([s]) => ({ name: s.name, team: s.team, color: s.color, ai: s.kind === 'ai' ? s.lvl : 0 })) };
    r.slots.forEach((s, i) => { if (s.ws) send(s.ws, { t: 'start', setup: r.setup, you: r.index[i] }); }); r.timer = setInterval(turn, TURN_MS, r); return true;
  };
  wss.on('connection', ws => {
    ws.alive = true; ws.on('pong', () => { ws.alive = true; }); ws.on('error', () => {}); ws.on('close', () => quit(ws, false));
    const handle = raw => {
      let m; try { m = JSON.parse(raw); } catch { return; } if (!m || typeof m !== 'object') return; const r = ws.room, me = r ? r.slots.findIndex(s => s.ws === ws) : -1;
      if (m.t === 'create' && !r) {
        if (rooms.size >= MAX_ROOMS) return send(ws, { t: 'err', m: 'The relay is full. Try again shortly.' });
        let code; do code = Array.from({ length: 5 }, () => LETTERS[randomInt(LETTERS.length)]).join(''); while (rooms.has(code));
        const map = isMap(m.map) ? m.map : 'cinder', room = { code, map, slots: Array.from({ length: MAPS[map] }, (_, i) => open(i)), host: '', live: false, pending: [], log: [] }; rooms.set(code, room); seat(room, ws, text(m.name, 18, 'Commander')); room.host = ws.token; share(room);
      } else if (m.t === 'join' && !r) {
        const room = rooms.get(text(m.code, 5, '').toUpperCase()); if (!room) return send(ws, { t: 'err', m: 'No room has that code.' }); if (room.live) return send(ws, { t: 'err', m: 'That match has already started.' });
        if (seat(room, ws, text(m.name, 18, 'Commander')) < 0) return send(ws, { t: 'err', m: 'That room is full.' }); share(room);
      } else if (m.t === 'rejoin' && !r) {
        const room = rooms.get(text(m.code, 5, '')), i = room && room.live ? room.slots.findIndex(s => s.token && s.token === m.token && !s.gone) : -1; if (i < 0) return send(ws, { t: 'err', m: 'That match is over.', fatal: true });
        const s = room.slots[i]; if (s.ws) { s.ws.room = null; s.ws.close(); } s.ws = ws; ws.room = room; ws.token = s.token; const from = int(m.from, 0, room.log.length, 0); for (let n = from; n < room.log.length; n++) send(ws, { t: 'turn', n, c: room.log[n] }); all(room, { t: 'wait', p: room.index[i], on: false });
      } else if (!r || me < 0) return;
      else if (m.t === 'leave') quit(ws, true);
      else if (m.t === 'chat') { const s = text(m.m, 200, ''); if (s) all(r, { t: 'chat', from: r.slots[me].name, color: r.slots[me].color, m: s }); }
      else if (!r.live) {
        const host = ws.token === r.host, s = r.slots[me];
        if (m.t === 'ready') s.ready = !!m.v; else if (m.t === 'color') { const c = int(m.v, 0, 5, s.color); if (!r.slots.some(x => x !== s && (x.kind === 'human' || x.kind === 'ai') && x.color === c)) s.color = c; } else if (m.t === 'team') s.team = int(m.v, 0, 3, s.team);
        else if (m.t === 'map' && host && isMap(m.v)) { const k = MAPS[m.v], keep = r.slots.filter(x => x.kind === 'human'); if (keep.length <= k) { r.map = m.v; const ais = r.slots.filter(x => x.kind === 'ai'); r.slots = [...keep, ...ais].slice(0, k); while (r.slots.length < k) r.slots.push(open(r.slots.length)); } }
        else if (m.t === 'slot' && host) { const i = int(m.i, 0, r.slots.length - 1, -1), x = r.slots[i]; if (x && x.kind !== 'human') { const used = new Set(r.slots.filter(y => y !== x && (y.kind === 'human' || y.kind === 'ai')).map(y => y.color)); let c = 0; while (used.has(c)) c++; r.slots[i] = m.kind === 'ai' ? { ...open(i), kind: 'ai', name: 'Computer', lvl: int(m.lvl, 1, 4, 2), color: c, team: int(m.team, 0, 3, x.team), ready: true } : open(i); } }
        else if (m.t === 'start' && host) { if (start(r)) return; send(ws, { t: 'err', m: 'Everyone must be ready, on at least two teams.' }); }
        share(r);
      } else if (m.t === 'cmds' && Array.isArray(m.c)) { const s = r.slots[me]; for (const c of m.c) if (c && typeof c === 'object' && (s.sent = (s.sent ?? 0) + 1) <= MAX_CMDS) inject(r, r.index[me], c); }
      else if (m.t === 'sum' && Number.isInteger(m.n)) { const k = r.sums.get(m.n); if (k === undefined) { r.sums.set(m.n, m.v); if (r.sums.size > 40) r.sums.delete(r.sums.keys().next().value); } else if (k !== m.v) all(r, { t: 'desync', n: m.n }); }
    };
    ws.on('message', raw => { try { handle(raw); } catch (e) { console.error('dropped a client after a bad message:', e.message); ws.terminate(); } });
  });
  const beat = setInterval(() => { for (const ws of wss.clients) { if (!ws.alive) { ws.terminate(); continue; } ws.alive = false; ws.ping(); } }, 10000);
  return new Promise((ok, no) => { http.once('error', no); http.listen(port, host, () => ok({ port: http.address().port, rooms, stop: () => { clearInterval(beat); for (const r of rooms.values()) clearInterval(r.timer); for (const c of wss.clients) c.terminate(); wss.close(); return new Promise(d => http.close(d)); } })); });
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) { const p = Number(process.env.PORT) || 8787; startRelay(p).then(r => console.log(`Iron Vesper relay listening on port ${r.port}`)); }
