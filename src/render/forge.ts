// Detailed modelling kit: bevelled hulls, lathes, limbs, hoses and tracks, with area-weighted normals,
// edge-wear flags and baked ambient occlusion per vertex. +z is forward, y is up.
import * as THREE from 'three';

export const MAT = { paint: 0, steel: 1, rubber: 2, cloth: 3, brass: 4, glass: 5, concrete: 6, crystal: 7, rock: 8 } as const;
export const PART = { body: 0, turret: 1, legL: 2, legR: 3, spin: 4, barrel: 5 } as const;
export type V3 = [number, number, number];
export interface Surf { c?: number; m?: number; team?: number; glow?: number; at?: V3; r?: V3; b?: number; crease?: number; ax?: 'x' | 'y' | 'z'; w?: (u: number, v: number) => number; seg?: number; edge?: number; arc?: number; warp?: (p: THREE.Vector3) => void }
type Tri = { p: THREE.Vector3[]; e: number };

const V = THREE.Vector3, qk = (x: number, y: number, z: number, k: number) => ((Math.round(x * k) + 65536) * 131072 + Math.round(y * k) + 65536) * 131072 + Math.round(z * k) + 65536;
const vol = (T: Tri[]) => { let s = 0; const c = new THREE.Vector3(); for (const t of T) s += t.p[0].dot(c.copy(t.p[1]).cross(t.p[2])); return s; };
const chamfer = (P: number[][], b: number) => {
  const out: { p: number[]; e: number }[] = [], n = P.length;
  for (let i = 0; i < n; i++) { const a = P[(i + n - 1) % n], q = P[i], c = P[(i + 1) % n], cut = (o: number[]) => { const l = Math.hypot(o[0] - q[0], o[1] - q[1]), k = Math.min(b, l * 0.35) / l; return [q[0] + (o[0] - q[0]) * k, q[1] + (o[1] - q[1]) * k]; }; out.push({ p: cut(a), e: 1 }, { p: cut(c), e: 0 }); }
  return out;
};
const inset = (P: number[][], b: number) => {
  let A = 0; const n = P.length; for (let i = 0; i < n; i++) { const a = P[i], c = P[(i + 1) % n]; A += a[0] * c[1] - c[0] * a[1]; } const s = Math.sign(A) || 1;
  return P.map((q, i) => { const a = P[(i + n - 1) % n], c = P[(i + 1) % n], n1 = [-(q[1] - a[1]) * s, (q[0] - a[0]) * s], n2 = [-(c[1] - q[1]) * s, (c[0] - q[0]) * s], l1 = Math.hypot(n1[0], n1[1]) || 1, l2 = Math.hypot(n2[0], n2[1]) || 1; let x = n1[0] / l1 + n2[0] / l2, y = n1[1] / l1 + n2[1] / l2; const l = Math.hypot(x, y) || 1; return [q[0] + x / l * b, q[1] + y / l * b]; });
};

export class Forge {
  pos: number[] = []; nor: number[] = []; col: number[] = []; surf: number[] = []; team: number[] = []; glow: number[] = []; part: number[] = []; piv: number[] = [];
  /** Low detail: fewer sides, no bevels, and nothing smaller than tiny. */
  lod: boolean; tiny: number; constructor(lod = false, tiny = 0.07) { this.lod = lod; this.tiny = tiny; }
  cur = 0; pivot: V3 = [0, 0, 0]; base: Surf = {}; private off = new THREE.Matrix4();

  as(part: number, pivot: V3, fn: () => void) { const a = this.cur, b = this.pivot; this.cur = part; this.pivot = pivot; fn(); this.cur = a; this.pivot = b; }
  /** Defaults for everything built inside fn. */
  with(o: Surf, fn: () => void) { const b = this.base; this.base = { ...b, ...o }; fn(); this.base = b; }
  /** Move or turn a whole group. */
  group(at: V3, r: V3, fn: () => void, s = 1) { const k = this.off.clone(); this.off.multiply(new THREE.Matrix4().compose(new THREE.Vector3(...at), new THREE.Quaternion().setFromEuler(new THREE.Euler(...r)), new THREE.Vector3(s, s, s))); fn(); this.off = k; }
  /** Build once, get a copy reflected across x = 0. */
  mirror(fn: () => void) {
    const s = this.pos.length / 3; fn(); const e = this.pos.length / 3;
    for (let i = s; i < e; i += 3) for (const k of [0, 2, 1]) { const j = i + k, a = j * 3; this.pos.push(-this.pos[a], this.pos[a + 1], this.pos[a + 2]); this.nor.push(-this.nor[a], this.nor[a + 1], this.nor[a + 2]); this.col.push(this.col[a], this.col[a + 1], this.col[a + 2]); this.surf.push(this.surf[a], this.surf[a + 1], this.surf[a + 2]); this.glow.push(this.glow[j]); this.team.push(this.team[j]); this.part.push(this.part[j]); this.piv.push(-this.piv[a], this.piv[a + 1], this.piv[a + 2]); }
  }

  private add(T: Tri[], oo: Surf) {
    const o = { ...this.base, ...oo }; if (o.warp) { const done = new Set<THREE.Vector3>(); for (const t of T) for (const p of t.p) if (!done.has(p)) { done.add(p); o.warp(p); } }
    if (this.lod && !o.glow) { const b = new THREE.Box3(); for (const t of T) for (const p of t.p) b.expandByPoint(p); if (b.getSize(new V()).length() * this.off.getMaxScaleOnAxis() < this.tiny) return; }
    if (vol(T) < 0) for (const t of T) t.p = [t.p[0], t.p[2], t.p[1]];
    const M = new THREE.Matrix4().compose(new THREE.Vector3(...(o.at ?? [0, 0, 0])), new THREE.Quaternion().setFromEuler(new THREE.Euler(...(o.r ?? [0, 0, 0]))), new THREE.Vector3(1, 1, 1)).premultiply(this.off);
    // area-weighted normals keep flat plates flat and let bevels catch light
    const F: { n: THREE.Vector3; a: number }[] = [], at = new Map<number, number[]>(), key = (p: THREE.Vector3) => qk(p.x, p.y, p.z, 5e3), u = new THREE.Vector3(), v = new THREE.Vector3(); const W: { p: THREE.Vector3[]; e: number }[] = [];
    for (const t of T) { const p = t.p.map(q => q.clone().applyMatrix4(M)), n = u.copy(p[1]).sub(p[0]).cross(v.copy(p[2]).sub(p[0])).clone(), a = n.length(); if (a < 1e-9) continue; F.push({ n: n.divideScalar(a), a }); const i = W.push({ p, e: t.e }) - 1; for (const q of p) { const k = key(q), l = at.get(k); if (l) l.push(i); else at.set(k, [i]); } }
    const cr = Math.cos(o.crease ?? 1.0), c = new THREE.Color(o.c ?? 0x6b6f73), sum = new THREE.Vector3();
    W.forEach((t, i) => { for (const q of t.p) { sum.set(0, 0, 0); for (const j of at.get(key(q))!) if (F[j].n.dot(F[i].n) > cr) sum.addScaledVector(F[j].n, F[j].a); sum.normalize();
      this.pos.push(q.x, q.y, q.z); this.nor.push(sum.x, sum.y, sum.z); this.col.push(c.r, c.g, c.b); this.surf.push(o.m ?? 0, o.edge ?? t.e, 1); this.glow.push(o.glow ?? 0); this.team.push(o.team ?? 0); this.part.push(this.cur); this.piv.push(...this.pivot); } });
  }

  /** Extrude a 2D outline with every edge bevelled. Outline axes: ax x -> (z,y), y -> (x,z), z -> (x,y). w() scales the half-width. */
  slab(P: number[][], width: number, o: Surf = {}) {
    const q0 = { ...this.base, ...o }, b = this.lod ? 0 : q0.b ?? 0.02, W = width / 2, ring = this.lod ? P.map(p => ({ p, e: 0 })) : chamfer(P, b), n = ring.length, full = ring.map(r => r.p), ins = b ? inset(full, b) : full, ax = q0.ax ?? 'x', T: Tri[] = [];
    const mk = (p: number[], t: number) => { const k = t * (o.w ? o.w(p[0], p[1]) : 1); return ax === 'x' ? new THREE.Vector3(k, p[1], p[0]) : ax === 'y' ? new THREE.Vector3(p[0], k, p[1]) : new THREE.Vector3(p[0], p[1], k); };
    const R = [ins.map(p => mk(p, -W)), full.map(p => mk(p, -W + b)), full.map(p => mk(p, W - b)), ins.map(p => mk(p, W))];
    for (let r = this.lod ? 1 : 0; r < (this.lod ? 2 : 3); r++) for (let i = 0; i < n; i++) { const j = (i + 1) % n, e = this.lod ? 0 : r !== 1 || ring[i].e ? 1 : 0; T.push({ p: [R[r][i], R[r][j], R[r + 1][j]], e }, { p: [R[r][i], R[r + 1][j], R[r + 1][i]], e }); }
    // caps must wind against the walls
    const cap = THREE.ShapeUtils.triangulateShape(ins.map(p => new THREE.Vector2(p[0], p[1])), []); let A = 0; for (let i = 0; i < n; i++) { const a = ins[i], c = ins[(i + 1) % n]; A += a[0] * c[1] - c[0] * a[1]; }
    for (const f of cap) { const [i, j, k] = f, s = (ins[j][0] - ins[i][0]) * (ins[k][1] - ins[i][1]) - (ins[j][1] - ins[i][1]) * (ins[k][0] - ins[i][0]); const g = Math.sign(s) === Math.sign(A) ? [i, j, k] : [i, k, j]; T.push({ p: [R[3][g[0]], R[3][g[1]], R[3][g[2]]], e: 0 }, { p: [R[0][g[0]], R[0][g[2]], R[0][g[1]]], e: 0 }); }
    this.add(T, o); return this;
  }
  box(w: number, h: number, d: number, x: number, y: number, z: number, o: Surf & { top?: number; topz?: number } = {}) {
    const t = o.top ?? 1, tz = o.topz ?? t; return this.slab([[-d / 2, -h / 2], [d / 2, -h / 2], [d / 2 * tz, h / 2], [-d / 2 * tz, h / 2]], w, { b: Math.min(0.018, w * 0.2, h * 0.2, d * 0.2), ...o, ax: 'x', at: [x, y, z], w: t === 1 ? undefined : (_z, yy) => 1 + (t - 1) * (yy / h + 0.5) });
  }
  /** Spin a [radius, height] outline. ax picks the axis it stands on. */
  lathe(P: number[][], o: Surf = {}) {
    if (this.lod && P.length > 3) P = P.filter((p, i) => !i || i === P.length - 1 || Math.hypot(p[0] - P[i - 1][0], p[1] - P[i - 1][1]) > this.tiny * 0.3);
    const n = this.lod ? Math.max(5, Math.round((o.seg ?? 16) * 0.45)) : o.seg ?? 16, arc = o.arc ?? 1, ax = o.ax ?? 'y', T: Tri[] = [], g = P.map(([r, h]) => Array.from({ length: n + 1 }, (_, i) => { const a = i / n * Math.PI * 2 * arc; const x = Math.sin(a) * r, z = Math.cos(a) * r; return ax === 'y' ? new THREE.Vector3(x, h, z) : ax === 'z' ? new THREE.Vector3(x, -z, h) : new THREE.Vector3(h, x, z); }));
    for (let j = 0; j < P.length - 1; j++) { const e = o.edge ?? (Math.hypot(P[j][0] - P[j + 1][0], P[j][1] - P[j + 1][1]) < 0.022 ? 1 : 0); for (let i = 0; i < n; i++) T.push({ p: [g[j][i], g[j][i + 1], g[j + 1][i + 1]], e }, { p: [g[j][i], g[j + 1][i + 1], g[j + 1][i]], e }); }
    this.add(T, { crease: 0.7, ...o }); return this;
  }
  /** Solid cylinder with softened rims. */
  cyl(r0: number, r1: number, h: number, x: number, y: number, z: number, o: Surf = {}) { const b = Math.min(0.012, h * 0.25, r0 * 0.3 + 1e-4, r1 * 0.3 + 1e-4), H = h / 2; return this.lathe([[0, -H], [r0 - b, -H], [r0, -H + b], [r1, H - b], [r1 - b, H], [0, H]], { ...o, at: [x, y, z] }); }
  /** Barrel or pipe along +z with a hollow muzzle. */
  gun(r: number, z0: number, z1: number, x: number, y: number, o: Surf = {}) { return this.lathe([[0, z0], [r, z0], [r, z1 - 0.006], [r * 0.85, z1], [r * 0.6, z1], [r * 0.55, z1 - r * 1.5], [0, z1 - r * 1.5]], { ax: 'z', seg: 12, m: MAT.steel, ...o, at: [x, y, 0] }); }
  ell(rx: number, ry: number, rz: number, x: number, y: number, z: number, o: Surf & { lo?: number; hi?: number } = {}) {
    const m = this.lod ? 4 : 9, lo = o.lo ?? -1, hi = o.hi ?? 1, P = Array.from({ length: m + 1 }, (_, i) => { const a = Math.asin(lo) + (Math.asin(hi) - Math.asin(lo)) * i / m; return [Math.cos(a), Math.sin(a)]; }); if (lo > -1) P.unshift([0, lo]); if (hi < 1) P.push([0, hi]);
    return this.lathe(P, { edge: 0, seg: 16, ...o, at: [x, y, z], warp: p => p.set(p.x * rx, p.y * ry, p.z * rz) });
  }
  /** Tapered capsule between two joints. */
  limb(a: V3, b: V3, r0: number, r1: number, o: Surf = {}) {
    const A = new THREE.Vector3(...a), d = new THREE.Vector3(...b).sub(A), L = d.length(), q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.normalize()), P: number[][] = []; for (let i = 0; i <= 3; i++) { const t = i / 3 * Math.PI / 2; P.push([Math.sin(t) * r0, -Math.cos(t) * r0]); } for (let i = 1; i < 3; i++) P.push([r0 + (r1 - r0) * i / 3 + Math.min(r0, r1) * 0.05, L * i / 3]); for (let i = 0; i <= 3; i++) { const t = i / 3 * Math.PI / 2; P.push([Math.cos(t) * r1, L + Math.sin(t) * r1]); }
    return this.lathe(P, { edge: 0, seg: 12, m: MAT.cloth, ...o, warp: p => { p.applyQuaternion(q).add(A); } });
  }
  hose(P: V3[], r: number, o: Surf = {}) {
    const c = new THREE.CatmullRomCurve3(P.map(p => new THREE.Vector3(...p))), n = P.length * (this.lod ? 2 : 5), k = this.lod ? 4 : o.seg ?? 7, fr = c.computeFrenetFrames(n, false), T: Tri[] = [], g = Array.from({ length: n + 1 }, (_, i) => { const p = c.getPointAt(i / n); return Array.from({ length: k + 1 }, (_, j) => { const a = j / k * Math.PI * 2; return p.clone().addScaledVector(fr.normals[i], Math.cos(a) * r).addScaledVector(fr.binormals[i], Math.sin(a) * r); }); });
    for (let i = 0; i < n; i++) for (let j = 0; j < k; j++) T.push({ p: [g[i][j], g[i + 1][j], g[i + 1][j + 1]], e: 0 }, { p: [g[i][j], g[i + 1][j + 1], g[i][j + 1]], e: 0 }); this.add(T, { m: MAT.rubber, c: 0x1b1c1e, ...o }); return this;
  }
  /** Linked track following a closed (z,y) outline. */
  track(P: number[][], x: number, width: number, pitch = 0.085, th = 0.045, o: Surf = {}) {
    const c = new THREE.CatmullRomCurve3(P.map(p => new THREE.Vector3(0, p[1], p[0])), true, 'catmullrom', 0.25), n = Math.round(c.getLength() / (pitch *= this.lod ? 2 : 1));
    for (let i = 0; i < n; i++) { const p = c.getPointAt(i / n), t = c.getTangentAt(i / n), a = Math.atan2(-t.y, t.z); this.group([x, p.y, p.z], [a, 0, 0], () => { this.box(width, th, pitch * 0.82, 0, 0, 0, { m: MAT.steel, c: 0x3a3733, b: 0.008, ...o }); if (!this.lod) this.box(width * 0.92, th * 0.7, pitch * 0.22, 0, (P[0][1] > P[1][1] ? 1 : -1) * th * 0.6, 0, { m: MAT.steel, c: 0x4a453e, b: 0.004, ...o }); }); }
  }
  wheel(x: number, y: number, z: number, r: number, w: number, o: Surf & { tyre?: number; hub?: number } = {}) {
    const t = o.tyre ?? 0.25; this.lathe([[r * (1 - t), -w / 2], [r * 0.95, -w / 2], [r, -w * 0.32], [r, w * 0.32], [r * 0.95, w / 2], [r * (1 - t), w / 2]], { ax: 'x', seg: 20, m: MAT.rubber, c: 0x1d1d1f, at: [x, y, z] });
    this.lathe([[0, -w * 0.42], [r * (1 - t), -w * 0.42], [r * (1 - t), w * 0.42], [r * 0.62 * (1 - t), w * 0.3], [r * 0.4, w * 0.3], [r * 0.34, w * 0.5], [r * 0.12, w * 0.55], [0, w * 0.55]], { ax: 'x', seg: 16, m: MAT.paint, c: o.hub ?? 0x55524a, ...o, at: [x, y, z] });
    for (let i = 0; i < 6; i++) { const a = i / 6 * Math.PI * 2; this.cyl(r * 0.05, r * 0.05, w * 0.08, x + w * 0.33, y + Math.sin(a) * r * 0.52, z + Math.cos(a) * r * 0.52, { ax: 'x', seg: 6, m: MAT.steel, c: 0x7a7872 }); }
  }
  /** Row of bolts between two points; facing is the axis they stand on. */
  bolts(a: V3, b: V3, n: number, r = 0.012, ax: 'x' | 'y' | 'z' = 'y', o: Surf = {}) { for (let i = 0; i < n; i++) { const t = n > 1 ? i / (n - 1) : 0.5; this.cyl(r, r * 0.75, r * 1.2, a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t, { ax, seg: 6, m: MAT.steel, c: 0x8a867c, ...o }); } }

  /** Weathered boulder: a sphere cut by random planes and roughened. */
  rock(rx: number, ry: number, rz: number, x: number, y: number, z: number, seed: number, o: Surf & { d?: number } = {}) {
    const g = new THREE.IcosahedronGeometry(1, this.lod ? 2 : o.d ?? 5).attributes.position, R = (i: number) => { const s = Math.sin(seed * 57.3 + i * 91.7) * 43758.5453; return s - Math.floor(s); }, cut = Array.from({ length: 9 }, (_, i) => new V(R(i) - 0.5, R(i + 20) - 0.5, R(i + 40) - 0.5).normalize().multiplyScalar(0.62 + R(i + 60) * 0.25)), T: Tri[] = [];
    const f = (i: number) => { const v = new V().fromBufferAttribute(g as THREE.BufferAttribute, i).normalize(); let r = 1; for (const c of cut) { const l = c.length(), d = v.dot(c) / l; if (d > 0.01) r = Math.min(r, l / d); } r *= 1 + 0.045 * Math.sin(v.x * 9 + seed) * Math.sin(v.y * 11 + seed * 2) + 0.03 * Math.sin(v.z * 23 + v.x * 17); return new V(v.x * r * rx, v.y * r * ry, v.z * r * rz); };
    for (let i = 0; i < g.count; i += 3) T.push({ p: [f(i), f(i + 1), f(i + 2)], e: 0 }); this.add(T, { m: MAT.rock, c: 0x4b443d, crease: 0.55, ...o, at: [x, y, z] }); return this;
  }
  /** Six-sided crystal growing from a to b. */
  shard(a: V3, b: V3, r: number, o: Surf = {}) { const A = new V(...a), d = new V(...b).sub(A), L = d.length(), q = new THREE.Quaternion().setFromUnitVectors(new V(0, 1, 0), d.normalize()); const lod = this.lod; this.lod = false; this.lathe([[r * 0.72, 0], [r, L * 0.55], [r * 0.82, L * 0.72], [0, L]], { seg: 6, m: MAT.crystal, crease: 0.25, edge: 0, ...o, warp: p => { p.x *= 0.8; p.applyQuaternion(q).add(A); } }); this.lod = lod; return this; }

  build(o: { scale?: number; ao?: number; cell?: number; floor?: boolean } = {}): THREE.BufferGeometry {
    if (!this.lod) this.split(o.cell ?? 0.3); let hi = 0; for (let i = 1; i < this.pos.length; i += 3) hi = Math.max(hi, this.pos[i]); const n = this.pos.length / 3, s = o.scale ?? 1; this.occlude(o.ao ?? 1, o.floor ?? true);
    const g = new THREE.BufferGeometry(), f = (a: number[], k: number) => new THREE.BufferAttribute(new Float32Array(a), k); g.setAttribute('position', f(this.pos, 3)); g.setAttribute('normal', f(this.nor, 3)); g.setAttribute('color', f(this.col, 3)); g.setAttribute('aSurf', f(this.surf, 3)); const d = new Float32Array(n * 3); for (let i = 0; i < n; i++) { d[i * 3] = this.part[i]; d[i * 3 + 1] = this.glow[i]; d[i * 3 + 2] = this.team[i]; } g.setAttribute('aData', new THREE.BufferAttribute(d, 3)); g.setAttribute('aPivot', f(s === 1 ? this.piv : this.piv.map(v => v * s), 3));
    if (s !== 1) { const p = g.attributes.position.array as Float32Array; for (let i = 0; i < p.length; i++) p[i] *= s; } g.userData.tris = n / 3; g.userData.height = hi * s; return g;
  }
  /** Cut large triangles so baked shading has vertices to live on. */
  private split(L: number) {
    const A = [[this.pos, 3], [this.nor, 3], [this.col, 3], [this.surf, 3], [this.team, 1], [this.glow, 1], [this.part, 1], [this.piv, 3]] as [number[], number][], out = A.map(() => [] as number[]);
    const go = (t: number[][][], d: number) => { const p = t[0], l = [0, 1, 2].map(i => Math.hypot(...[0, 1, 2].map(k => p[i][k] - p[(i + 1) % 3][k]))), m = l.indexOf(Math.max(...l)); if (l[m] <= L || d > 7) { t.forEach((a, i) => a.forEach(v => out[i].push(...v))); return; } const i = m, j = (m + 1) % 3, k = (m + 2) % 3, mid = t.map(a => a[i].map((v, q) => (v + a[j][q]) / 2)); go(t.map((a, q) => [a[i], mid[q], a[k]]), d + 1); go(t.map((a, q) => [mid[q], a[j], a[k]]), d + 1); };
    for (let i = 0; i < this.pos.length / 3; i += 3) go(A.map(([a, k]) => [0, 1, 2].map(v => a.slice((i + v) * k, (i + v + 1) * k))), 0); [this.pos, this.nor, this.col, this.surf, this.team, this.glow, this.part, this.piv] = out;
  }
  /** Voxel ambient occlusion. */
  private occlude(k: number, floor: boolean) {
    const P = this.pos, N = 72, lo = [1e9, 1e9, 1e9], hi = [-1e9, -1e9, -1e9]; for (let i = 0; i < P.length; i++) { lo[i % 3] = Math.min(lo[i % 3], P[i]); hi[i % 3] = Math.max(hi[i % 3], P[i]); } const c = Math.max(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]) / N, D = [0, 1, 2].map(i => Math.ceil((hi[i] - lo[i]) / c) + 3), G = new Uint8Array(D[0] * D[1] * D[2]);
    const cell = (x: number, y: number, z: number) => { const a = Math.floor((x - lo[0]) / c) + 1, b = Math.floor((y - lo[1]) / c) + 1, d = Math.floor((z - lo[2]) / c) + 1; return a < 0 || b < 0 || d < 0 || a >= D[0] || b >= D[1] || d >= D[2] ? -1 : (d * D[1] + b) * D[0] + a; };
    for (let i = 0; i < P.length; i += 9) { const e = Math.max(Math.hypot(P[i + 3] - P[i], P[i + 4] - P[i + 1], P[i + 5] - P[i + 2]), Math.hypot(P[i + 6] - P[i], P[i + 7] - P[i + 1], P[i + 8] - P[i + 2])), m = Math.max(1, Math.ceil(e / c * 1.6)); for (let a = 0; a <= m; a++) for (let b = 0; b <= m - a; b++) { const u = a / m, v = b / m, w = 1 - u - v, q = cell(P[i] * w + P[i + 3] * u + P[i + 6] * v, P[i + 1] * w + P[i + 4] * u + P[i + 7] * v, P[i + 2] * w + P[i + 5] * u + P[i + 8] * v); if (q >= 0) G[q] = 1; } }
    const dirs = Array.from({ length: 28 }, (_, i) => { const y = 1 - (i + 0.5) / 28 * 2, r = Math.sqrt(1 - y * y), a = i * 2.39996; return [Math.cos(a) * r, y, Math.sin(a) * r]; }), memo = new Map<number, number>();
    for (let i = 0; i < P.length / 3; i++) {
      const x = P[i * 3], y = P[i * 3 + 1], z = P[i * 3 + 2], nx = this.nor[i * 3], ny = this.nor[i * 3 + 1], nz = this.nor[i * 3 + 2], key = qk(x + nx * 0.02, y + ny * 0.02, z + nz * 0.02, 300); let v = memo.get(key);
      if (v === undefined) { let o = 0, t = 0; for (const d of dirs) { const dn = d[0] * nx + d[1] * ny + d[2] * nz; if (dn < 0.15) continue; t += dn; for (let s = 2.1; s < 15; s += 1.1) { const px = x + nx * c * 0.6 + d[0] * s * c, py = y + ny * c * 0.6 + d[1] * s * c, pz = z + nz * c * 0.6 + d[2] * s * c; if (floor && py < lo[1]) { o += dn * 0.7 * (1 - s / 18); break; } const q = cell(px, py, pz); if (q >= 0 && G[q]) { o += dn * (1 - s / 18); break; } } } v = Math.pow(Math.max(0, 1 - o / t), 1.3 * k); memo.set(key, v); }
      this.surf[i * 3 + 2] = v;
    }
  }
}
