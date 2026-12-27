// Deterministic simulation. Rules: no wall clock, no Math.random, no trigonometry, iterate in insertion order.
import { DEFS, RESEARCH, TPS, SUPPLY_MAX, CARRY_ALLOY, CARRY_FLUX, GATHER_TICKS_ALLOY, GATHER_TICKS_FLUX, SCAN_CD, SCAN_TIME, SCAN_R, QUEUE_MAX, RALLY_MAX, STANCE_TICKS } from './data.ts';
import type { Def, Weapon, Tag } from './data.ts';
import { buildMap } from './map.ts';
import type { MapData } from './map.ts';
import { Nav } from './path.ts';
import { AI } from './ai.ts';

export type OrderKind = 'move' | 'amove' | 'attack' | 'gather' | 'return' | 'build' | 'construct' | 'repair' | 'hold' | 'patrol' | 'follow' | 'stop';
export interface Order { t: OrderKind; x: number; y: number; id: number; b?: string; gc?: number; px?: number; py?: number }
export type Cmd =
  | { k: 'order'; ids: number[]; t: OrderKind; x?: number; y?: number; id?: number; b?: string; q?: boolean }
  | { k: 'train'; ids: number[]; u: string }
  | { k: 'research'; id: number; r: string }
  | { k: 'cancel'; id: number; i: number }
  | { k: 'rally'; ids: number[]; x: number; y: number; id?: number; q?: boolean }
  | { k: 'stance'; ids: number[]; on: boolean }
  | { k: 'scrap'; id: number }
  | { k: 'overdrive'; ids: number[] }
  | { k: 'scan'; x: number; y: number }
  | { k: 'surrender' };
export interface PCmd { p: number; c: Cmd }

export interface Ent {
  id: number; d: Def; kind: 0 | 1 | 2; owner: number; // 0 unit, 1 building, 2 resource
  x: number; y: number; px: number; py: number; r: number; hp: number; dead: boolean; born: number;
  vx: number; vy: number; fx: number; fy: number;
  orders: Order[]; tgt: number; cd: number; hx: number; hy: number; hurt: number; by: number;
  wx: number; wy: number; wt: number; wg: number; lx: number; ly: number; stuck: number; moving: boolean;
  carry: number; ckind: 0 | 1; wait: number; work: boolean; last: number; boost: number; healing: number;
  cx: number; cy: number; s: number; prog: number; hands: number; queue: { k: string; t: number }[]; qp: number;
  rally: { x: number; y: number; id: number }[]; sword: boolean; // sword: melee stance
  amt: number; miner: number; lock: number; vent: number;
}
export interface Shot { id: number; x: number; y: number; px: number; py: number; tx: number; ty: number; sx: number; sy: number; tgt: number; w: Weapon; dmg: number; owner: number; src: number; air: boolean; dist: number }
export interface Player {
  id: number; name: string; team: number; color: number; ai: number; alloy: number; flux: number; tier: number;
  ups: Record<string, number>; pending: Record<string, boolean>; used: number; cap: number; alive: boolean; scanAt: number; noHq: number;
  stats: { trained: number; killed: number; lost: number; razed: number; mined: number; value: number };
}
export interface Ghost { id: number; d: Def; x: number; y: number; cx: number; cy: number; owner: number }
export interface Ev { t: string; x: number; y: number; p?: number; id?: number; tid?: number; d?: string; fx?: string; tx?: number; ty?: number; air?: boolean; tair?: boolean; s?: string; r?: number }
export interface Setup { map: string; seed: number; players: { name: string; team: number; color: number; ai: number }[] }

const RES_DEF: Record<string, Def> = {
  alloy: { ...DEFS.hab, id: 'alloy', name: 'Alloy Deposit', desc: 'Engineers mine Alloy here.', size: 2, radius: 1, hp: 1, tags: [], trains: [], research: [], gives: 0 },
  vent: { ...DEFS.hab, id: 'vent', name: 'Flux Vent', desc: 'Build an Extractor here to gather Flux.', size: 3, radius: 1.5, hp: 1, tags: [], trains: [], research: [], gives: 0 },
};
const HC = 4; // spatial hash cell size

export class World {
  map: MapData; nav: Nav; n: number; tickN = 0; rs: number; nextId = 1;
  ents = new Map<number, Ent>(); units: Ent[] = []; blds: Ent[] = []; res: Ent[] = []; shots: Shot[] = [];
  players: Player[] = []; vis: Uint8Array[] = []; ghosts: Map<number, Ghost>[] = []; ais: (AI | null)[] = [];
  events: Ev[] = []; winner = -1; scans: { x: number; y: number; p: number; until: number }[] = [];
  height: Float32Array; private hn: number; private head: Int32Array; private nxt = new Int32Array(1024);
  private qb: Ent[] = []; private wp = { x: 0, y: 0 }; private discs: Int16Array[] = [];

  constructor(s: Setup) {
    this.map = buildMap(s.map); this.n = this.map.n; this.rs = (s.seed >>> 0) || 1;
    this.nav = new Nav(this.n, this.map.h);
    const n = this.n, V = n + 1, h = this.map.h; this.height = new Float32Array(n * n);
    for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) this.height[y * n + x] = (h[y * V + x] + h[y * V + x + 1] + h[(y + 1) * V + x] + h[(y + 1) * V + x + 1]) / 4;
    this.hn = Math.ceil(n / HC); this.head = new Int32Array(this.hn * this.hn * 2);
    for (const a of this.map.alloy) this.addRes('alloy', a.x, a.y, a.amt);
    for (const a of this.map.vents) this.addRes('vent', a.x, a.y, 2250);
    // seeded spawn assignment
    const spots = this.map.starts.map((_, i) => i);
    for (let i = spots.length - 1; i > 0; i--) { const j = this.rand(i + 1); [spots[i], spots[j]] = [spots[j], spots[i]]; }
    s.players.forEach((p, i) => {
      this.players.push({ id: i, name: p.name, team: p.team, color: p.color, ai: p.ai, alloy: 50, flux: 0, tier: 1, ups: {}, pending: {}, used: 0, cap: 0, alive: true, scanAt: 0, noHq: 0,
        stats: { trained: 0, killed: 0, lost: 0, razed: 0, mined: 0, value: 0 } });
      this.vis.push(new Uint8Array(n * n)); this.ghosts.push(new Map());
      this.ais.push(p.ai > 0 ? new AI(this, i, p.ai) : null);
      const st = this.map.starts[spots[i]], hq = this.addBuilding('hq', i, st.x - 2.5, st.y - 2.5, true);
      const near = this.res.filter(r => r.d.id === 'alloy' && this.d2(r, hq) < 144);
      for (let k = 0; k < 10; k++) {
        // line up on the mineral side so every start is equally quick
        let ax = 0, ay = 0; for (const r of near) { ax += r.x - st.x; ay += r.y - st.y; } const L = Math.sqrt(ax * ax + ay * ay) || 1; ax /= L; ay /= L;
        const side = (k % 5 - 2) * 0.9, out = k < 5 ? 3.9 : 4.7, u = this.addUnit('engineer', i, st.x + ax * out - ay * side, st.y + ay * out + ax * side);
        u.orders = [this.ord('gather', { id: near[k % near.length].id })];
      }
    });
    this.supply(); this.look();
  }
  rand(k: number) { let x = this.rs; x ^= x << 13; x ^= x >>> 17; x ^= x << 5; this.rs = x >>> 0; return this.rs % k; }
  ord(t: OrderKind, o: Partial<Order> = {}): Order { return { t, x: 0, y: 0, id: 0, ...o }; }
  d2(a: { x: number; y: number }, b: { x: number; y: number }) { const x = a.x - b.x, y = a.y - b.y; return x * x + y * y; }
  h(x: number, y: number) { return this.height[this.nav.cell(x, y)]; }
  ally(a: number, b: number) { return a === b || (a >= 0 && b >= 0 && this.players[a].team === this.players[b].team); }

  private make(d: Def, kind: 0 | 1 | 2, owner: number, x: number, y: number): Ent {
    const e: Ent = { id: this.nextId++, d, kind, owner, x, y, px: x, py: y, r: d.radius, hp: d.hp, dead: false, born: this.tickN, vx: 0, vy: 0, fx: 0, fy: 1,
      orders: [], tgt: 0, cd: 0, hx: x, hy: y, hurt: -999, by: 0, wx: x, wy: y, wt: 0, wg: -1, lx: x, ly: y, stuck: 0, moving: false,
      carry: 0, ckind: 0, wait: 0, work: false, last: 0, boost: 0, healing: 0, cx: 0, cy: 0, s: d.size, prog: 1, hands: 0, queue: [], qp: 0,
      rally: [], sword: false, amt: 0, miner: 0, lock: -9, vent: 0 };
    this.ents.set(e.id, e); return e;
  }
  addRes(id: string, x: number, y: number, amt: number) {
    const e = this.make(RES_DEF[id], 2, -1, x, y); e.cx = Math.round(x - e.s / 2); e.cy = Math.round(y - e.s / 2); e.amt = amt;
    this.nav.setRect(e.cx, e.cy, e.s, 2); this.res.push(e); return e;
  }
  addUnit(id: string, owner: number, x: number, y: number) {
    const e = this.make(DEFS[id], 0, owner, x, y); this.units.push(e); return e;
  }
  addBuilding(id: string, owner: number, cx: number, cy: number, done = false) {
    const d = DEFS[id], e = this.make(d, 1, owner, cx + d.size / 2, cy + d.size / 2);
    e.cx = cx; e.cy = cy; e.prog = done ? 1 : 0; e.hp = done ? d.hp : d.hp * 0.1;
    if (id === 'extractor') { const v = this.res.find(r => r.d.id === 'vent' && r.cx === cx && r.cy === cy); if (v) { e.vent = v.id; v.vent = e.id; } }
    this.nav.setRect(cx, cy, d.size, 2); this.blds.push(e); return e;
  }

  /** Distance from a point to the edge of an entity. */
  edge(x: number, y: number, e: Ent) {
    if (e.kind === 0) { const dx = x - e.x, dy = y - e.y; return Math.sqrt(dx * dx + dy * dy) - e.r; }
    const hs = e.s / 2, dx = Math.max(0, Math.abs(x - e.x) - hs), dy = Math.max(0, Math.abs(y - e.y) - hs);
    return Math.sqrt(dx * dx + dy * dy);
  }
  visible(p: number, e: Ent) {
    const v = this.vis[p]; if (!v) return true;
    if (e.kind === 0) return v[this.nav.cell(e.x, e.y)] === 2;
    const n = this.n;
    for (let j = 0; j < e.s; j += Math.max(1, e.s - 1)) for (let i = 0; i < e.s; i += Math.max(1, e.s - 1)) if (v[(e.cy + j) * n + e.cx + i] === 2) return true;
    return v[this.nav.cell(e.x, e.y)] === 2;
  }

  // ---------- commands ----------
  canPlace(p: number, id: string, cx: number, cy: number): boolean {
    const d = DEFS[id], n = this.n, s = d?.size; if (!s || d.kind !== 'building') return false;
    if (cx < 3 || cy < 3 || cx + s > n - 3 || cy + s > n - 3 || cx !== Math.floor(cx) || cy !== Math.floor(cy)) return false;
    if (this.vis[p][this.nav.cell(cx + s / 2, cy + s / 2)] === 0) return false;
    if (id === 'extractor') return this.res.some(r => r.d.id === 'vent' && r.cx === cx && r.cy === cy && !r.vent);
    const h0 = this.height[cy * n + cx];
    for (let y = cy; y < cy + s; y++) for (let x = cx; x < cx + s; x++) if (this.nav.block[y * n + x] || Math.abs(this.height[y * n + x] - h0) > 0.05) return false;
    if (id === 'hq') for (const r of this.res) if (r.cx < cx + s + 2 && r.cx + r.s > cx - 2 && r.cy < cy + s + 2 && r.cy + r.s > cy - 2) return false;
    return true;
  }
  hasReq(p: number, req?: string) { return !req || this.blds.some(b => b.owner === p && b.d.id === req && b.prog >= 1); }
  /** Reason something cannot be made, or '' when allowed (ignores cost). */
  lockReason(p: number, id: string): string {
    const pl = this.players[p], d = DEFS[id];
    if (d) return pl.tier < d.tier ? `Requires Tier ${'I'.repeat(d.tier)}` : !this.hasReq(p, d.req) ? `Requires ${DEFS[d.req!].name}` : '';
    const r = RESEARCH[id], L = r.levels[pl.ups[id] ?? 0]; if (!L) return 'Complete';
    if (pl.pending[id]) return 'In progress';
    if (id === 'tier3' && pl.tier < 2) return 'Requires Tier II';
    return pl.tier < L.tier ? `Requires Tier ${'I'.repeat(L.tier)}` : !this.hasReq(p, L.req) ? `Requires ${DEFS[L.req!].name}` : '';
  }
  cost(p: number, id: string): { alloy: number; flux: number; time: number } {
    return DEFS[id] ?? RESEARCH[id].levels[this.players[p].ups[id] ?? 0] ?? { alloy: 0, flux: 0, time: 1 };
  }
  private pay(p: number, c: { alloy: number; flux: number }, x: number, y: number): boolean {
    const pl = this.players[p];
    if (pl.alloy < c.alloy) { this.ev({ t: 'deny', p, x, y, s: 'Not enough Alloy' }); return false; }
    if (pl.flux < c.flux) { this.ev({ t: 'deny', p, x, y, s: 'Not enough Flux' }); return false; }
    pl.alloy -= c.alloy; pl.flux -= c.flux; return true;
  }
  ev(e: Ev) { this.events.push(e); }

  exec(p: number, c: Cmd) {
    const pl = this.players[p]; if (!pl || !pl.alive || !c || typeof c !== 'object') return;
    const num = (v: unknown) => typeof v === 'number' && Number.isFinite(v);
    const own = (ids: unknown, kind: number) => {
      const out: Ent[] = [], seen = new Set<number>(); if (!Array.isArray(ids)) return out;
      for (const id of ids.slice(0, 400)) { const e = this.ents.get(id); if (e && !e.dead && e.owner === p && e.kind === kind && !seen.has(id)) { seen.add(id); out.push(e); } }
      return out;
    };
    const clamp = (v: number) => Math.max(2.5, Math.min(this.n - 2.5, v));
    if (c.k === 'order') {
      const us = own(c.ids, 0); if (!us.length) return;
      const t = c.t, x = num(c.x) ? clamp(c.x!) : 0, y = num(c.y) ? clamp(c.y!) : 0, tg = c.id ? this.ents.get(c.id) : undefined;
      const push = (u: Ent, o: Order) => {
        if (c.q && u.orders.length && u.orders[u.orders.length - 1].t !== 'hold') { if (u.orders.length < 24) u.orders.push(o); }
        else { u.orders = [o]; u.tgt = 0; u.wait = 0; u.stuck = 0; u.wt = 0; }
      };
      if (t === 'stop') { for (const u of us) { u.orders = []; u.tgt = 0; this.guard(u); } return; }
      if (t === 'hold') { for (const u of us) { u.orders = [this.ord('hold')]; u.tgt = 0; } return; }
      if (t === 'build') {
        const w = us.filter(u => u.d.worker); if (!w.length || !c.b || !DEFS[c.b] || DEFS[c.b].kind !== 'building' || this.lockReason(p, c.b)) return;
        // send the best placed worker: idle or carrying nothing first, then nearest
        const s = DEFS[c.b].size, X = Math.floor(c.x ?? 0), Y = Math.floor(c.y ?? 0); let b = w[0], bs = Infinity;
        for (const u of w) { const v = Math.sqrt((u.x - X) ** 2 + (u.y - Y) ** 2) + (c.q ? u.orders.length * 12 : 0); if (v < bs) { bs = v; b = u; } }
        push(b, this.ord('build', { x: X + s / 2, y: Y + s / 2, b: c.b, px: X, py: Y })); return;
      }
      if (t === 'move' || t === 'amove' || t === 'patrol') {
        if (!num(c.x) || !num(c.y)) return;
        const slots = this.formation(us, x, y), gc = this.nav.cell(x, y);
        us.forEach((u, i) => push(u, this.ord(t, { x: slots[i * 2], y: slots[i * 2 + 1], gc, px: u.x, py: u.y }))); return;
      }
      if (t === 'return') { for (const u of us) if (u.d.worker && u.carry) push(u, this.ord('return')); return; }
      if (!tg || tg.dead) return;
      for (const u of us) {
        if (t === 'attack') { if (!this.ally(p, tg.owner) && tg.kind !== 2) push(u, this.weapon(u, tg) ? this.ord('attack', { id: tg.id, x: tg.x, y: tg.y }) : this.ord('move', { x: tg.x, y: tg.y })); }
        else if (t === 'gather') { if (u.d.worker && (tg.d.id === 'alloy' || (tg.d.id === 'extractor' && tg.owner === p))) push(u, this.ord('gather', { id: tg.id })); }
        else if (t === 'repair' || t === 'construct') {
          if (u.d.worker && this.ally(p, tg.owner) && u !== tg && (tg.d.tags.includes('mech') || tg.kind === 1)) push(u, this.ord(tg.kind === 1 && tg.prog < 1 ? 'construct' : 'repair', { id: tg.id }));
        } else if (t === 'follow' && u !== tg && this.ally(p, tg.owner)) push(u, this.ord('follow', { id: tg.id }));
      }
    } else if (c.k === 'train') {
      const d = DEFS[c.u]; if (!d || d.kind !== 'unit') return;
      const bs = own(c.ids, 1).filter(b => b.prog >= 1 && b.d.trains.includes(c.u) && b.queue.length < QUEUE_MAX);
      if (!bs.length || this.lockReason(p, c.u)) return;
      bs.sort((a, b) => a.queue.length - b.queue.length || a.id - b.id);
      if (this.pay(p, d, bs[0].x, bs[0].y)) bs[0].queue.push({ k: c.u, t: d.time * TPS });
    } else if (c.k === 'research') {
      const b = own([c.id], 1)[0]; if (!b || b.prog < 1 || !b.d.research.includes(c.r) || b.queue.length >= QUEUE_MAX || this.lockReason(p, c.r)) return;
      const L = RESEARCH[c.r].levels[pl.ups[c.r] ?? 0];
      if (this.pay(p, L, b.x, b.y)) { pl.pending[c.r] = true; b.queue.push({ k: c.r, t: L.time * TPS }); }
    } else if (c.k === 'cancel') {
      const b = own([c.id], 1)[0]; if (!b || !num(c.i)) return; const q = b.queue[c.i]; if (!q) return;
      const k = this.cost(p, q.k); pl.alloy += k.alloy; pl.flux += k.flux; delete pl.pending[q.k]; b.queue.splice(c.i, 1); if (c.i === 0) b.qp = 0;
    } else if (c.k === 'rally') {
      if (!num(c.x) || !num(c.y)) return;
      for (const b of own(c.ids, 1)) if (b.d.trains.length) {
        if (c.id === b.id) { b.rally = []; continue; } // rallying a structure to itself clears it
        const r = { x: clamp(c.x), y: clamp(c.y), id: c.id && this.ents.has(c.id) ? c.id : 0 };
        if (c.q && b.rally.length) { if (b.rally.length < RALLY_MAX) b.rally.push(r); } else b.rally = [r];
      }
    } else if (c.k === 'stance') {
      const on = c.on === true;
      for (const u of own(c.ids, 0)) if (u.d.charge && u.sword !== on) {
        u.sword = on; u.tgt = 0; u.cd = Math.max(u.cd, STANCE_TICKS); this.ev({ t: 'stance', x: u.x, y: u.y, id: u.id, p });
      }
    } else if (c.k === 'scrap') {
      const b = own([c.id], 1)[0]; if (!b) return;
      const f = b.prog < 1 ? 0.75 : 0.4; pl.alloy += Math.floor(b.d.alloy * f); pl.flux += Math.floor(b.d.flux * f);
      for (const q of b.queue) { const k = this.cost(p, q.k); pl.alloy += k.alloy; pl.flux += k.flux; delete pl.pending[q.k]; }
      this.remove(b); this.ev({ t: 'death', x: b.x, y: b.y, id: b.id, d: b.d.id, p, s: 'scrap' });
    } else if (c.k === 'overdrive') {
      if (!pl.ups.overdrive) return;
      for (const u of own(c.ids, 0)) if ((u.d.id === 'trooper' || u.d.id === 'breacher') && u.hp > 12 && u.boost < 20) { u.hp -= 10; u.boost = 8 * TPS; this.ev({ t: 'boost', x: u.x, y: u.y, id: u.id, p }); }
    } else if (c.k === 'scan') {
      if (!num(c.x) || !num(c.y) || pl.tier < 2 || this.tickN < pl.scanAt || !this.hasReq(p, 'hq')) return;
      pl.scanAt = this.tickN + SCAN_CD * TPS; const x = clamp(c.x), y = clamp(c.y);
      this.scans.push({ x, y, p, until: this.tickN + SCAN_TIME * TPS }); this.ev({ t: 'scan', x, y, p });
    } else if (c.k === 'surrender') this.eliminate(p);
  }
  /** Ranks: short range in front, long range behind, lined up across the direction of travel. */
  private formation(us: Ent[], x: number, y: number): number[] {
    const k = us.length, out = new Array(k * 2); if (k === 1) { out[0] = x; out[1] = y; return out; }
    let mx = 0, my = 0, r = 0; for (const u of us) { mx += u.x; my += u.y; r += u.r; } mx /= k; my /= k; r /= k;
    let dx = x - mx, dy = y - my; const L = Math.sqrt(dx * dx + dy * dy); if (L > 0.5) { dx /= L; dy /= L; } else { dx = 0; dy = 1; }
    const sp = r * 2 + 0.35, cols = Math.ceil(Math.sqrt(k * 1.7)), rows = Math.ceil(k / cols);
    const rng = (u: Ent) => u.sword ? 0 : u.d.weapons.length ? u.d.weapons[0].range : 9;
    const idx = us.map((_, i) => i).sort((a, b) => rng(us[a]) - rng(us[b]) || us[a].id - us[b].id);
    const h0 = this.h(x, y);
    for (let q = 0; q < rows; q++) {
      const row = idx.slice(q * cols, q * cols + cols).sort((a, b) => (us[a].x * -dy + us[a].y * dx) - (us[b].x * -dy + us[b].y * dx) || us[a].id - us[b].id);
      row.forEach((i, j) => {
        const s = (j - (row.length - 1) / 2) * sp, f = ((rows - 1) / 2 - q) * sp; let X = x - dy * s + dx * f, Y = y + dx * s + dy * f;
        const c = this.nav.cell(X, Y);
        if (!us[i].d.air && (!this.nav.open(c, us[i].d.large) || Math.abs(this.height[c] - h0) > 1)) { X = x; Y = y; }
        out[i * 2] = Math.max(2, Math.min(this.n - 2, X)); out[i * 2 + 1] = Math.max(2, Math.min(this.n - 2, Y));
      });
    }
    return out;
  }

  // ---------- tick ----------
  tick(cmds: PCmd[]) {
    this.events.length = 0; this.tickN++; this.nav.tick = this.tickN; this.nav.budget = 3;
    this.hash();
    for (const c of cmds) this.exec(c.p, c.c);
    for (const a of this.ais) if (a && this.winner < 0) a.think();
    for (const u of this.units) if (!u.dead) { u.px = u.x; u.py = u.y; this.unit(u); }
    for (const b of this.blds) if (!b.dead) this.building(b);
    this.separate(); this.fly(); this.sweep();
    if (this.tickN % 4 === 0) this.look();
    if (this.tickN % 10 === 0) this.judge();
  }
  private supply() {
    for (const p of this.players) { p.used = 0; p.cap = 0; }
    for (const u of this.units) if (!u.dead) this.players[u.owner].used += u.d.supply;
    for (const b of this.blds) if (!b.dead && b.prog >= 1) {
      this.players[b.owner].cap += b.d.gives;
      if (b.qp > 0 && b.queue[0] && DEFS[b.queue[0].k]) this.players[b.owner].used += DEFS[b.queue[0].k].supply; // units in production hold their supply
    }
    for (const p of this.players) p.cap = Math.min(SUPPLY_MAX, p.cap);
  }
  private sweep() {
    let d = false; for (const u of this.units) if (u.dead) { d = true; break; }
    if (d) this.units = this.units.filter(u => !u.dead);
    if (this.blds.some(b => b.dead)) this.blds = this.blds.filter(b => !b.dead);
    if (this.res.some(b => b.dead)) this.res = this.res.filter(b => !b.dead);
    this.supply();
  }
  private hash() {
    this.head.fill(-1); const hn = this.hn, H = hn * hn;
    if (this.nxt.length < this.units.length) this.nxt = new Int32Array(this.units.length * 2);
    for (let i = 0; i < this.units.length; i++) {
      const u = this.units[i], c = Math.min(hn - 1, (u.y / HC) | 0) * hn + Math.min(hn - 1, (u.x / HC) | 0) + (u.d.air ? H : 0);
      this.nxt[i] = this.head[c]; this.head[c] = i;
    }
  }
  /** Units with centres in the square around (x,y). layer: 1 ground, 2 air, 3 both. */
  near(x: number, y: number, r: number, layer: number, out: Ent[]): Ent[] {
    out.length = 0; const hn = this.hn, H = hn * hn;
    const x0 = Math.max(0, ((x - r) / HC) | 0), x1 = Math.min(hn - 1, ((x + r) / HC) | 0), y0 = Math.max(0, ((y - r) / HC) | 0), y1 = Math.min(hn - 1, ((y + r) / HC) | 0);
    for (let l = 0; l < 2; l++) if (layer & (1 << l)) for (let j = y0; j <= y1; j++) for (let i = x0; i <= x1; i++)
      for (let k = this.head[l * H + j * hn + i]; k >= 0; k = this.nxt[k]) { const u = this.units[k]; if (!u.dead) out.push(u); }
    return out;
  }

  weapon(u: Ent, t: Ent): Weapon | null {
    const a = t.kind === 0 && t.d.air; if (u.sword) return a ? null : u.d.charge!; for (const w of u.d.weapons) if (w.hits === 'b' || (w.hits === 'a') === a) return w; return null;
  }
  /** Swords are for infantry against infantry; everything else gets shot. */
  private blade(u: Ent, t: Ent): Weapon | null { return u.d.melee && t.kind === 0 && !t.d.air && t.d.tags.includes('bio') ? u.d.melee : null; }
  range(u: Ent, w: Weapon) { return w.range + (u.d.id === 'lancer' && w === u.d.weapons[0] ? this.players[u.owner].ups.optics ?? 0 : 0); }
  private kindUp(u: Ent): 'inf' | 'veh' { return u.d.tags.includes('bio') ? 'inf' : 'veh'; }
  /** Smart targeting: threats first, then favourable matchups, then distance. */
  private acquire(u: Ent, reach: number): Ent | null {
    let best: Ent | null = null, bs = Infinity; if (!u.d.weapons.length) return null;
    let layer = 0; if (u.sword) layer = 1; else for (const w of u.d.weapons) layer |= w.hits === 'b' ? 3 : w.hits === 'a' ? 2 : 1;
    const v = this.vis[u.owner], nav = this.nav;
    for (const t of this.near(u.x, u.y, reach + 1.5, layer, this.qb)) {
      if (this.ally(u.owner, t.owner)) continue;
      const w = this.weapon(u, t)!, d = this.edge(u.x, u.y, t) - u.r; if (d > reach || (w.min && d < w.min) || v[nav.cell(t.x, t.y)] !== 2) continue;
      let s = d + (t.d.weapons.length && !t.d.worker ? 0 : t.d.heal ? 1 : 12);
      if (w.bonus) for (const k of t.d.tags) if (w.bonus[k]) s -= 2;
      s += t.hp / t.d.hp; if (t.id === u.tgt) s -= 1.5;
      if (s < bs) { bs = s; best = t; }
    }
    if ((!best || bs > 9) && layer & 1) for (const t of this.blds) {
      if (t.dead || this.ally(u.owner, t.owner)) continue;
      const w = this.weapon(u, t)!, d = this.edge(u.x, u.y, t) - u.r; if (d > reach || (w.min && d < w.min) || !this.visible(u.owner, t)) continue;
      const s = d + (t.d.weapons.length && t.prog >= 1 ? 1 : 20); if (s < bs) { bs = s; best = t; }
    }
    return best;
  }
  private fire(u: Ent, t: Ent, w: Weapon) {
    u.cd = Math.round(w.cd * TPS / (u.boost > 0 ? 1.5 : 1));
    const up = u.kind === 0 ? (this.players[u.owner].ups[this.kindUp(u) + 'w'] ?? 0) * w.up : 0;
    this.ev({ t: 'fire', x: u.x, y: u.y, id: u.id, tid: t.id, tx: t.x, ty: t.y, fx: w.fx, d: u.d.id, p: u.owner, air: u.d.air, tair: t.kind === 0 && t.d.air });
    if (w.speed) this.shots.push({ id: this.nextId++, x: u.x, y: u.y, px: u.x, py: u.y, sx: u.x, sy: u.y, tx: t.x, ty: t.y, tgt: w.ground ? 0 : t.id, w, dmg: w.dmg + up, owner: u.owner, src: u.id, air: t.kind === 0 && t.d.air, dist: Math.max(0.1, Math.sqrt(this.d2(u, t))) });
    else this.hit(w, w.dmg + up, u.owner, u.id, t, t.x, t.y, t.kind === 0 && t.d.air);
  }
  private hit(w: Weapon, dmg: number, owner: number, src: number, t: Ent | null, x: number, y: number, air: boolean) {
    if (t && !t.dead) this.damage(t, dmg, w, owner, src);
    if (w.splash) {
      const near = this.near(x, y, w.splash + 1.5, air ? 2 : 1, []);
      for (const e of near) if (e !== t && !this.ally(owner, e.owner)) { const d = this.edge(x, y, e); if (d < w.splash) this.damage(e, dmg * (d < w.splash * 0.4 ? 1 : 0.5), w, owner, src); }
      if (!air) for (const e of this.blds) if (e !== t && !e.dead && !this.ally(owner, e.owner)) { const d = this.edge(x, y, e); if (d < w.splash) this.damage(e, dmg * (d < w.splash * 0.4 ? 1 : 0.5), w, owner, src); }
    }
  }
  private damage(t: Ent, base: number, w: Weapon, owner: number, src: number) {
    let b = 0; if (w.bonus) for (const k of t.d.tags) b += w.bonus[k as Tag] ?? 0;
    const arm = t.d.armor + (t.kind === 0 ? this.players[t.owner].ups[this.kindUp(t) + 'a'] ?? 0 : 0);
    t.hp -= Math.max(1, base + b * (base / (w.dmg || 1)) - arm);
    if (this.tickN - t.hurt > 160 || t.kind === 1 && this.tickN - t.hurt > 100) this.ev({ t: 'alert', x: t.x, y: t.y, p: t.owner, id: t.id, d: t.d.id });
    t.hurt = this.tickN; t.by = src;
    if (t.hp <= 0) {
      const k = this.players[owner].stats, l = this.players[t.owner].stats;
      if (t.kind === 0) { k.killed++; l.lost++; } else k.razed++;
      k.value += t.d.alloy + t.d.flux;
      this.remove(t); this.ev({ t: 'death', x: t.x, y: t.y, id: t.id, d: t.d.id, p: t.owner, air: t.d.air }); return;
    }
    // idle units answer fire and call nearby friends
    const s = this.ents.get(src); if (!s || s.dead || t.kind !== 0) return;
    const help = (u: Ent) => { if (!u.orders.length && !u.tgt && !u.d.worker && this.weapon(u, s) && this.visible(u.owner, s)) u.tgt = s.id; };
    help(t); if ((this.tickN + t.id) % 6 === 0) for (const f of this.near(t.x, t.y, 7, 3, [])) if (f.owner === t.owner) help(f);
  }
  remove(e: Ent) {
    if (e.dead) return; e.dead = true; e.hp = 0; this.ents.delete(e.id);
    if (e.kind === 1) {
      if (e.vent) { const v = this.ents.get(e.vent); if (v) v.vent = 0; } else this.nav.setRect(e.cx, e.cy, e.s, 0);
      for (const q of e.queue) delete this.players[e.owner].pending[q.k];
    } else if (e.kind === 2) this.nav.setRect(e.cx, e.cy, e.s, 0);
  }
  private guard(u: Ent) { u.hx = u.x; u.hy = u.y; }
  private next(u: Ent) { u.orders.shift(); u.stuck = 0; u.wt = 0; if (!u.orders.length) this.guard(u); }

  speed(u: Ent) {
    let s = u.d.speed; if (u.boost > 0) s *= 1.5;
    if ((u.d.id === 'jackal' || u.d.id === 'wasp') && this.players[u.owner].ups.turbines) s *= 1.2;
    return s / TPS;
  }
  /** Steer toward a point. Returns true on arrival. */
  private go(u: Ent, x: number, y: number, gc: number, stop: number): boolean {
    const dx = x - u.x, dy = y - u.y, d = Math.sqrt(dx * dx + dy * dy), sp = this.speed(u); u.moving = true;
    if (d <= Math.max(stop, 0.12)) { u.moving = false; return true; }
    let tx = x, ty = y;
    if (!u.d.air) {
      if (this.tickN >= u.wt || u.wg !== gc) {
        u.wt = this.tickN + 4 + (u.id & 3); u.wg = gc;
        if (this.nav.clear(u.x, u.y, x, y, u.d.large)) { u.wx = x; u.wy = y; }
        else if (this.nav.waypoint(u.x, u.y, gc, u.d.large, this.wp)) { u.wx = this.wp.x; u.wy = this.wp.y; }
        else { u.wx = x; u.wy = y; }
      }
      tx = u.wx; ty = u.wy;
      if ((this.tickN + u.id) % 10 === 0) {
        const m = (u.x - u.lx) ** 2 + (u.y - u.ly) ** 2; u.lx = u.x; u.ly = u.y;
        if (m < (sp * 10 * 0.2) ** 2) u.stuck++; else u.stuck = 0;
      }
    }
    let ex = tx - u.x, ey = ty - u.y; const L = Math.sqrt(ex * ex + ey * ey) || 1;
    if (L < 0.3 && (tx !== x || ty !== y)) u.wt = 0;
    const v = Math.min(sp, d); ex = ex / L * v; ey = ey / L * v;
    const a = u.d.air ? 0.14 : u.d.tags.includes('bio') ? 0.4 : 0.22;
    u.vx += (ex - u.vx) * a; u.vy += (ey - u.vy) * a;
    return false;
  }
  /** Walk to the nearest free point beside a structure or deposit. */
  private beside(u: Ent, e: Ent) {
    if (e.kind === 0) { this.go(u, e.x, e.y, this.nav.cell(e.x, e.y), 0.1); return; }
    const m = e.s / 2 + u.r + 0.12, x = e.x + Math.max(-m, Math.min(m, u.x - e.x)), y = e.y + Math.max(-m, Math.min(m, u.y - e.y));
    this.go(u, x, y, this.nav.cell(e.x, e.y), 0.05);
  }
  private face(u: Ent, dx: number, dy: number, k: number) {
    const L = Math.sqrt(dx * dx + dy * dy); if (L < 1e-4) return; dx /= L; dy /= L;
    if (u.fx * dx + u.fy * dy < -0.95) { const t = u.fx; u.fx += -u.fy * 0.3; u.fy += t * 0.3; }
    u.fx += (dx - u.fx) * k; u.fy += (dy - u.fy) * k; const M = Math.sqrt(u.fx * u.fx + u.fy * u.fy) || 1; u.fx /= M; u.fy /= M;
  }
  /** Engage a target. Returns true while in range. */
  private fight(u: Ent, t: Ent, chase: boolean): boolean {
    const w = this.weapon(u, t); if (!w) return false;
    const d = this.edge(u.x, u.y, t) - u.r, R = this.range(u, w), m = u.sword ? null : this.blade(u, t);
    if (m && d <= m.range) { u.moving = false; this.face(u, t.x - u.x, t.y - u.y, 0.5); if (u.cd <= 0) this.fire(u, t, m); return true; }
    // step into sword reach between shots
    if (m && chase && d < 1.6 && u.cd > 0) { this.go(u, t.x, t.y, this.nav.cell(t.x, t.y), 0.1); this.face(u, t.x - u.x, t.y - u.y, 0.5); return true; }
    if (d <= R && (!w.min || d >= w.min)) {
      u.moving = false; this.face(u, t.x - u.x, t.y - u.y, 0.35);
      if (u.cd <= 0) this.fire(u, t, w); return true;
    }
    if (!chase) return false;
    if (u.sword && t.kind) { this.beside(u, t); return false; }
    if (w.min && d < w.min) { const L = Math.sqrt(this.d2(u, t)) || 1, x = u.x + (u.x - t.x) / L * 3, y = u.y + (u.y - t.y) / L * 3; this.go(u, x, y, this.nav.cell(x, y), 0.2); return false; }
    // quantise moving targets so chasers share fields
    const gc = t.kind === 0 && !this.nav.clear(u.x, u.y, t.x, t.y, u.d.large) ? this.nav.cell(((t.x / 3) | 0) * 3 + 1.5, ((t.y / 3) | 0) * 3 + 1.5) : this.nav.cell(t.x, t.y);
    this.go(u, t.x, t.y, gc, 0.1); return false;
  }
  private target(u: Ent): Ent | null {
    if (!u.tgt) return null; const t = this.ents.get(u.tgt);
    if (!t || t.dead || this.ally(u.owner, t.owner) || !this.visible(u.owner, t)) { u.tgt = 0; return null; } return t;
  }

  private unit(u: Ent) {
    if (u.cd > 0) u.cd--; if (u.boost > 0) u.boost--; u.moving = false; u.healing = 0;
    const o = u.orders[0], scan = (this.tickN + u.id) % 5 === 0; u.work = false;
    if (u.d.heal) { if (this.heal(u, o)) return this.finish(u); }
    const reach = () => { let r = 0; if (u.sword) return u.d.charge!.range; for (const w of u.d.weapons) r = Math.max(r, this.range(u, w)); return r; };
    if (!o) {
      if (u.d.worker) { if (scan) this.idleWorker(u); return this.finish(u); }
      let t = this.target(u);
      if (scan) { const a = this.acquire(u, Math.max(reach() + 1.5, 7)); if (a && (!t || a !== t)) { t = a; u.tgt = a.id; } }
      const gd = Math.sqrt((u.x - u.hx) ** 2 + (u.y - u.hy) ** 2);
      if (t && gd < 9) this.fight(u, t, true);
      else { if (t) u.tgt = 0; if (gd > 2.5) this.go(u, u.hx, u.hy, this.nav.cell(u.hx, u.hy), 1.5); }
      return this.finish(u);
    }
    switch (o.t) {
      case 'move': {
        if (this.arrive(u, o)) this.next(u);
        if (u.d.moveShoot) this.snipe(u, scan, reach()); else u.tgt = 0;
        break;
      }
      case 'patrol': case 'amove': {
        let t = this.target(u);
        if (scan || (u.tgt && !t)) { const a = this.acquire(u, u.sword ? 7 : reach() + 2); t = a; u.tgt = a ? a.id : 0; }
        if (t && !u.d.worker) { this.fight(u, t, true); if (u.d.moveShoot && u.moving === false && t.kind === 0) { /* hold position while firing */ } }
        else if (this.arrive(u, o)) {
          if (o.t === 'patrol') { u.orders.push(this.ord('patrol', { x: o.px!, y: o.py!, gc: this.nav.cell(o.px!, o.py!), px: o.x, py: o.y })); }
          this.next(u);
        }
        break;
      }
      case 'attack': {
        const t = this.ents.get(o.id);
        if (!t || t.dead || !this.weapon(u, t)) { this.next(u); break; }
        if (!this.visible(u.owner, t)) { if (this.go(u, o.x, o.y, this.nav.cell(o.x, o.y), 2) || u.stuck > 5) this.next(u); break; }
        o.x = t.x; o.y = t.y; u.tgt = t.id; this.fight(u, t, true); break;
      }
      case 'hold': {
        let t = this.target(u); if (scan) { t = this.acquire(u, reach()); u.tgt = t ? t.id : 0; }
        if (t) this.fight(u, t, false); break;
      }
      case 'follow': {
        const t = this.ents.get(o.id); if (!t || t.dead) { this.next(u); break; }
        if (this.edge(u.x, u.y, t) - u.r > 1.6) this.go(u, t.x, t.y, this.nav.cell(t.x, t.y), 1); break;
      }
      case 'gather': case 'return': this.gather(u, o); break;
      case 'build': {
        const s = DEFS[o.b!].size;
        if (this.go(u, o.x, o.y, this.nav.cell(o.x, o.y), s / 2 + u.r + 0.8) || u.stuck > 6) {
          if (u.stuck > 6 && this.d2(u, o) > (s / 2 + 4) ** 2) { this.next(u); break; }
          const cx = o.px!, cy = o.py!, site = this.blds.find(b => b.cx === cx && b.cy === cy && b.owner === u.owner && b.d.id === o.b);
          if (site) { u.orders[0] = this.ord('construct', { id: site.id }); break; }
          let foe = false; for (const e of this.near(o.x, o.y, s / 2 + 1, 1, this.qb)) if (!this.ally(u.owner, e.owner) && this.edge(e.x, e.y, { ...e, kind: 1, s, x: o.x, y: o.y } as Ent) < e.r) foe = true;
          if (foe || !this.canPlace(u.owner, o.b!, cx, cy) || this.lockReason(u.owner, o.b!)) { this.ev({ t: 'deny', p: u.owner, x: o.x, y: o.y, s: 'Cannot build there' }); this.next(u); break; }
          if (!this.pay(u.owner, DEFS[o.b!], o.x, o.y)) { this.next(u); break; }
          const b = this.addBuilding(o.b!, u.owner, cx, cy); u.orders[0] = this.ord('construct', { id: b.id }); this.ev({ t: 'place', x: b.x, y: b.y, id: b.id, p: u.owner, d: o.b });
        }
        break;
      }
      case 'construct': {
        const b = this.ents.get(o.id);
        if (!b || b.dead || b.prog >= 1) {
          this.next(u); if (u.orders.length) break;
          if (b && b.d.id === 'extractor') u.orders = [this.ord('gather', { id: b.id })]; else this.resume(u); break;
        }
        if (this.touch(u, b)) { b.hands++; u.work = true; this.face(u, b.x - u.x, b.y - u.y, 0.3); } break;
      }
      case 'repair': {
        const b = this.ents.get(o.id), pl = this.players[u.owner]; if (!b || b.dead || b.hp >= b.d.hp || b.prog < 1) { this.next(u); if (!u.orders.length) this.resume(u); break; }
        if (this.touch(u, b)) {
          u.work = true; this.face(u, b.x - u.x, b.y - u.y, 0.3);
          if (this.tickN % 10 === 0) { const c = b.d.alloy * 0.25 * (8 / b.d.hp); if (pl.alloy >= c) { pl.alloy -= c; b.hp = Math.min(b.d.hp, b.hp + 8); } }
        }
        break;
      }
    }
    this.finish(u);
  }
  private finish(u: Ent) { if (!u.moving) { u.vx *= 0.5; u.vy *= 0.5; } else this.face(u, u.vx, u.vy, u.d.large ? 0.16 : 0.3); }
  private arrive(u: Ent, o: Order): boolean {
    const d = Math.sqrt((u.x - o.x) ** 2 + (u.y - o.y) ** 2);
    const gc = d < 6 ? this.nav.cell(o.x, o.y) : o.gc ?? this.nav.cell(o.x, o.y);
    return this.go(u, o.x, o.y, gc, u.d.air ? 0.4 : 0.15) || (u.stuck >= 2 && d < 5) || u.stuck > 14;
  }
  private snipe(u: Ent, scan: boolean, reach: number) {
    let t = this.target(u); if (scan) { t = this.acquire(u, reach); u.tgt = t ? t.id : 0; }
    if (!t) return; const w = this.weapon(u, t); if (!w) return; const d = this.edge(u.x, u.y, t) - u.r;
    if (d > this.range(u, w)) u.tgt = 0; else if (u.cd <= 0) this.fire(u, t, w);
  }
  private touch(u: Ent, b: Ent): boolean {
    if (this.edge(u.x, u.y, b) <= u.r + (b.kind === 0 ? 0.5 : 0.75)) return true;
    this.beside(u, b); return false;
  }
  private heal(u: Ent, o?: Order): boolean {
    if (o && o.t === 'move') return false;
    let t = u.tgt ? this.ents.get(u.tgt) ?? null : null;
    if (t && (t.dead || t.hp >= t.d.hp || !this.ally(u.owner, t.owner))) t = null;
    if ((this.tickN + u.id) % 5 === 0) {
      let bs = Infinity; for (const e of this.near(u.x, u.y, 8, 1, this.qb)) if (e !== u && e.hp < e.d.hp && e.d.tags.includes('bio') && this.ally(u.owner, e.owner)) { const s = Math.sqrt(this.d2(u, e)) + e.hp / e.d.hp * 4; if (s < bs) { bs = s; t = e; } }
    }
    u.tgt = t ? t.id : 0;
    if (!t) { // nobody to treat: medics defend themselves
      if (u.d.melee && u.cd <= 0) for (const e of this.near(u.x, u.y, 2, 1, this.qb)) if (!this.ally(u.owner, e.owner) && this.blade(u, e) && this.edge(u.x, u.y, e) - u.r <= u.d.melee.range) { this.face(u, e.x - u.x, e.y - u.y, 1); this.fire(u, e, u.d.melee); break; }
      return false;
    }
    if (this.edge(u.x, u.y, t) - u.r <= 3.5) { t.hp = Math.min(t.d.hp, t.hp + u.d.heal / TPS); u.healing = t.id; this.face(u, t.x - u.x, t.y - u.y, 0.3); }
    else if (!o || o.t !== 'hold') this.go(u, t.x, t.y, this.nav.cell(t.x, t.y), 0.5);
    return true;
  }
  /** Idle engineers patch up damaged structures and vehicles close by. */
  private idleWorker(u: Ent) {
    const pl = this.players[u.owner]; if (pl.alloy < 25) return;
    for (const b of this.blds) if (b.owner === u.owner && !b.dead && this.d2(u, b) < 81 && (b.prog < 1 || b.hp < b.d.hp)) { u.orders = [this.ord(b.prog < 1 ? 'construct' : 'repair', { id: b.id })]; return; }
    for (const e of this.near(u.x, u.y, 7, 3, this.qb)) if (e !== u && e.owner === u.owner && e.hp < e.d.hp && e.d.tags.includes('mech') && !e.moving) { u.orders = [this.ord('repair', { id: e.id })]; return; }
  }
  /** After building, go back to mining if there is somewhere to mine. */
  private resume(u: Ent) { const r = this.patch(u, u, 14, 0); if (r) u.orders = [this.ord('gather', { id: r.id })]; }
  private patch(u: Ent, at: { x: number; y: number }, r: number, not: number): Ent | null {
    let b: Ent | null = null, bs = Infinity;
    for (const e of this.res) if (e.d.id === 'alloy' && !e.dead && e.id !== not) {
      const d = Math.sqrt(this.d2(at, e)); if (d > r) continue; const s = d + Math.sqrt(this.d2(u, e)) * 0.3 + (e.lock >= this.tickN - 1 && e.miner !== u.id ? 6 : 0); if (s < bs) { bs = s; b = e; }
    }
    return b;
  }
  private gather(u: Ent, o: Order) {
    const full = u.carry > 0 && u.wait <= 0;
    if (full || o.t === 'return') {
      if (!u.carry) { this.next(u); return; }
      let hq: Ent | null = null, bd = Infinity; for (const b of this.blds) if (b.owner === u.owner && !b.dead && b.prog >= 1 && b.d.id === 'hq') { const d = this.d2(u, b); if (d < bd) { bd = d; hq = b; } }
      if (!hq) return;
      if (this.edge(u.x, u.y, hq) <= u.r + 0.35) {
        const pl = this.players[u.owner], got = u.carry * (pl.ai === 4 ? 1.25 : 1); if (u.ckind) pl.flux += got; else pl.alloy += got; pl.stats.mined += u.carry; u.carry = 0; u.wt = 0;
        if (o.t === 'return') { this.next(u); if (!u.orders.length) { const l = this.ents.get(u.last); if (l && l.kind) u.orders = [this.ord('gather', { id: l.id })]; else this.resume(u); } }
        else if (u.orders.length > 1) this.next(u);
      } else this.beside(u, hq);
      return;
    }
    let r = this.ents.get(o.id); const flux = r?.d.id === 'extractor';
    const vent = flux ? this.ents.get(r!.vent) : undefined;
    if (!r || r.dead || (flux && (!vent || vent.amt <= 0))) {
      const at = o.x ? o : u, k = this.patch(u, at, 14, 0);
      if (k) { o.id = k.id; u.wait = 0; } else { this.next(u); } return;
    }
    if (flux && r.prog < 1) { u.orders.unshift(this.ord('construct', { id: r.id })); return; }
    o.x = r.x; o.y = r.y; u.last = r.id;
    if (this.edge(u.x, u.y, r) > u.r + 0.4) { u.wait = 0; this.beside(u, r); return; }
    if (r.lock >= this.tickN - 1 && r.miner !== u.id) {
      if (!flux && (this.tickN + u.id) % 6 === 0) { const k = this.patch(u, r, 7, r.id); if (k && k.lock < this.tickN - 1) o.id = k.id; }
      return;
    }
    r.miner = u.id; r.lock = this.tickN; u.work = true; this.face(u, r.x - u.x, r.y - u.y, 0.3);
    if (u.wait <= 0) u.wait = flux ? GATHER_TICKS_FLUX : GATHER_TICKS_ALLOY;
    if (--u.wait <= 0) {
      const s = flux ? vent! : r, k = Math.min(s.amt, flux ? CARRY_FLUX : CARRY_ALLOY + (this.players[u.owner].ups.rigs ?? 0));
      s.amt -= k; u.carry = k; u.ckind = flux ? 1 : 0; r.lock = -9; u.wt = 0;
      if (s.amt <= 0 && !flux) this.remove(s);
    }
  }

  private building(b: Ent) {
    if (b.cd > 0) b.cd--; const pl = this.players[b.owner];
    if (b.prog < 1) {
      if (b.hands) {
        const k = (1 + (Math.min(b.hands, 5) - 1) * 0.5) / (b.d.time * TPS), a = Math.min(k, 1 - b.prog); b.prog += k; b.hp = Math.min(b.d.hp, b.hp + b.d.hp * 0.9 * a);
        if (b.prog >= 1) { b.prog = 1; this.ev({ t: 'built', x: b.x, y: b.y, id: b.id, p: b.owner, d: b.d.id }); }
      }
      b.hands = 0; return;
    }
    if (b.d.weapons.length) {
      let t = this.target(b); if (t && this.edge(b.x, b.y, t) - b.r > b.d.weapons[0].range) t = null;
      if (!t || (this.tickN + b.id) % 8 === 0) { t = this.acquire(b, b.d.weapons[0].range); b.tgt = t ? t.id : 0; }
      if (t && b.cd <= 0) this.fire(b, t, b.d.weapons[0]);
    }
    const q = b.queue[0]; if (!q) { b.qp = 0; return; }
    const d = DEFS[q.k];
    if (b.qp === 0 && d && pl.used + d.supply > pl.cap) { if (this.tickN % 100 === 0) this.ev({ t: 'deny', p: b.owner, x: b.x, y: b.y, s: 'Supply limit reached: build Hab Modules' }); return; }
    if (b.qp === 0 && d) { pl.used += d.supply; } // reserve within this tick
    if (++b.qp < q.t) return;
    b.queue.shift(); b.qp = 0;
    if (d) this.spawn(b, d);
    else {
      pl.ups[q.k] = (pl.ups[q.k] ?? 0) + 1; delete pl.pending[q.k];
      if (q.k === 'tier2') pl.tier = 2; if (q.k === 'tier3') pl.tier = 3;
      this.ev({ t: 'research', x: b.x, y: b.y, p: b.owner, d: q.k });
    }
  }
  private spawn(b: Ent, d: Def) {
    let x = b.x, y = b.y; const R = b.rally, tx = R.length ? R[0].x : b.x, ty = R.length ? R[0].y : b.y + 9;
    if (!d.air) {
      let bs = Infinity; const n = this.n;
      for (let g = 1; g < 6 && bs === Infinity; g++) for (let j = b.cy - g; j < b.cy + b.s + g; j++) for (let i = b.cx - g; i < b.cx + b.s + g; i++) {
        if (i > b.cx - g && i < b.cx + b.s + g - 1 && j > b.cy - g && j < b.cy + b.s + g - 1) continue;
        if (i < 0 || j < 0 || i >= n || j >= n || this.nav.block[j * n + i] || Math.abs(this.height[j * n + i] - this.h(b.x, b.y)) > 1) continue;
        const s = (i + 0.5 - tx) ** 2 + (j + 0.5 - ty) ** 2; if (s < bs) { bs = s; x = i + 0.5; y = j + 0.5; }
      }
    }
    const u = this.addUnit(d.id, b.owner, x, y); this.players[b.owner].stats.trained++; this.face(u, x - b.x, y - b.y, 1);
    this.ev({ t: 'trained', x, y, id: u.id, p: b.owner, d: d.id });
    for (const r of R) {
      const t = r.id ? this.ents.get(r.id) : undefined;
      if (d.worker && t && (t.d.id === 'alloy' || t.d.id === 'extractor')) u.orders.push(this.ord('gather', { id: t.id }));
      else if (t && t.kind === 0 && this.ally(b.owner, t.owner)) u.orders.push(this.ord('follow', { id: t.id }));
      else u.orders.push(this.ord('move', { x: r.x, y: r.y }));
    }
    if (d.worker && !R.length) this.resume(u);
  }

  /** Apply velocity, push units apart, keep them out of walls. */
  private separate() {
    const nav = this.nav, n = this.n, us = this.units;
    for (const u of us) { if (u.dead) continue; u.x += u.vx; u.y += u.vy; }
    const ghost = (u: Ent) => u.d.worker && u.orders.length > 0 && (u.orders[0].t === 'gather' || u.orders[0].t === 'return');
    const q = this.qb;
    for (const u of us) {
      if (u.dead || ghost(u)) continue;
      const near = this.near(u.x, u.y, u.r + 1.4, u.d.air ? 2 : 1, q);
      for (const v of near) {
        if (v.id <= u.id || v.dead || ghost(v)) continue;
        let dx = v.x - u.x, dy = v.y - u.y; const R = (u.r + v.r) * (u.d.air ? 0.9 : 1), d2 = dx * dx + dy * dy; if (d2 >= R * R) continue;
        let d = Math.sqrt(d2); if (d < 1e-3) { dx = (u.id & 1) ? 1 : -1; dy = (v.id & 1) ? 1 : -1; d = 1.414; }
        const push = (R - Math.min(d, R)) * 0.5 / d;
        const fixed = (e: Ent) => e.orders.length > 0 && e.orders[0].t === 'hold';
        // moving units shove idle ones aside; heavy units shove light ones
        let a = v.r / (u.r + v.r), b = 1 - a; const foe = !this.ally(u.owner, v.owner);
        if (!foe) { if (u.moving && !v.moving) { a *= 0.6; b *= 1.4; } else if (v.moving && !u.moving) { a *= 1.4; b *= 0.6; } }
        if (fixed(u)) { a = 0; } if (fixed(v)) { b = 0; }
        u.x -= dx * push * 2 * a; u.y -= dy * push * 2 * a; v.x += dx * push * 2 * b; v.y += dy * push * 2 * b;
        // slide past each other instead of locking head to head
        if (u.moving && v.moving && u.vx * v.vx + u.vy * v.vy < 0) { const s = 0.012; u.x += -dy / d * s; u.y += dx / d * s; v.x -= -dy / d * s; v.y -= dx / d * s; }
      }
    }
    for (const u of us) {
      if (u.dead) continue; u.x = Math.max(1.5, Math.min(n - 1.5, u.x)); u.y = Math.max(1.5, Math.min(n - 1.5, u.y));
      if (u.d.air) continue;
      if (nav.block[nav.cell(u.x, u.y)]) this.unstick(u);
      const r = Math.min(u.r, 0.9), x0 = Math.max(0, (u.x - r) | 0), x1 = Math.min(n - 1, (u.x + r) | 0), y0 = Math.max(0, (u.y - r) | 0), y1 = Math.min(n - 1, (u.y + r) | 0);
      for (let j = y0; j <= y1; j++) for (let i = x0; i <= x1; i++) {
        if (!nav.block[j * n + i]) continue;
        const cx = Math.max(i, Math.min(i + 1, u.x)), cy = Math.max(j, Math.min(j + 1, u.y)), dx = u.x - cx, dy = u.y - cy, d2 = dx * dx + dy * dy;
        if (d2 >= r * r || d2 < 1e-8) continue; const d = Math.sqrt(d2), k = (r - d) / d; u.x += dx * k; u.y += dy * k;
      }
      if (nav.block[nav.cell(u.x, u.y)]) { u.x = u.px; u.y = u.py; if (nav.block[nav.cell(u.x, u.y)]) this.unstick(u); }
    }
  }
  private unstick(u: Ent) {
    const n = this.n, cx = u.x | 0, cy = u.y | 0; let bd = Infinity, bx = u.x, by = u.y;
    for (let r = 1; r < 8 && bd === Infinity; r++) for (let j = cy - r; j <= cy + r; j++) for (let i = cx - r; i <= cx + r; i++) {
      if (i < 0 || j < 0 || i >= n || j >= n || this.nav.block[j * n + i] || Math.abs(this.height[j * n + i] - this.h(u.px, u.py)) > 1.2) continue;
      const d = (i + 0.5 - u.x) ** 2 + (j + 0.5 - u.y) ** 2; if (d < bd) { bd = d; bx = i + 0.5; by = j + 0.5; }
    }
    u.x = bx; u.y = by; u.vx = u.vy = 0;
  }
  private fly() {
    let k = 0;
    for (const s of this.shots) {
      s.px = s.x; s.py = s.y; const t = s.tgt ? this.ents.get(s.tgt) : undefined; if (t) { s.tx = t.x; s.ty = t.y; }
      const dx = s.tx - s.x, dy = s.ty - s.y, d = Math.sqrt(dx * dx + dy * dy), v = s.w.speed! / TPS;
      if (d <= v) {
        s.x = s.tx; s.y = s.ty; this.ev({ t: 'hit', x: s.x, y: s.y, fx: s.w.fx, tid: s.tgt, tair: s.air, r: s.w.splash ?? 0, id: s.id });
        this.hit(s.w, s.dmg, s.owner, s.src, t ?? null, s.x, s.y, s.air);
      } else { s.x += dx / d * v; s.y += dy / d * v; this.shots[k++] = s; }
    }
    this.shots.length = k;
  }

  // ---------- vision ----------
  private disc(r: number): Int16Array {
    return this.discs[r] ??= (() => { const a: number[] = []; for (let y = -r; y <= r; y++) { const w = Math.floor(Math.sqrt((r + 0.5) * (r + 0.5) - y * y)); a.push(y, w); } return Int16Array.from(a); })();
  }
  private look() {
    const n = this.n, H = this.height;
    for (const v of this.vis) for (let i = 0; i < v.length; i++) if (v[i] === 2) v[i] = 1;
    const stamp = (p: number, x: number, y: number, r: number, h: number) => {
      const v = this.vis[p], cx = x | 0, cy = y | 0, D = this.disc(r);
      for (let k = 0; k < D.length; k += 2) {
        const j = cy + D[k]; if (j < 0 || j >= n) continue; const a = Math.max(0, cx - D[k + 1]), b = Math.min(n - 1, cx + D[k + 1]);
        for (let c = j * n + a, e = j * n + b; c <= e; c++) if (H[c] <= h) v[c] = 2;
      }
    };
    for (const p of this.players) {
      const own = (e: Ent) => this.ally(p.id, e.owner);
      for (const u of this.units) if (own(u)) stamp(p.id, u.x, u.y, u.d.sight, u.d.air ? 99 : this.h(u.x, u.y) + 0.9);
      for (const b of this.blds) if (own(b)) stamp(p.id, b.x, b.y, b.prog < 1 ? 4 : b.d.sight, this.h(b.x, b.y) + 0.9);
      for (const s of this.scans) if (this.ally(p.id, s.p)) stamp(p.id, s.x, s.y, SCAN_R, 99);
      if (!p.alive && !p.ai) this.vis[p.id].fill(2);
      const g = this.ghosts[p.id];
      for (const b of this.blds) if (!b.dead && !own(b) && !g.has(b.id) && (this.players[b.owner].noHq > 60 || this.visible(p.id, b))) g.set(b.id, { id: b.id, d: b.d, x: b.x, y: b.y, cx: b.cx, cy: b.cy, owner: b.owner });
      for (const b of g.values()) if (!this.ents.has(b.id) && this.vis[p.id][this.nav.cell(b.x, b.y)] === 2) g.delete(b.id);
    }
    this.scans = this.scans.filter(s => s.until > this.tickN);
  }
  private eliminate(p: number) {
    const pl = this.players[p]; if (!pl.alive) return; pl.alive = false; this.ev({ t: 'defeat', x: 0, y: 0, p });
    for (const e of [...this.units, ...this.blds]) if (e.owner === p && !e.dead) { this.remove(e); this.ev({ t: 'death', x: e.x, y: e.y, id: e.id, d: e.d.id, p, air: e.d.air }); }
  }
  private judge() {
    if (this.winner >= 0) return;
    for (const p of this.players) if (p.alive && !this.blds.some(b => b.owner === p.id && !b.dead)) this.eliminate(p.id);
    // a commander without a Command Center for 30 seconds is revealed, so matches do not end in hide and seek
    for (const p of this.players) if (p.alive) {
      if (this.blds.some(b => b.owner === p.id && b.d.id === 'hq' && !b.dead)) p.noHq = 0; else if (++p.noHq === 61) this.ev({ t: 'exposed', x: 0, y: 0, p: p.id });
    }
    const teams = new Set(this.players.filter(p => p.alive).map(p => p.team));
    if (teams.size <= 1 && this.players.length > 1) { this.winner = teams.size ? [...teams][0] : 99; this.ev({ t: 'over', x: 0, y: 0 }); }
  }
  /** Checksum used to detect clients drifting apart. */
  sum(): number {
    let h = 2166136261; const f = (v: number) => { h = Math.imul(h ^ (v | 0), 16777619); };
    f(this.rs); f(this.nextId);
    for (const p of this.players) { f(p.alloy * 16); f(p.flux * 16); f(p.used); }
    for (const u of this.units) { f(u.id); f(u.x * 4096); f(u.y * 4096); f(u.hp * 16); f(u.orders.length * 2 + (u.sword ? 1 : 0)); }
    for (const b of this.blds) { f(b.id); f(b.hp * 16); f(b.prog * 65536); }
    return h >>> 0;
  }
}
