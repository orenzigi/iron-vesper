// Shared flow fields: every unit heading to the same place reuses one field, so big groups stay cheap.
export const INF = 65535;
interface Field { cost: Uint16Array; ver: number; used: number }

export class Nav {
  n: number;
  terrain: Uint8Array;              // 1 = cliff, rift or rim
  block: Uint8Array;                // terrain, buildings and resources
  big: Uint8Array;                  // 1 = too tight for large vehicles
  near: Uint8Array;                 // 1 = touches an obstacle
  ver = 1; budget = 0; tick = 0; built = 0;
  cache = new Map<number, Field>();
  private q: number[][] = Array.from({ length: 16 }, () => []);

  constructor(n: number, h: Float32Array) {
    this.n = n; const V = n + 1;
    this.terrain = new Uint8Array(n * n); this.block = new Uint8Array(n * n);
    this.big = new Uint8Array(n * n); this.near = new Uint8Array(n * n);
    for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
      const a = h[y * V + x], b = h[y * V + x + 1], c = h[(y + 1) * V + x], d = h[(y + 1) * V + x + 1];
      const lo = Math.min(a, b, c, d), hi = Math.max(a, b, c, d);
      if (hi - lo > 0.75 || lo < -1 || x < 2 || y < 2 || x > n - 3 || y > n - 3) this.terrain[y * n + x] = 1;
    }
    this.block.set(this.terrain); this.refresh(0, 0, n, n);
  }
  refresh(x0: number, y0: number, x1: number, y1: number) {
    const n = this.n;
    for (let y = Math.max(0, y0 - 1); y < Math.min(n, y1 + 1); y++) for (let x = Math.max(0, x0 - 1); x < Math.min(n, x1 + 1); x++) {
      let t = 0;
      for (let j = -1; j <= 1 && !t; j++) for (let i = -1; i <= 1; i++) {
        const X = x + i, Y = y + j;
        if (X < 0 || Y < 0 || X >= n || Y >= n || this.block[Y * n + X]) { t = 1; break; }
      }
      this.big[y * n + x] = t; this.near[y * n + x] = t;
    }
    this.ver++;
  }
  setRect(x: number, y: number, s: number, v: number) {
    for (let j = y; j < y + s; j++) for (let i = x; i < x + s; i++) this.block[j * this.n + i] = v;
    this.refresh(x, y, x + s, y + s);
  }
  open(c: number, large: boolean) { return large ? !this.big[c] : !this.block[c]; }
  cell(x: number, y: number) {
    const n = this.n, i = x < 0 ? 0 : x >= n ? n - 1 : x | 0, j = y < 0 ? 0 : y >= n ? n - 1 : y | 0; return j * n + i;
  }
  clear(x0: number, y0: number, x1: number, y1: number, large: boolean): boolean {
    const dx = x1 - x0, dy = y1 - y0, L = Math.sqrt(dx * dx + dy * dy);
    if (L > 40) return false;
    const m = large ? this.big : this.block, n = this.n, k = Math.ceil(L * 2.5) || 1;
    const px = L > 0 ? -dy / L * 0.3 : 0, py = L > 0 ? dx / L * 0.3 : 0;
    for (let i = 1; i <= k; i++) {
      const f = i / k, x = x0 + dx * f, y = y0 + dy * f;
      if (m[((y + py) | 0) * n + ((x + px) | 0)] || m[((y - py) | 0) * n + ((x - px) | 0)]) return false;
    }
    return true;
  }
  field(goal: number, large: boolean): Field {
    const key = goal * 2 + (large ? 1 : 0); let f = this.cache.get(key);
    if (!f) {
      if (this.cache.size >= 160) {
        let k = -1, u = Infinity; for (const [a, b] of this.cache) if (b.used < u) { u = b.used; k = a; }
        f = this.cache.get(k)!; this.cache.delete(k);
      } else f = { cost: new Uint16Array(this.n * this.n), ver: 0, used: 0 };
      this.build(f, goal, large); this.cache.set(key, f);
    } else if (f.ver !== this.ver && this.budget > 0) { this.budget--; this.build(f, goal, large); }
    f.used = this.tick; return f;
  }
  private build(f: Field, goal: number, large: boolean) {
    const n = this.n, m = large ? this.big : this.block, near = this.near, cost = f.cost, q = this.q;
    this.built++; f.ver = this.ver; cost.fill(INF);
    const gx = goal % n, gy = (goal / n) | 0; let seeded = 0;
    for (let r = 0; r < 24 && !seeded; r++) for (let y = gy - r; y <= gy + r; y++) for (let x = gx - r; x <= gx + r; x++) {
      if (Math.max(Math.abs(x - gx), Math.abs(y - gy)) !== r || x < 0 || y < 0 || x >= n || y >= n) continue;
      const c = y * n + x; if (!m[c]) { cost[c] = 0; q[0].push(c); seeded++; }
    }
    let left = seeded;
    for (let d = 0; left > 0; d++) {
      const b = q[d & 15];
      for (let i = 0; i < b.length; i++) {
        const c = b[i]; left--;
        if (cost[c] !== d) continue;
        const l = !m[c - 1], r = !m[c + 1], u = !m[c - n], o = !m[c + n];
        const p = large ? 0 : 3;
        const go = (e: number, w: number) => { const k = d + w + (near[e] ? p : 0); if (k < cost[e]) { cost[e] = k; q[k & 15].push(e); left++; } };
        if (l) go(c - 1, 5); if (r) go(c + 1, 5); if (u) go(c - n, 5); if (o) go(c + n, 5);
        if (l && u && !m[c - n - 1]) go(c - n - 1, 7); if (r && u && !m[c - n + 1]) go(c - n + 1, 7);
        if (l && o && !m[c + n - 1]) go(c + n - 1, 7); if (r && o && !m[c + n + 1]) go(c + n + 1, 7);
      }
      b.length = 0;
    }
  }
  /** Farthest point along the field still in a straight line from (x,y). Writes to out; false when unreachable. */
  waypoint(x: number, y: number, goal: number, large: boolean, out: { x: number; y: number }): boolean {
    const n = this.n, f = this.field(goal, large).cost; let c = this.cell(x, y);
    if (f[c] === INF) {
      let best = -1, bd = Infinity; const cx = c % n, cy = (c / n) | 0;
      for (let j = -4; j <= 4; j++) for (let i = -4; i <= 4; i++) {
        const X = cx + i, Y = cy + j; if (X < 0 || Y < 0 || X >= n || Y >= n) continue;
        const e = Y * n + X; if (f[e] === INF) continue;
        const d = i * i + j * j; if (d < bd) { bd = d; best = e; }
      }
      if (best < 0) return false;
      out.x = best % n + 0.5; out.y = ((best / n) | 0) + 0.5; return true;
    }
    let ok = false;
    for (let k = 0; k < 14; k++) {
      let b = c, bv = f[c];
      for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) {
        if (!i && !j) continue; const e = c + j * n + i;
        if (f[e] < bv && (!i || !j || (f[c + i] !== INF && f[c + j * n] !== INF))) { bv = f[e]; b = e; }
      }
      if (b === c) break;
      const X = b % n + 0.5, Y = ((b / n) | 0) + 0.5;
      if (ok && !this.clear(x, y, X, Y, large)) break;
      out.x = X; out.y = Y; ok = true; c = b;
    }
    if (!ok) { out.x = c % n + 0.5; out.y = ((c / n) | 0) + 0.5; }
    return true;
  }
}
