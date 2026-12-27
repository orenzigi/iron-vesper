// Computer commander. Plays by the same fog of war and commands as a human; only Warlord gets an income bonus.
import { DEFS, TPS } from './data.ts';
import type { World, Ent, Cmd } from './world.ts';

type P = { x: number; y: number };
export class AI {
  w: World; p: number; lvl: number; style: number;
  mode: 'build' | 'attack' = 'build'; goal: number; target: P | null = null; since = 0; checked = new Map<number, number>();
  foes = new Map<number, { d: string; at: number }>(); scout = 0; raid = new Set<number>(); wave = new Set<number>(); saving = false; noFlux = false; waves = 0; heldAt = 0; aimed = 0; A = 0; F = 0; threat = -999; panic = false; behind = false; assault = 0; beaten = false;
  constructor(w: World, p: number, lvl: number) {
    this.w = w; this.p = p; this.lvl = Math.max(1, Math.min(4, lvl)); this.style = w.rand(3); this.goal = [0, 450, 1300, 2600, 2600][this.lvl];
  }
  do(c: Cmd) { this.w.exec(this.p, c); }
  val(e: Ent) { return (e.d.alloy + e.d.flux * 1.3) * (0.4 + 0.6 * e.hp / e.d.hp); }

  think() {
    const w = this.w, iv = [0, 40, 30, 12, 10][this.lvl]; if ((w.tickN + this.p * 3) % iv || !w.players[this.p].alive) return;
    const pl = w.players[this.p], mine = w.units.filter(u => u.owner === this.p && !u.dead), B = w.blds.filter(b => b.owner === this.p && !b.dead);
    const workers = mine.filter(u => u.d.worker), army = mine.filter(u => !u.d.worker), hqs = B.filter(b => b.d.id === 'hq');
    for (const e of w.units) if (!w.ally(this.p, e.owner) && w.visible(this.p, e)) this.foes.set(e.id, { d: e.d.id, at: w.tickN });
    for (const [id, f] of this.foes) if (w.tickN - f.at > 180 * TPS || (!w.ents.has(id) && w.tickN - f.at > 60)) this.foes.delete(id);
    if (!B.length) return;
    if (!B.some(b => b.queue.length) && ((!mine.length && pl.alloy < 50) || (!hqs.length && pl.alloy < 400 && army.length < 6))) { this.do({ k: 'surrender' }); return; }
    this.saving = this.noFlux = false;
    // money promised to a builder who is still walking
    let owed = 0; for (const u of workers) for (const o of u.orders) if (o.t === 'build') owed += DEFS[o.b!].alloy; this.A = pl.alloy - owed; this.F = pl.flux; for (const u of workers) for (const o of u.orders) if (o.t === 'build') this.F -= DEFS[o.b!].flux;
    const val = army.reduce((n, u) => n + this.val(u), 0), known = this.count(d => !d.worker) * 45;
    this.panic = this.lvl >= 2 && (w.tickN - this.threat < 400 || known > 300) && val < known * 1.25 + 100;
    this.behind = this.lvl >= 2 && val < (this.lvl >= 3 ? 330 : 190) * (Math.min(9, w.tickN / 1200) - 1.6);
    this.economy(pl, workers, B, hqs); this.construct(pl, workers, B, hqs, army); this.produce(pl, B, army); this.fight(army, workers, B, hqs);
  }

  economy(pl: World['players'][0], workers: Ent[], B: Ent[], hqs: Ent[]) {
    const w = this.w, live = hqs.filter(h => h.prog >= 1);
    const patches = (h: Ent) => w.res.filter(r => r.d.id === 'alloy' && w.d2(r, h) < 144);
    const load = new Map<number, number>(); let onFlux = new Map<number, number>();
    for (const u of workers) { const o = u.orders[0]; if (o && o.t === 'gather') onFlux.set(o.id, (onFlux.get(o.id) ?? 0) + 1); }
    let want = 2;
    for (const h of live) { const ps = patches(h); let n = 0; for (const r of ps) n += onFlux.get(r.id) ?? 0; load.set(h.id, n - ps.length * 2); want += ps.length * 2; }
    const ex = B.filter(b => b.d.id === 'extractor' && b.prog >= 1 && (w.ents.get(b.vent)?.amt ?? 0) > 0); want += ex.length * 3;
    const free = (n: P) => { let b: Ent | null = null, d = 1e9; for (const u of workers) { const o = u.orders[0]; if (o && (o.t !== 'gather' || w.ents.get(o.id)?.d.id !== 'alloy' || u.carry)) continue; const q = w.d2(u, n); if (q < d) { d = q; b = u; } } return b; };
    if (workers.length > 9) for (const e of ex) if ((onFlux.get(e.id) ?? 0) < 3) { const u = free(e); if (u) this.do({ k: 'order', ids: [u.id], t: 'gather', id: e.id }); }
    // idle hands, then rebalance crowded bases
    const least = () => live.filter(h => patches(h).length).sort((a, b) => load.get(a.id)! - load.get(b.id)! || a.id - b.id)[0];
    const send = (u: Ent, h: Ent) => { const ps = patches(h); this.do({ k: 'order', ids: [u.id], t: 'gather', id: ps[w.rand(ps.length)].id }); load.set(h.id, load.get(h.id)! + 1); };
    for (const u of workers) if (!u.orders.length && u.id !== this.scout) { const h = least(); if (h) send(u, h); }
    for (const h of live) if (load.get(h.id)! > 3) { const t = least(); if (t && t !== h && load.get(t.id)! < -1) { let k = 0; for (const u of workers) if (k < 3 && u.orders[0]?.t === 'gather' && w.d2(u, h) < 144 && !u.carry) { send(u, t); k++; } } }
    const cap = [0, 16, 34, 58, 66][this.lvl];
    const queued = hqs.reduce((n, h) => n + h.queue.filter(q => q.k === 'engineer').length, 0);
    if (workers.length + queued < Math.min(this.panic ? 18 : this.behind ? 26 : cap, want)) for (const h of live) if (h.queue.length < 1 || (h.queue.length < 2 && h.queue[0].k !== 'engineer')) if (this.A >= 50) { this.A -= 50; this.do({ k: 'train', ids: [h.id], u: 'engineer' }); }
  }

  spot(id: string, anchors: Ent[]): P | null {
    const w = this.w, s = DEFS[id].size, m = id === 'hab' ? 1 : id === 'sentry' ? 1 : 3; let best: P | null = null, bs = 1e9;
    for (let i = 0; i < 70; i++) {
      const a = anchors[w.rand(anchors.length)], R = 8 + Math.floor(i / 4), cx = Math.floor(a.x) + w.rand(R * 2) - R, cy = Math.floor(a.y) + w.rand(R * 2) - R;
      if (!w.canPlace(this.p, id, cx, cy) || Math.abs(w.h(cx, cy) - w.h(a.x, a.y)) > 0.5) continue;
      let bad = false; const h0 = w.h(cx, cy);
      for (let y = cy - m; y < cy + s + m && !bad; y++) for (let x = cx - m; x < cx + s + m; x++) { const c = w.nav.cell(x, y); if (w.blds.length && w.nav.block[c] && !w.nav.terrain[c] || (m > 1 && !w.nav.terrain[c] && Math.abs(w.height[c] - h0) > 0.05)) { bad = true; break; } }
      if (bad) continue;
      // keep mining lanes open
      const X = cx + s / 2, Y = cy + s / 2; for (const r of w.res) { const q = w.d2(r, a); if (q < 150 && (X - r.x) ** 2 + (Y - r.y) ** 2 < (s / 2 + 5.2) ** 2) { bad = true; break; } }
      if (bad) continue; const d = (X - a.x) ** 2 + (Y - a.y) ** 2 + (id === 'hab' ? -d2c(X, Y, w.n) * 0.15 : 0); if (d < bs) { bs = d; best = { x: cx, y: cy }; }
      if (best && i > 40) break;
    }
    return best;
  }
  put(id: string, at: P | null, workers: Ent[]): boolean {
    const w = this.w, pl = w.players[this.p], d = DEFS[id]; if (w.lockReason(this.p, id)) return false;
    if (this.A < d.alloy || this.F < d.flux) { if (id === 'hq' || id === 'factory' || id === 'hab') this.short(pl, d); return false; }
    if (!at) return false; const c = workers.filter(u => !u.orders.length || u.orders[0].t === 'gather'); if (!c.length) return false;
    this.do({ k: 'order', ids: c.map(u => u.id), t: 'build', b: id, x: at.x, y: at.y }); this.A -= d.alloy; this.F -= d.flux; return true;
  }
  construct(pl: World['players'][0], workers: Ent[], B: Ent[], hqs: Ent[], army: Ent[]) {
    const w = this.w, sec = w.tickN / TPS, going = (id: string) => workers.filter(u => u.orders.some(o => o.t === 'build' && o.b === id)).length;
    const n = (id: string) => B.filter(b => b.d.id === id).length + going(id), done = (id: string) => B.some(b => b.d.id === id && b.prog >= 1);
    // abandoned sites get a new builder
    for (const b of B) if (b.prog < 1 && !workers.some(u => u.orders[0]?.id === b.id)) { const c = workers.filter(u => u.orders[0]?.t === 'gather').sort((a, z) => w.d2(a, b) - w.d2(z, b) || a.id - z.id)[0]; if (c) this.do({ k: 'order', ids: [c.id], t: 'construct', id: b.id }); }
    // somebody badly hurt nearby? repair crews
    if (this.lvl > 1) for (const b of B) if (b.prog >= 1 && b.hp < b.d.hp * 0.7 && w.tickN - b.hurt > 60) { if (workers.filter(u => u.orders[0]?.t === 'repair').length < 3) { const c = workers.filter(u => u.orders[0]?.t === 'gather').sort((a, z) => w.d2(a, b) - w.d2(z, b) || a.id - z.id)[0]; if (c) this.do({ k: 'order', ids: [c.id], t: 'repair', id: b.id }); } break; }
    const live = hqs.length ? hqs : B, prod = n('barracks') + n('factory') + n('airfield');
    const pend = B.filter(b => b.d.id === 'hab' && b.prog < 1).length + going('hab') + hqs.filter(h => h.prog < 1).length;
    if (pl.cap < 200 && pl.used + 2 + prod * 3 + hqs.length >= pl.cap + pend * 8) { this.put('hab', this.spot('hab', live), workers); if (pl.used + 1 >= pl.cap) return; }
    if (!hqs.length) { const f = this.freeBase(B); if (f) this.put('hq', f, workers); return; }
    const vents = w.res.filter(r => r.d.id === 'vent' && !r.vent && r.amt > 0 && hqs.some(h => h.prog >= 1 && w.d2(h, r) < 144)).sort((a, b) => w.d2(a, hqs[0]) - w.d2(b, hqs[0]) || a.id - b.id);
    const slow = [0, 2, 1.5, 1, 0.95][this.lvl], W = workers.length, maxB = [0, 2, 3, 5, 6][this.lvl];
    const gas = (k: number) => n('extractor') < k && vents.length > 0 && this.put('extractor', { x: vents[0].cx, y: vents[0].cy }, workers);
    const make = (id: string, k: number) => n(id) < k && !w.lockReason(this.p, id) && (this.put(id, this.spot(id, live), workers), true);
    if (W >= 12 && make('barracks', 1)) return;
    const active = hqs.filter(h => w.res.filter(r => r.d.id === 'alloy' && w.d2(r, h) < 144).length >= 4).length;
    if (this.lvl >= 3 && sec > 190 && done('barracks') && n('sentry') < (this.panic ? 3 : 1) && this.F >= 25 && this.A >= 100) { const f = [...live].sort((a, b) => d2c(a.x, a.y, w.n) - d2c(b.x, b.y, w.n) || a.id - b.id)[0]; if (this.put('sentry', this.spot('sentry', [f]), workers)) return; }
    if ((this.panic || this.behind) && done('barracks')) { if (this.A > 200) make('barracks', 1 + active * 2); return; }
    if (W >= 14 && n('barracks') && gas(1)) return;
    // worn-out bases count as gone
    if (active < maxB && !going('hq') && W >= active * 13 + 4 && sec > 110 * slow && army.length >= active * 3 && this.mode !== 'attack') { const f = this.freeBase(B); if (f) { this.put('hq', f, workers); if (this.A < 400 && this.lvl > 1) { this.saving = true; return; } } }
    if (sec > 130 * slow && make('factory', 1)) return;
    if (sec > 170 * slow && done('barracks') && pl.tier < 2 && !pl.pending.tier2) this.study(pl, B, 'tier2');
    if (sec > 160 * slow && make('barracks', 2)) return;
    if (W >= 22 && gas(2)) return;
    if (pl.tier >= 2) {
      if (make('factory', this.style === 1 ? 2 : 1)) return;
      if (make('airfield', 1)) return; if (this.lvl > 1 && make('armory', 1)) return;
      if (sec > 390 * slow && pl.tier < 3 && !pl.pending.tier3) this.study(pl, B, 'tier3');
    }
    if (W >= 30 && gas(Math.min(8, hqs.filter(h => h.prog >= 1).length * 2))) return;
    const air = this.count(d => d.air);
    if (this.lvl >= 2 && sec > 240 && n('sentry') < hqs.length + Math.min(4, air)) this.put('sentry', this.spot('sentry', hqs), workers);
    if (this.A > 450 && (this.lvl > 1 || prod < 4)) { const k = Math.max(1, active); if (make('barracks', 1 + k * (this.style === 0 ? 3 : 2))) return; if (this.F > 200 && make('factory', k + (this.style === 1 ? 2 : 1))) return; if (this.F > 200 && make('airfield', this.style === 2 ? k + 1 : k)) return; }
    if (this.lvl > 1 && !this.saving && army.length > 8) for (const r of ['overdrive', 'infw', 'infa', 'vehw', 'optics', 'rigs', 'veha', 'turbines']) if (this.study(pl, B, r)) break;
  }
  study(pl: World['players'][0], B: Ent[], r: string): boolean {
    if (this.w.lockReason(this.p, r)) return false; const b = B.find(b => b.prog >= 1 && b.d.research.includes(r) && b.queue.length < (r.startsWith('tier') ? 2 : 1)); if (!b) return false;
    const c = this.w.cost(this.p, r); if (this.A < c.alloy || this.F < c.flux) { if (r.startsWith('tier')) this.short(pl, c); return false; }
    this.A -= c.alloy; this.F -= c.flux; this.do({ k: 'research', id: b.id, r }); return true;
  }
  /** Remember which resource is being saved up, so the other one still gets spent. */
  short(pl: World['players'][0], c: { alloy: number; flux: number }) { if (this.A < c.alloy) this.saving = true; if (this.F < c.flux) this.noFlux = true; }
  freeBase(B: Ent[]): P | null {
    const w = this.w, home = B[0]; let best: P | null = null, bs = 1e9;
    for (const b of w.map.bases) {
      if (w.blds.some(e => e.owner === this.p && e.d.id === 'hq' && w.d2(e, b) < 64)) continue;
      let foe = false; for (const g of w.ghosts[this.p].values()) if (w.d2(g, b) < 400) foe = true; if (foe) continue;
      if (w.res.filter(r => r.d.id === 'alloy' && w.d2(r, b) < 144).length < 4) continue;
      if (w.map.starts.some(s => w.d2(s, b) < 4) && w.players.length > 1 && w.d2(b, home) > 3600) continue;
      const d = w.d2(b, home); if (d < bs) { bs = d; best = { x: b.x - 2.5, y: b.y - 2.5 }; }
    }
    if (best && w.vis[this.p][w.nav.cell(best.x + 2.5, best.y + 2.5)] === 0) {
      const u = w.units.find(u => u.owner === this.p && u.d.worker && !u.carry && u.orders[0]?.t === 'gather'); if (u && w.tickN - this.heldAt > 400) { this.heldAt = w.tickN; this.do({ k: 'order', ids: [u.id], t: 'move', x: best.x + 2.5, y: best.y + 2.5 }); } return null;
    }
    return best;
  }
  count(f: (d: typeof DEFS[string]) => boolean) { let n = 0; for (const e of this.foes.values()) if (f(DEFS[e.d])) n += DEFS[e.d].supply; return n; }

  produce(pl: World['players'][0], B: Ent[], army: Ent[]) {
    if (this.saving && !this.panic && !this.behind && this.A < 460) return;
    const w = this.w, tot = this.count(d => !d.worker) + 4, air = this.count(d => d.air) / tot, arm = this.count(d => !d.air && d.tags.includes('armored')) / tot, light = this.count(d => !d.worker && d.tags.includes('light')) / tot;
    const aa = this.count(d => d.id === 'warden' || d.id === 'falcon') / tot, smart = this.lvl >= 2 ? 1 : 0.2, inf = this.style === 0 ? 1.5 : 1, mech = this.style === 1 ? 1.5 : 1, fly = this.style === 2 ? 1.8 : 1;
    const want: Record<string, number> = {
      trooper: 3 * inf + air * 3 * smart, breacher: 1.2 * inf + light * 3 * smart, lancer: 1 * inf + (arm * 4 + air * 4) * smart, medic: army.length > 10 ? 0.5 * inf : 0,
      jackal: 0.8 * mech + light * 2 * smart, bastion: 3 * mech + arm * 2 * smart, warden: 0.1 + air * 7 * smart, mortis: 1.3 * mech, juggernaut: 1.8 * mech,
      wasp: 1.6 * fly * (1 - Math.min(0.8, aa * 3)), falcon: 0.1 + air * 5 * smart, harrower: 1.4 * fly,
    };
    const have: Record<string, number> = {}; for (const u of army) have[u.d.id] = (have[u.d.id] ?? 0) + u.d.supply;
    for (const b of B) for (const q of b.queue) if (DEFS[q.k]) have[q.k] = (have[q.k] ?? 0) + DEFS[q.k].supply;
    for (const b of B) {
      if (b.prog < 1 || !b.d.trains.length || b.d.id === 'hq' || b.queue.length >= (this.A > 700 ? 2 : 1) || (this.lvl === 1 && w.rand(14))) continue;
      const o = b.d.trains.filter(t => !w.lockReason(this.p, t) && !(this.noFlux && !this.panic && DEFS[t].flux > 25 && this.F < 250)).sort((a, z) => want[z] / ((have[z] ?? 0) + 2) - want[a] / ((have[a] ?? 0) + 2) || (a < z ? -1 : 1));
      for (const u of o.slice(0, this.A > 350 || this.panic || this.behind ? 5 : 1)) if (want[u] > 0.3 && this.A >= DEFS[u].alloy && this.F >= DEFS[u].flux) { this.A -= DEFS[u].alloy; this.F -= DEFS[u].flux; this.do({ k: 'train', ids: [b.id], u }); have[u] = (have[u] ?? 0) + DEFS[u].supply; break; }
    }
  }

  fight(army: Ent[], workers: Ent[], B: Ent[], hqs: Ent[]) {
    const w = this.w, sec = w.tickN / TPS, c = { x: w.n / 2, y: w.n / 2 };
    // early scouting
    if (this.lvl >= 2 && !this.scout && sec > 45 && workers.length > 8) {
      const u = workers.find(u => u.orders[0]?.t === 'gather' && !u.carry); if (u) { this.scout = u.id; let q = false; for (const s of w.map.starts) if (w.d2(s, B[0]) > 100) { this.do({ k: 'order', ids: [u.id], t: 'move', x: s.x, y: s.y, q }); q = true; } this.do({ k: 'order', ids: [u.id], t: 'move', x: B[0].x + 4, y: B[0].y, q: true }); }
    } else if (this.scout > 0 && sec > 150) this.scout = -1;
    if (!army.length && !workers.length) return;
    // front line: ahead of the base closest to the middle
    const front = [...(hqs.length ? hqs : B)].sort((a, b) => w.d2(a, c) - w.d2(b, c) || a.id - b.id)[0], L = Math.sqrt(w.d2(front, c)) || 1;
    const rally = { x: front.x + (c.x - front.x) / L * 8, y: front.y + (c.y - front.y) / L * 8 };
    const foes = w.units.filter(e => !w.ally(this.p, e.owner) && w.visible(this.p, e));
    const near = (p: P, r: number, l: Ent[]) => l.filter(e => w.d2(e, p) < r * r), sum = (l: Ent[]) => l.reduce((s, e) => s + (e.d.worker ? 20 : this.val(e)), 0);
    const danger = foes.filter(e => B.some(b => w.d2(b, e) < 18 * 18)), dv = sum(danger);
    const force = army.filter(u => !this.raid.has(u.id)), mine = sum(force);
    const order = (l: Ent[], p: P, t: 'amove' | 'move' = 'amove') => {
      const ids = l.filter(u => { const o = u.orders[0]; return !o ? w.d2(u, p) > 36 : (o.t !== t || (o.x - p.x) ** 2 + (o.y - p.y) ** 2 > 100); }).map(u => u.id);
      if (ids.length) this.do({ k: 'order', ids, t, x: p.x, y: p.y });
    };
    if (dv > 60) this.threat = w.tickN;
    if (dv > 0) {
      const at = { x: danger[0].x, y: danger[0].y }, close = [...force].sort((a, b) => w.d2(a, at) - w.d2(b, at) || a.id - b.id);
      if (this.mode === 'attack' && dv < mine * 0.35) { /* keep pressing; new units handle it */ order(close.filter(u => w.d2(u, front) < 900), at); }
      else if (this.lvl >= 3 && dv > 350 && mine < dv * 0.8 && w.d2(front, at) > 150) { this.mode = 'build'; order(force, { x: front.x + (c.x - front.x) / L * 4, y: front.y + (c.y - front.y) / L * 4 }); }
      else { if (this.mode === 'attack' && dv > 400) this.mode = 'build'; let s = 0; const g: Ent[] = []; for (const u of close) { g.push(u); s += this.val(u); if (s > dv * 2 + 150) break; } order(g, at); }
      if (this.lvl >= 3 && mine < dv * 0.5 && danger.some(e => hqs.some(h => w.d2(h, e) < 100)) && dv < 600) { const m = near(at, 12, workers).filter(u => u.orders[0]?.t === 'gather').slice(0, 8).map(u => u.id); if (m.length) this.do({ k: 'order', ids: m, t: 'attack', id: danger[0].id }); }
    }
    if (this.lvl >= 3) {
      const hot = army.filter(u => u.tgt && u.boost < 1 && u.hp > 35 && (u.d.id === 'trooper' || u.d.id === 'breacher')); if (hot.length > 3 && w.players[this.p].ups.overdrive) this.do({ k: 'overdrive', ids: hot.map(u => u.id) });
      this.raiders(army, near, sum, rally);
    }
    if (this.mode === 'build') {
      if (dv <= 0) order(force, rally);
      const enemy = this.count(d => !d.worker) * 45;
      // just crushed an attack: strike back before they rebuild
      if (dv > 500) this.assault = w.tickN; this.beaten = this.lvl >= 3 && dv <= 0 && this.assault > 0 && w.tickN - this.assault < 200;
      if ((mine >= this.goal && mine > enemy * (this.lvl >= 3 ? 1.35 : 1.1) && sec > (this.lvl === 1 ? 270 : 0)) || (this.beaten && mine > 800 && mine > enemy * 2) || w.players[this.p].used > 175) { this.mode = 'attack'; this.since = w.tickN; this.target = this.pick(front); this.waves++; this.wave = new Set(force.map(u => u.id)); }
      return;
    }
    // reinforcements gather at the rally point and leave as a group; Recruits trickle in one by one
    if (this.lvl === 1) for (const u of force) this.wave.add(u.id);
    const fresh = force.filter(u => !this.wave.has(u.id)); if (sum(fresh) > Math.max(500, this.goal * 0.4)) for (const u of fresh) this.wave.add(u.id); else if (dv <= 0) order(fresh, rally);
    this.strike(force.filter(u => this.wave.has(u.id)), foes, near, sum, order, rally, front);
  }
  strike(force: Ent[], foes: Ent[], near: (p: P, r: number, l: Ent[]) => Ent[], sum: (l: Ent[]) => number, order: (l: Ent[], p: P, t?: 'amove' | 'move') => void, rally: P, front: Ent) {
    const w = this.w, mine = sum(force); if (!force.length) { this.mode = 'build'; return; } void front;
    let mx = 0, my = 0; for (const u of force) { mx += u.x; my += u.y; } const mid = { x: mx / force.length, y: my / force.length };
    const known = w.ghosts[this.p].size > 0, here = !!this.target && near(this.target, 9, force).length > 2;
    if (!this.target || (known ? w.tickN % 200 < 12 || (here && ![...w.ghosts[this.p].values()].some(g => w.d2(g, this.target!) < 100)) : here || w.tickN - this.aimed > 70 * TPS)) {
      if (this.target && !known) w.map.bases.forEach((b, i) => { if (w.d2(b, this.target!) < 100) this.checked.set(i, w.tickN); });
      this.target = this.pick(mid); this.aimed = w.tickN;
    }
    const t = this.target!, lead = [...force].sort((a, b) => w.d2(a, t) - w.d2(b, t) || a.id - b.id)[0], pack = near(lead, 13, force), local = sum(near(lead, 14, foes));
    if (this.lvl >= 2 && local > sum(pack) * (this.lvl >= 3 ? 1.5 : 2) && w.players[this.p].used < 170) { this.mode = 'build'; this.goal = Math.min(4500, this.goal * 1.15 + 150); order(force, rally, 'move'); return; }
    if (this.lvl >= 3 && w.tickN >= w.players[this.p].scanAt && Math.sqrt(w.d2(lead, t)) < 20) this.do({ k: 'scan', x: t.x, y: t.y });
    if (pack.length < force.length * 0.55 && local < 50 && w.tickN - this.since < 40 * TPS) { order(force, near(mid, 10, force).length ? mid : { x: lead.x, y: lead.y }); return; }
    if (pack.length >= force.length * 0.55) this.since = w.tickN;
    order(force, t);
    if (this.lvl > 1 && mine < this.goal * 0.25) { this.mode = 'build'; this.goal = Math.min(4500, this.goal * 1.2 + 200); }
  }
  /** Fast Jackal squads hit mining lines and leave before the army arrives. */
  raiders(army: Ent[], near: (p: P, r: number, l: Ent[]) => Ent[], sum: (l: Ent[]) => number, rally: P) {
    const w = this.w; for (const id of this.raid) if (!w.ents.has(id)) this.raid.delete(id);
    const j = army.filter(u => u.d.id === 'jackal'); if (!this.raid.size && j.length >= 4) for (const u of j.slice(0, 5)) this.raid.add(u.id);
    if (!this.raid.size) return; const g = army.filter(u => this.raid.has(u.id)); if (g.length < 2) { this.raid.clear(); return; }
    const foes = w.units.filter(e => !w.ally(this.p, e.owner) && w.visible(this.p, e) && !e.d.worker), risk = sum(near(g[0], 11, foes)), ids = g.map(u => u.id);
    if (risk > sum(g) * 1.2) { this.do({ k: 'order', ids, t: 'move', x: rally.x, y: rally.y }); return; }
    if (g.every(u => u.orders.length)) return;
    const hq = [...w.ghosts[this.p].values()].filter(b => b.d.id === 'hq'); if (!hq.length) return;
    const h = hq[w.rand(hq.length)], r = w.res.find(r => r.d.id === 'alloy' && w.d2(r, h) < 144); if (r) this.do({ k: 'order', ids, t: 'amove', x: (r.x + h.x) / 2, y: (r.y + h.y) / 2 });
  }
  pick(from: P): P {
    const w = this.w; let best: P | null = null, bs = 1e9;
    for (const g of w.ghosts[this.p].values()) { const d = w.d2(g, from) + (g.d.weapons.length ? 60 : 0); if (d < bs) { bs = d; best = g; } }
    if (best) return { x: best.x, y: best.y };
    if (this.checked.size >= w.map.bases.length - 1) {
      // every base looked at: comb places we cannot currently see
      for (let i = 0; i < 40; i++) { const x = 5 + w.rand(w.n - 10), y = 5 + w.rand(w.n - 10), c = w.nav.cell(x, y); if (!w.nav.block[c] && w.vis[this.p][c] !== 2) return { x, y }; }
    }
    // nothing known: sweep starting positions first, then every base
    const own = w.blds.filter(b => b.owner === this.p); let o = Infinity;
    w.map.bases.forEach((b, i) => {
      if (own.some(e => w.d2(e, b) < 100)) return; const start = w.map.starts.some(s => w.d2(s, b) < 4);
      const s = (this.checked.get(i) ?? (start ? -2000 : 0)) * 10 + Math.sqrt(w.d2(b, from)); if (s < o) { o = s; best = b; }
    });
    return best ? { x: (best as P).x, y: (best as P).y } : { x: w.n / 2, y: w.n / 2 };
  }
}
const d2c = (x: number, y: number, n: number) => (x - n / 2) ** 2 + (y - n / 2) ** 2;
