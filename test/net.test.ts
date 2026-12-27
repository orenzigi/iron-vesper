import test from 'node:test';
import assert from 'node:assert/strict';
import WebSocket from 'ws';
import { World } from '../src/sim/world.ts';
// @ts-ignore plain JS module
import { startRelay } from '../server/relay.mjs';
// @ts-ignore plain JS module
import { createHub } from '../server/rooms.mjs';

class Peer { // a headless player speaking the real protocol
  ws!: WebSocket; w!: World; you = -1; room: any; seat: any; msgs: any[] = []; next = 0; sums = new Map<number, number>();
  async open(port: number, first: object) { this.ws = new WebSocket(`ws://127.0.0.1:${port}`); await new Promise(r => this.ws.once('open', r)); this.ws.on('message', d => this.recv(JSON.parse(String(d)))); this.send(first); }
  send(m: object) { this.ws.send(JSON.stringify(m)); }
  recv(m: any) { this.msgs.push(m.t); if (m.t === 'seat') this.seat = m; if (m.t === 'room') this.room = m; if (m.t === 'err') this.msgs.push(m.m); if (m.t === 'start') { this.w = new World(m.setup); this.you = m.you; } if (m.t === 'turn' && m.n === this.next) { this.next++; this.w.tick(m.c.map(([p, c]: any) => ({ p, c }))); this.w.tick([]); this.sums.set(m.n, this.w.sum()); } }
}
const wait = async (f: () => unknown, ms = 5000) => { const t = Date.now(); while (!f()) { if (Date.now() - t > ms) throw new Error('timeout: ' + f); await new Promise(r => setTimeout(r, 15)); } };

test('two players join by code, play in sync, drop, rejoin and finish', async () => {
  const r = await startRelay(0, '127.0.0.1'), a = new Peer(), b = new Peer(), c = new Peer();
  try {
    await a.open(r.port, { t: 'create', name: 'Ann<b>', map: 'cinder' }); await wait(() => a.room); assert.match(a.room.code, /^[A-Z2-9]{5}$/); assert.equal(a.room.slots[0].name, 'Annb');
    await b.open(r.port, { t: 'join', name: 'Bo', code: a.room.code.toLowerCase() }); await wait(() => b.room?.slots[1].kind === 'human'); a.send({ t: 'start' }); await wait(() => a.msgs.includes('err')); b.send({ t: 'ready', v: true }); await wait(() => a.room.slots[1].ready); 
    await c.open(r.port, { t: 'join', name: 'Cy', code: a.room.code }); await wait(() => c.msgs.includes('That room is full.')); a.send({ t: 'start' }); await wait(() => a.w && b.w);
    const mine = (p: Peer) => p.w.units.filter(u => u.owner === p.you).map(u => u.id); a.send({ t: 'cmds', c: [{ k: 'order', ids: mine(a), t: 'move', x: 40, y: 40 }] }); b.send({ t: 'cmds', c: [{ k: 'order', ids: mine(b), t: 'move', x: 90, y: 90 }, { k: 'order', ids: mine(a), t: 'stop' }] });
    await wait(() => a.next > 15 && b.next > 15); for (let i = 0; i < 15; i++) assert.equal(a.sums.get(i), b.sums.get(i), 'turn ' + i); assert.equal(a.w.units.find(u => u.owner === a.you)!.orders[0]?.t, 'move', "b cannot stop a's units");
    // drop and come back
    const seat = b.seat, from = b.next; b.ws.terminate(); await wait(() => a.msgs.includes('wait')); const held = a.next; await new Promise(r => setTimeout(r, 400)); assert.ok(a.next - held <= 1, 'clock pauses for a dropped player');
    const old = b.ws; void old; await b.open(r.port, { t: 'rejoin', code: seat.code, token: seat.token, from }); await wait(() => b.next > from + 8 && a.next > from + 8); assert.equal(a.sums.get(from + 5), b.sums.get(from + 5));
    b.send({ t: 'leave' }); await wait(() => a.w.winner >= 0); assert.equal(a.w.winner, a.w.players[a.you].team);
  } finally { for (const p of [a, b, c]) p.ws?.terminate(); await r.stop(); }
});
test('relay survives junk', async () => {
  const r = await startRelay(0, '127.0.0.1'); const p = new Peer(); try { await p.open(r.port, { t: 'join', code: { a: 1 } }); for (const m of ['{', '[]', 'null', '{"t":"start"}', '{"t":"slot","i":-1}', '{"t":"rejoin","code":5,"token":null}']) p.ws.send(m); p.send({ t: 'create', name: 5, map: '__proto__' }); await wait(() => p.room); for (const m of ['{"t":"slot","i":9,"kind":"ai"}', '{"t":"map","v":"constructor"}', '{"t":"cmds","c":5}', '{"t":"sum","n":1}']) p.ws.send(m); p.send({ t: 'slot', i: 1, kind: 'ai', lvl: 3 }); await wait(() => p.room.slots[1].kind === 'ai'); assert.equal(p.room.map, 'cinder'); p.send({ t: 'start' }); await wait(() => p.next > 3); } finally { p.ws.terminate(); await r.stop(); }
});
test('a room hosted by a player: fixed code, one room, version check, and an ending when the host leaves', async () => {
  const hub = createHub({ makeCode: () => 'ABCDE', maxRooms: 1 }); const seat = () => { const got: any[] = [], c = hub.attach({ readyState: 1, send: (m: string) => got.push(JSON.parse(m)), close() {} }); return { got, say: (m: object) => c.message(JSON.stringify(m)), has: (t: string) => got.filter(m => m.t === t), closed: c.closed }; };
  const a = seat(), b = seat(), c = seat(); a.say({ t: 'create', name: 'Ann', map: 'cinder', v: 'r1' }); assert.equal(a.has('room')[0].code, 'ABCDE');
  c.say({ t: 'create', name: 'Cy', v: 'r1' }); assert.equal(c.has('room').length, 0, 'guests cannot open rooms'); c.say({ t: 'join', code: 'ABCDE', v: 'r2' }); assert.match(c.has('err').at(-1).m, /different version/);
  b.say({ t: 'join', code: 'abcde', name: 'Bo', v: 'r1' }); b.say({ t: 'ready', v: true }); a.say({ t: 'start' }); assert.equal(b.has('start').length, 1); await wait(() => b.has('turn').length > 2);
  a.say({ t: 'leave' }); hub.end('bye'); const w = new World(b.has('start')[0].setup); for (const t of b.has('turn')) { w.tick(t.c.map(([p, k]: any) => ({ p, c: k }))); w.tick([]); } assert.equal(w.winner, w.players[b.has('start')[0].you].team, 'the last turn carries the surrender'); assert.equal(b.has('closed')[0].m, 'bye'); assert.equal(b.got.at(-1).t, 'closed'); assert.equal(hub.rooms.size, 0);
});
