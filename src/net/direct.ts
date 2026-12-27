import { Peer } from 'peerjs';
import type { DataConnection } from 'peerjs';
import { createHub, randomCode, randomHex } from '../../server/rooms.mjs';
import { desktop } from '../settings.ts';
import type { Sock } from './client.ts';

// Room codes without a server of our own. The host's browser runs the room; the public PeerJS service only introduces players to each other.
const PREFIX = 'iron-vesper-', BEAT = 1500, QUIET = 10000, MAX_MSG = 48 * 1024, MAX_LINKS = 8, FLUSH = 500;
// STUN servers tell each side its public address. The relays that PeerJS lists by default no longer exist, so its own list is replaced.
const OPT = { debug: 0, config: { iceServers: [{ urls: ['stun:stun.l.google.com:19302', 'stun:stun.cloudflare.com:3478'] }] } };
const every = (f: () => void, ms: number): (() => void) => {
  if (desktop) { const t = setInterval(f, ms); return () => clearInterval(t); } // the app never slows its timers
  const w = new Worker(new URL('./beat.ts', import.meta.url), { type: 'module' }); w.onmessage = f; w.postMessage(ms); return () => w.terminate();
};
const reason = (type: string) => type === 'peer-unavailable' ? 'No room has that code.' : type === 'browser-incompatible' ? 'This browser does not support direct connections.' : ['network', 'server-error', 'socket-error', 'socket-closed', 'disconnected'].includes(type) ? 'Could not reach the matchmaking service. Check your internet connection.' : 'Could not connect to the host. A strict network may be blocking direct connections.';
const blank = (): Sock => ({ readyState: 0, onopen: null, onmessage: null, onclose: null, onerror: null, send() {}, close() {} });

/** A data channel that behaves like a WebSocket and notices when the other side goes silent. */
function link(c: DataConnection): Sock {
  const s = blank(); let heard = 0, stop = () => {};
  const done = () => { if (s.readyState === 3) return; s.readyState = 3; stop(); setTimeout(() => c.close(), FLUSH); s.onclose?.(); }; // closing at once would lose the last messages
  c.on('open', () => { if (s.readyState) return; s.readyState = 1; heard = performance.now(); stop = every(() => { if (performance.now() - heard > QUIET) done(); else c.send('.'); }, BEAT); s.onopen?.(); });
  c.on('data', d => { heard = performance.now(); if (typeof d === 'string' && d !== '.' && s.readyState === 1) s.onmessage?.({ data: d }); }); c.on('close', done); c.on('error', done);
  s.send = m => { if (s.readyState === 1) c.send(m); }; s.close = done; return s;
}

/** Open a room in this window. The returned socket is the host's own seat in it. */
function hostRoom(): Sock {
  const s = blank(), links = new Set<Sock>(); let peer!: Peer, hub: ReturnType<typeof createHub> | null = null, tries = 0, shut = false, live = false;
  const mine = { readyState: 1, send: (m: string) => { if (m.startsWith('{"t":"start"')) live = true; queueMicrotask(() => s.onmessage?.({ data: m })); }, close() {} }; let seat: { message(m: string): void } | null = null;
  const accept = (c: DataConnection) => {
    const l = link(c); if (links.size >= MAX_LINKS) { l.close(); return; } links.add(l); let client: { message(m: string): void; closed(): void } | null = null; const slow = setTimeout(() => l.close(), 30000);
    l.onopen = () => { clearTimeout(slow); client = hub!.attach(l); }; l.onclose = () => { clearTimeout(slow); links.delete(l); client?.closed(); };
    l.onmessage = e => { try { if (e.data.length > MAX_MSG) throw 0; client!.message(e.data); } catch { l.close(); } };
  };
  const start = () => {
    const code = randomCode(), p = peer = new Peer(PREFIX + code, OPT);
    p.on('open', () => { if (hub || shut) return; hub = createHub({ every, makeCode: () => code, maxRooms: 1 }); seat = hub.attach(mine); s.readyState = 1; s.onopen?.(); });
    p.on('connection', c => { if (hub) accept(c); else c.close(); });
    p.on('disconnected', () => setTimeout(() => { if (!shut && hub && !p.destroyed && p.disconnected) p.reconnect(); }, 2000)); // players may need it to find their way back
    p.on('error', e => { if (hub || shut) return; p.destroy(); if (e.type === 'unavailable-id' && tries++ < 5) start(); else { shut = true; s.readyState = 3; s.onerror?.({ reason: reason(e.type) }); s.onclose?.(); } });
  };
  const bye = () => { hub?.end(live ? 'The host left, so the match has ended.' : 'The host closed the room.'); };
  s.send = m => seat?.message(m); s.close = () => { if (shut) return; shut = true; s.readyState = 3; removeEventListener('pagehide', bye); bye(); setTimeout(() => peer.destroy(), FLUSH); };
  addEventListener('pagehide', bye); start(); return s;
}
function joinRoom(code: string): Sock {
  const s = blank(), p = new Peer(`${PREFIX}guest-${randomHex(8)}`, OPT); let l: Sock | null = null;
  const fail = (why: string) => { if (s.readyState === 3) return; const was = s.readyState; s.readyState = 3; setTimeout(() => p.destroy(), FLUSH); if (!was) s.onerror?.({ reason: why }); s.onclose?.(); };
  p.on('open', () => { if (l || s.readyState) return; l = link(p.connect(PREFIX + code, { serialization: 'raw', reliable: true })); l.onopen = () => { s.readyState = 1; s.onopen?.(); }; l.onmessage = e => s.onmessage?.(e); l.onclose = () => fail(reason('')); });
  p.on('error', e => { if (s.readyState === 0) fail(reason(e.type)); });
  s.send = m => l?.send(m); s.close = () => { l?.close(); fail(reason('')); }; return s;
}
export const direct = (first: any): Sock => first.t === 'create' ? hostRoom() : joinRoom(first.code);
