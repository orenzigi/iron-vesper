import type { Cmd, PCmd, Setup } from '../sim/world.ts';
export interface Slot { kind: 'human' | 'ai' | 'open'; name: string; color: number; team: number; lvl: number; ready: boolean; on: boolean }
export interface Room { code: string; map: string; host: number; you: number; slots: Slot[] }
type Handler = { room?: (r: Room) => void; start?: (s: Setup, you: number) => void; err?: (m: string) => void; chat?: (from: string, color: number, m: string) => void; wait?: (p: number, on: boolean) => void; left?: (p: number) => void; desync?: () => void; link?: (up: boolean) => void; closed?: (m: string) => void };
/** The part of a WebSocket that Net needs. */
export interface Sock { readyState: number; onopen: (() => void) | null; onmessage: ((e: { data: string }) => void) | null; onclose: (() => void) | null; onerror: ((e?: any) => void) | null; send(m: string): void; close(): void }
declare const __RULES__: string | undefined;
/** Fingerprint of the simulation. Players with different rules cannot share a match. */
const RULES = typeof __RULES__ === 'undefined' ? 'dev' : __RULES__;

/** Connection to a room, through a relay address or a function that connects directly. Reconnects to a running match on its own. */
export class Net {
  ws: Sock | null = null; to: string | ((first: object) => Sock); on: Handler = {}; turns: PCmd[][] = []; next = 0; live = false; private code = ''; private token = ''; private out: Cmd[] = []; private dead = false; private tries = 0;
  constructor(to: string | ((first: object) => Sock)) { this.to = to; }
  /** This window runs the room, so the match ends when it leaves. */
  get hosting() { return typeof this.to !== 'string' && this.isHost; }
  private isHost = false;
  open(first: { t: string; [k: string]: unknown }): Promise<void> {
    const to = this.to, own = typeof to !== 'string'; if (first.t === 'create') this.isHost = true;
    return new Promise((ok, no) => {
      let ws: Sock; try { ws = typeof to === 'string' ? new WebSocket(to) as unknown as Sock : to(first); } catch { no(new Error('That relay address is not valid.')); return; } this.ws = ws; const t = setTimeout(() => { ws.close(); no(new Error(own ? 'The host did not answer. A strict network may be blocking direct connections.' : 'The relay did not answer.')); }, own ? 20000 : 7000);
      ws.onopen = () => { clearTimeout(t); this.tries = 0; ws.send(JSON.stringify({ ...first, v: RULES })); this.on.link?.(true); ok(); };
      ws.onerror = e => { clearTimeout(t); no(new Error(e?.reason ?? 'Could not reach the relay.')); };
      ws.onmessage = e => this.recv(JSON.parse(e.data));
      ws.onclose = () => { if (this.dead || ws !== this.ws) return; if (this.live && this.tries++ < 20) { this.on.link?.(false); setTimeout(() => { if (!this.dead) this.open({ t: 'rejoin', code: this.code, token: this.token, from: this.next }).catch(() => {}); }, 1500); } else if (this.code) this.end(own ? 'The connection to the host was lost.' : 'The connection to the relay was lost.'); };
    });
  }
  private recv(m: any) {
    if (m.t === 'seat') { this.code = m.code; this.token = m.token; } else if (m.t === 'room') this.on.room?.(m); else if (m.t === 'start') { this.live = true; this.next = 0; this.turns = []; this.on.start?.(m.setup, m.you); }
    else if (m.t === 'turn') { if (m.n === this.next) { this.next++; this.turns.push(m.c.map(([p, c]: [number, Cmd]) => ({ p, c }))); } }
    else if (m.t === 'err') { if (m.fatal) this.end(m.m); else this.on.err?.(m.m); } else if (m.t === 'closed') this.end(m.m); else if (m.t === 'chat') this.on.chat?.(m.from, m.color, m.m); else if (m.t === 'wait') this.on.wait?.(m.p, m.on); else if (m.t === 'left') this.on.left?.(m.p); else if (m.t === 'desync') this.on.desync?.();
  }
  private end(m: string) { if (this.dead) return; this.dead = true; this.live = false; this.on.closed?.(m); this.ws?.close(); }
  send(m: object) { if (this.ws?.readyState === 1) this.ws.send(JSON.stringify(m)); }
  cmd(c: Cmd) { this.out.push(c); }
  flush() { if (this.out.length && this.ws?.readyState === 1) { this.send({ t: 'cmds', c: this.out }); this.out = []; } }
  close() { this.dead = true; this.live = false; this.send({ t: 'leave' }); this.ws?.close(); }
}
