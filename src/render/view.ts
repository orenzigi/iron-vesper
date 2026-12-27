// Draws the world. Reads simulation state, never writes it.
import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import type { World, Ent, Ev, Order } from '../sim/world.ts';
import { DEFS, TPS } from '../sim/data.ts';
import { LV, noise, hash2 } from '../sim/map.ts';
import { U, instMaterial, instDepth, groundMaterial, noiseTexture } from './shade.ts';
import { model, MODEL_IDS, MUZZLE, AIRCRAFT } from './models.ts';
import { panelTexture } from './surface.ts';
import { Particles, MapPainter, beams, marks, bars, lines } from './fx.ts';

export const TEAM = [0xe0492f, 0x2f8dff, 0x35c26b, 0xe0a52a, 0xa45cff, 0x2fd0c8];
export const TEAM_CSS = TEAM.map(c => '#' + c.toString(16).padStart(6, '0'));
const AIR = 4.6;
interface Vis { a: number; t: number; ph: number; mv: number; rc: number; h: number; tick: number; pitch: number; roll: number; track: number; alt: number; sw?: number }
interface Corpse { d: string; x: number; y: number; z: number; a: number; t: number; born: number; col: THREE.Color; bio: boolean; air: boolean; size: number; fx: number; fz: number }
interface Bolt { x0: number; y0: number; z0: number; x1: number; y1: number; z1: number; t0: number; dur: number; w: number; len: number; c: [number, number, number]; hit: () => void }

/** One instanced draw: 16 floats per copy. */
class Batch {
  mesh: THREE.Mesh; geo = new THREE.InstancedBufferGeometry(); a = new Float32Array(64 * 16); buf: THREE.InstancedInterleavedBuffer; n = 0; tris: number;
  constructor(src: THREE.BufferGeometry, mat: THREE.Material) { for (const k of Object.keys(src.attributes)) this.geo.setAttribute(k, src.attributes[k]); this.tris = src.userData.tris; this.buf = this.bind(); this.mesh = new THREE.Mesh(this.geo, mat); this.mesh.frustumCulled = false; this.mesh.receiveShadow = true; }
  private bind() { const b = new THREE.InstancedInterleavedBuffer(this.a, 16); b.setUsage(THREE.DynamicDrawUsage); ['iA', 'iB', 'iC', 'iD'].forEach((k, i) => this.geo.setAttribute(k, new THREE.InterleavedBufferAttribute(b, 4, i * 4))); return b; }
  need(n: number) { let c = this.a.length / 16; if (n <= c) return; while (c < n) c *= 2; const o = this.a; this.a = new Float32Array(c * 16); this.a.set(o); this.buf = this.bind(); (this.geo as any)._maxInstanceCount = undefined; }
  upload(n: number) { this.mesh.visible = n > 0; this.buf.clearUpdateRanges(); if (n) { this.buf.addUpdateRange(0, n * 16); this.buf.needsUpdate = true; } }
}
/** All copies of one model: detailed up close, simple far away. Shadows always come from the simple version. */
class Flock {
  near: Batch; far: Batch; meshes: THREE.Mesh[]; h: number;
  constructor(id: string, bob: number) {
    const g = model(id); this.h = g.userData.height; const mat = instMaterial(bob, AIRCRAFT.has(id) ? 0 : 1, this.h); this.near = new Batch(g, mat); this.far = new Batch(model(id, true), mat); this.meshes = [this.near.mesh, this.far.mesh];
    const f = this.far, m = f.mesh; m.castShadow = true; m.customDepthMaterial = instDepth(bob); m.onBeforeShadow = () => { f.geo.instanceCount = f.n + this.near.n; }; m.onBeforeRender = () => { f.geo.instanceCount = f.n; };
  }
  push(x: number, y: number, z: number, a: number, t: number, ph: number, mv: number, rc: number, c: THREE.Color, flash: number, prog: number, burnt: number, pitch: number, roll: number) {
    const L = LOD, dx = x - L.x, dy = y - L.y, dz = z - L.z, B = dx * dx + dy * dy + dz * dz < L.d2 ? this.near : this.far; B.need(B.n + 1); L.tris += this.near.tris;
    const i = B.n++ * 16, A = B.a; A[i] = x; A[i + 1] = y; A[i + 2] = z; A[i + 3] = a; A[i + 4] = t; A[i + 5] = ph; A[i + 6] = mv; A[i + 7] = rc; A[i + 8] = c.r; A[i + 9] = c.g; A[i + 10] = c.b; A[i + 11] = flash; A[i + 12] = prog; A[i + 13] = burnt; A[i + 14] = pitch; A[i + 15] = roll;
  }
  /** Hand the frame to the GPU. The far buffer also carries the near copies, for shadows. */
  end() { const f = this.far, n = this.near, all = f.n + n.n; f.need(all); f.a.set(n.a.subarray(0, n.n * 16), f.n * 16); n.geo.instanceCount = n.n; n.upload(n.n); f.upload(all); }
  clear() { this.near.n = this.far.n = 0; }
}
/** Detail switch-over distance. Shrinks when a crowd would cost too many triangles. */
const LOD = { x: 0, y: 0, z: 0, d2: 1e9, d: 60, tris: 0, ms: 0.015, k: 1 }, BUDGET = [0, 1.4e6, 2.6e6];
const lerpA = (a: number, b: number, k: number) => { let d = (b - a) % (Math.PI * 2); if (d > Math.PI) d -= Math.PI * 2; if (d < -Math.PI) d += Math.PI * 2; return a + d * k; };
type C3 = [number, number, number]; const GO: C3 = [0.05, 0.58, 0.14], FIGHT: C3 = [0.85, 0.07, 0.03], WORK: C3 = [0.75, 0.4, 0.05];
/** Route colours by order. */
const PLAN: Record<string, C3> = { rally: [0.12, 0.66, 0.24], move: GO, follow: GO, amove: FIGHT, attack: FIGHT, patrol: [0.08, 0.42, 0.75], gather: [0.1, 0.32, 0.85], return: [0.1, 0.32, 0.85], build: WORK, construct: WORK, repair: WORK }, QUIET = new Set(['gather', 'return', 'construct', 'hold']);
const GREY = new THREE.Color(0x777777), R = Math.random;

export class View {
  gl: THREE.WebGLRenderer; scene = new THREE.Scene(); cam = new THREE.PerspectiveCamera(34, 1, 2, 400); w: World; me: number;
  tx = 0; tz = 0; dist = 32; want = 32; cx = 0; cz = 0; shake = 0; time = 0; quality: number;
  flocks: Record<string, Flock> = {}; vis = new Map<number, Vis>(); corpses: Corpse[] = []; bolts: Bolt[] = [];
  parts = new Particles(); beam = beams(); mark = marks(); bar = bars(); line = lines(); bars: 0 | 1 | 2 = 0; blinks: { id: number; t: number; c: THREE.Color }[] = []; paint: MapPainter; fog: Uint8Array; fogF: Float32Array; fogTex: THREE.DataTexture;
  cols: THREE.Color[]; sun: THREE.DirectionalLight; composer: EffectComposer; bloom: UnrealBloomPass; grade: ShaderPass; pings: { x: number; y: number; t: number; c: THREE.Color; r: number }[] = [];
  selected = new Set<number>(); hover = 0; ghost: { id: string; cx: number; cy: number; ok: boolean } | null = null; showBars = false; hearing: (e: Ev, x: number, z: number) => void = () => {}; ash: THREE.Points; disposed = false;
  aimRange: { x: number; y: number; r: number } | null = null; glowSpots: { x: number; y: number }[] = [];

  constructor(canvas: HTMLCanvasElement, w: World, me: number, quality = 2) {
    this.w = w; this.me = me; this.quality = quality;
    this.gl = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance' }); this.gl.shadowMap.enabled = quality > 0; this.gl.shadowMap.type = THREE.PCFShadowMap; this.gl.toneMapping = THREE.NoToneMapping; this.gl.info.autoReset = false;
    this.cols = w.players.map(p => new THREE.Color(TEAM[p.color % TEAM.length]));
    const n = w.n; U.uSize.value = n; U.uNoise.value ??= noiseTexture(); U.uPanel.value ??= panelTexture(); this.paint = new MapPainter(n);
    this.fog = new Uint8Array(n * n); this.fogF = new Float32Array(n * n); this.fogTex = new THREE.DataTexture(this.fog, n, n, THREE.RedFormat); this.fogTex.magFilter = this.fogTex.minFilter = THREE.LinearFilter; U.uFog.value = this.fogTex;
    this.scene.background = new THREE.Color(0x040302);
    this.sun = new THREE.DirectionalLight(0xffe4c8, 3.7); this.sun.castShadow = true; const s = quality > 1 ? 2048 : 1024; this.sun.shadow.mapSize.set(s, s); this.sun.shadow.bias = -0.0006; this.sun.shadow.normalBias = 0.03; this.scene.add(this.sun, this.sun.target);
    const rim = new THREE.DirectionalLight(0x86a0cc, 1.5); rim.position.set(30, 26, -34); this.scene.add(rim, new THREE.HemisphereLight(0x8a8680, 0x2a1d18, 0.35)); this.sky(); this.terrain();
    for (const id of MODEL_IDS) { const d = DEFS[id], f = new Flock(id, d?.tags.includes('bio') ? 0.07 : id === 'juggernaut' ? 0.1 : 0); this.flocks[id] = f; this.scene.add(...f.meshes); }
    this.scene.add(this.parts.mesh, this.beam.mesh, this.mark.mesh, this.bar.mesh, this.line.mesh); this.ash = this.makeAsh(); this.scene.add(this.ash); this.props();
    const rt = new THREE.WebGLRenderTarget(4, 4, { type: THREE.HalfFloatType, samples: quality > 0 ? 4 : 0 }); this.composer = new EffectComposer(this.gl, rt); this.composer.addPass(new RenderPass(this.scene, this.cam));
    this.bloom = new UnrealBloomPass(new THREE.Vector2(4, 4), 0.34, 0.4, 1.1); if (quality > 0) this.composer.addPass(this.bloom);
    this.grade = new ShaderPass({ uniforms: { tDiffuse: { value: null }, uT: { value: 0 }, uHurt: { value: 0 } }, vertexShader: 'varying vec2 u; void main(){ u=uv; gl_Position=vec4(position.xy,0.0,1.0); }',
      fragmentShader: `uniform sampler2D tDiffuse; uniform float uT,uHurt; varying vec2 u; vec3 aces(vec3 x){ return clamp((x*(2.51*x+0.03))/(x*(2.43*x+0.59)+0.14),0.0,1.0); }
        void main(){ vec3 c=texture2D(tDiffuse,u).rgb; vec2 d=u-0.5; float v=1.0-dot(d,d)*1.05; c*=v*vec3(1.05,1.0,0.95); c=aces(c*1.15); float l=dot(c,vec3(0.3,0.59,0.11)); c=mix(vec3(l),c,1.04); c.r+=uHurt*dot(d,d)*0.6;
          c=mix(c*12.92,1.055*pow(max(c,vec3(0.0)),vec3(1.0/2.4))-0.055,step(0.0031308,c)); float n=fract(sin(dot(gl_FragCoord.xy+uT*61.0,vec2(12.9898,78.233)))*43758.5453); c+=(n-0.5)*0.022; gl_FragColor=vec4(c,1.0); }` }); this.composer.addPass(this.grade);
    const hq = w.blds.find(b => b.owner === me && b.d.id === 'hq') ?? w.blds[0]; this.tx = this.cx = hq?.x ?? n / 2; this.tz = this.cz = hq?.y ?? n / 2; this.resize(); this.fogTick(1);
    // draw one of everything out of sight, so no shader compiles mid-battle
    for (const id in this.flocks) this.flocks[id].push(this.cx, -60, this.cz, 0, 0, 0, 0, 0, GREY, 0, 1, 0, 0, 0); this.flash(this.cx, -60, 1, 0, 0, 0, 0, 0.1); this.parts.add(0, this.cx, -60, this.cz, 0, 0, 0, 0.1, 0.1, 0.1, 0, 0, 0); this.pings.push({ x: this.cx, y: this.cz, t: -0.4, c: new THREE.Color(0), r: 0.1 }); this.frame(0.001, 1);
  }
  private sharp = 1; private sharpAt = 3; private calm = 10;
  /** Trade sharpness for speed when a fight is too heavy, and win it back once it has been smooth for a while. */
  private adapt() {
    if (this.time < this.sharpAt || !this.quality) return;
    if (LOD.ms > 0.0185 && this.sharp > 0.6) { if (this.time < this.sharpAt + 6 && this.sharp < 1) this.calm = Math.min(80, this.calm * 1.5); this.sharp = Math.max(0.6, this.sharp * 0.84); this.sharpAt = this.time + 0.8; this.good = this.time; this.resize(); }
    else if (LOD.ms > 0.0175) this.good = this.time; else if (this.sharp < 1 && this.time - this.good > this.calm) { this.sharp = Math.min(1, this.sharp / 0.84); this.good = this.time; this.sharpAt = this.time + 0.8; this.resize(); }
  }
  private good = 0;
  resize() {
    const c = this.gl.domElement, w = c.clientWidth || innerWidth, h = c.clientHeight || innerHeight, pr = Math.min(devicePixelRatio, [1, 1.25, 1.75][this.quality], Math.max(0.75, Math.sqrt([1.6e6, 2.6e6, 4e6][this.quality] / (w * h)))) * this.sharp; // large windows render at a capped pixel count
    this.gl.setPixelRatio(pr); this.gl.setSize(w, h, false); this.composer.setPixelRatio(pr); this.composer.setSize(w, h); this.cam.aspect = w / h; this.cam.updateProjectionMatrix();
  }
  /** Smoke-choked sky with a low amber sun, used for reflections and fill. */
  private sky() { this.scene.environment = skyEnv(this.gl); this.scene.environmentIntensity = 0.75; }
  /** Ground height at a world position. */
  h(x: number, y: number) {
    const n = this.w.n, V = n + 1, H = this.w.map.h; x = Math.max(0, Math.min(n - 0.001, x)); y = Math.max(0, Math.min(n - 0.001, y)); const i = x | 0, j = y | 0, fx = x - i, fy = y - j;
    const a = H[j * V + i], b = H[j * V + i + 1], c = H[(j + 1) * V + i], d = H[(j + 1) * V + i + 1]; return a + (b - a) * fx + (c - a) * fy + (a - b - c + d) * fx * fy;
  }
  private terrain() {
    const n = this.w.n, k = this.quality > 0 ? 3 : 2, S = n * k, V = S + 1, pos = new Float32Array(V * V * 3), T = this.w.nav.terrain;
    for (let j = 0; j < V; j++) for (let i = 0; i < V; i++) {
      const x = i / k, y = j / k, c = Math.min(n - 1, y | 0) * n + Math.min(n - 1, x | 0); let h = this.h(x, y);
      // round off the stair-stepped rim of lava chasms
      if (Math.min(this.h(x - 1, y), this.h(x + 1, y), this.h(x, y - 1), this.h(x, y + 1), h) < -0.8) { h = 0; for (let b = -2; b <= 2; b++) for (let a = -2; a <= 2; a++) h += this.h(x + a * 0.55, y + b * 0.55) / 25; }
      if (T[c]) h += (noise(x * 1.1, y * 1.1, 21) - 0.5) * 0.7; else h += (noise(x * 0.7, y * 0.7, 23) - 0.5) * 0.07;
      if (h < -1.2) h -= 1.2 * noise(x * 0.5, y * 0.5, 4);
      // jitter cliff vertices so edges look broken rather than stepped
      const jx = T[c] && i % V && i < S ? (hash2(i, j, 1) - 0.5) * 0.22 : 0, jy = T[c] && j && j < S ? (hash2(i, j, 2) - 0.5) * 0.22 : 0, q = (j * V + i) * 3; pos[q] = x + jx; pos[q + 1] = h; pos[q + 2] = y + jy;
    }
    const idx = new Uint32Array(S * S * 6); let q = 0; for (let j = 0; j < S; j++) for (let i = 0; i < S; i++) { const a = j * V + i; idx[q++] = a; idx[q++] = a + V; idx[q++] = a + 1; idx[q++] = a + 1; idx[q++] = a + V; idx[q++] = a + V + 1; }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); g.setIndex(new THREE.BufferAttribute(idx, 1)); g.computeVertexNormals(); const m = new THREE.Mesh(g, groundMaterial()); m.receiveShadow = true; m.castShadow = this.quality > 1; this.scene.add(m);
    for (let j = 1; j < n; j += 2) for (let i = 1; i < n; i += 2) if (this.w.height[j * n + i] < -2.4) this.glowSpots.push({ x: i, y: j });
  }
  private statics: { f: string; v: number[] }[] = [];
  private props() {
    const w = this.w; for (const p of w.map.props) { const c = w.nav.cell(p.x, p.y), t = w.nav.terrain[c]; if (this.h(p.x, p.y) < -0.6) continue; const f = t ? (p.s > 1.12 ? 'ruin' : p.s > 0.85 ? 'spire' : 'rock') : p.s > 1.32 ? 'wreck' : 'rock', s = p.s; if (!t && f === 'rock' && s > 0.7) continue; this.statics.push({ f, v: [p.x, this.h(p.x, p.y) - (t ? 0.1 : f === 'rock' ? 0.28 : 0.05), p.y, p.r] }); }
  }
  private makeAsh() {
    const n = 700, p = new Float32Array(n * 3); for (let i = 0; i < n * 3; i++) p[i] = R(); const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(p, 3));
    const m = new THREE.Points(g, new THREE.ShaderMaterial({ transparent: true, depthWrite: false, uniforms: { uTime: U.uTime, uFog: U.uFog, uSize: U.uSize, uC: { value: new THREE.Vector3() } }, vertexShader: 'uniform float uTime,uSize; uniform sampler2D uFog; uniform vec3 uC; varying float a; void main(){ vec3 b=vec3(60.0,14.0,50.0); vec3 v=position*b+vec3(uTime*(0.7+position.y),-uTime*0.5*(0.5+position.x),sin(uTime*0.4+position.x*40.0)); v=mod(v-uC,b)-b*0.5+uC; v.y+=2.0-uC.y+5.0; a=(0.25+0.5*fract(position.x*91.0))*texture2D(uFog,v.xz/uSize).r; vec4 m=viewMatrix*vec4(v,1.0); gl_PointSize=clamp(70.0/-m.z,1.0,4.0); gl_Position=projectionMatrix*m; }', fragmentShader: 'varying float a; void main(){ vec2 q=gl_PointCoord-0.5; if(dot(q,q)>0.25) discard; gl_FragColor=vec4(vec3(0.42,0.38,0.36),a*0.5); }' })); m.frustumCulled = false; m.renderOrder = 8; return m;
  }
  /** Soften the visibility grid and ease it over time. */
  fogTick(k: number) {
    const n = this.w.n, v = this.w.vis[this.me], F = this.fogF, O = this.fog; if (!v) { O.fill(255); this.fogTex.needsUpdate = true; return; }
    const L = (c: number) => v[c] === 2 ? 1 : v[c] === 1 ? 0.36 : 0.0;
    for (let j = 1; j < n - 1; j++) for (let i = 1; i < n - 1; i++) { const c = j * n + i, t = (L(c) * 2 + L(c - 1) + L(c + 1) + L(c - n) + L(c + n)) / 6; F[c] += (t - F[c]) * k; O[c] = F[c] * 255; } this.fogTex.needsUpdate = true;
  }
  seen(x: number, y: number) { const v = this.w.vis[this.me]; return !v || v[this.w.nav.cell(x, y)] === 2; }
  onScreen(x: number, z: number, pad = 6) { const r = this.dist * 0.95 + pad; return Math.abs(x - this.cx) < r * this.cam.aspect * 0.62 && z > this.cz - r && z < this.cz + r * 0.7; }

  // ---------- events ----------
  private alt(e: Ent) { return e.kind === 0 && e.d.air ? this.vis.get(e.id)?.alt ?? AIR : this.h(e.x, e.y); }
  private aimPoint(id: number | undefined, x: number, y: number, air?: boolean): [number, number, number] {
    const e = id ? this.w.ents.get(id) : undefined; if (!e) return [x, air ? AIR : this.h(x, y) + 0.4, y];
    if (e.kind === 1) { const s = e.s * 0.32; return [e.x + (R() - 0.5) * s * 2, this.h(e.x, e.y) + 0.5 + R() * 0.8, e.y + (R() - 0.5) * s * 2]; } return [e.x, this.alt(e) + (e.d.air ? 0 : e.d.large ? 0.6 : 0.7), e.y];
  }
  events(evs: Ev[]) {
    const P = this.parts;
    for (const e of evs) {
      const vis = this.seen(e.x, e.y); if (vis || e.p === this.me) this.hearing(e, e.x, e.y); if (!vis) { if (e.t === 'fire' && e.tid && this.seen(e.tx!, e.ty!)) { /* incoming from the dark */ } else continue; }
      const on = this.onScreen(e.x, e.y, 14);
      if (e.t === 'fire') {
        const u = this.w.ents.get(e.id!), v = this.vis.get(e.id!); if (!u || !on && !this.onScreen(e.tx!, e.ty!, 8)) continue; const m = MUZZLE[e.d!] ?? [0.5, 0.6, 0], a = Math.atan2(e.tx! - e.x, e.ty! - e.y), side = m[2] * (e.d === 'juggernaut' || e.d === 'wasp' || e.d === 'falcon' || e.d === 'sentry' || e.d === 'warden' ? ((u.cd + this.w.tickN) & 1 ? 1 : -1) : 1);
        const mx = e.x + Math.sin(a) * m[0] + Math.cos(a) * side, mz = e.y + Math.cos(a) * m[0] - Math.sin(a) * side, my = this.alt(u) + m[1]; if (v) { v.rc = 1; v.t = a; }
        if (e.fx === 'sword') {
          if (v) v.sw = this.time; const t = this.w.ents.get(e.tid!), hx = (e.x + e.tx!) / 2, hz = (e.y + e.ty!) / 2, hy = this.h(hx, hz) + 0.85; if (t) for (let i = 0; i < 7; i++) P.add(2, hx, hy, hz, Math.sin(a) * 1.5 + (R() - 0.5) * 5, 1 + R() * 3.5, Math.cos(a) * 1.5 + (R() - 0.5) * 5, 0.22 + R() * 0.2, 0.05, 0.02, 6, 4.2, 1.8, 1, -11);
          this.flash(hx, hz, 1.6, 1, 0.8, 0.5, 0.5, 0.1); this.slashes.push({ x: e.x, z: e.y, a, t0: this.time, s: R() < 0.5 ? 1 : -1 }); continue;
        }
        const big = e.fx === 'cannon' || e.fx === 'heavy' || e.fx === 'artillery'; const s = big ? 0.62 : e.fx === 'rifle' ? 0.2 : 0.3;
        if (e.fx === 'tool') { for (let i = 0; i < 4; i++) P.add(2, mx, my, mz, (R() - 0.5) * 4, R() * 3, (R() - 0.5) * 4, 0.3, 0.05, 0.03, 3, 2, 0.8, 1, -9); continue; }
        if (e.fx !== 'bomb') { P.add(1, mx, my, mz, Math.sin(a) * 2, 0, Math.cos(a) * 2, big ? 0.16 : 0.08, s, s * 1.4, 5, 3, 1.2); this.flash(mx, mz, big ? 5.5 : 2.6, 1, 0.62, 0.28, big ? 1.3 : 0.45, big ? 0.12 : 0.06); }
        if (big) for (let i = 0; i < 6; i++) P.add(0, mx, my, mz, Math.sin(a) * (2 + R() * 3) + R() - 0.5, R() * 0.7, Math.cos(a) * (2 + R() * 3) + R() - 0.5, 0.9 + R() * 0.6, 0.25, 0.9, 0.3, 0.29, 0.28, 2.4);
        const t = this.aimPoint(e.tid, e.tx!, e.ty!, e.tair), L = Math.hypot(t[0] - mx, t[1] - my, t[2] - mz);
        if (e.fx === 'rifle' || e.fx === 'auto' || e.fx === 'shotgun') {
          const k = e.fx === 'shotgun' ? 5 : e.fx === 'auto' ? 3 : 2; for (let i = 0; i < k; i++) { const j = e.fx === 'shotgun' ? 0.7 : 0.3, q = [t[0] + (R() - 0.5) * j, t[1] + (R() - 0.5) * j, t[2] + (R() - 0.5) * j]; this.bolts.push({ x0: mx, y0: my, z0: mz, x1: q[0], y1: q[1], z1: q[2], t0: this.time + (e.fx === 'shotgun' ? 0 : i * 0.055), dur: L / 55, w: e.fx === 'auto' ? 0.05 : 0.034, len: 1.3, c: e.fx === 'auto' ? [6, 3.2, 1] : [5, 3.6, 1.6], hit: () => this.spark(q[0], q[1], q[2], a, 2) }); }
        }
      } else if (e.t === 'hit') { if (on) this.boom(e.fx!, e.x, e.y, e.tair ? this.aimPoint(e.tid, e.x, e.y, true)[1] : this.h(e.x, e.y) + (e.r ? 0.1 : 0.6), e.r ?? 0, !!e.tair); }
      else if (e.t === 'death') this.die(e, on);
      else if (e.t === 'boost') { if (on) for (let i = 0; i < 8; i++) P.add(2, e.x, this.h(e.x, e.y) + 0.6, e.y, (R() - 0.5) * 3, R() * 4, (R() - 0.5) * 3, 0.5, 0.07, 0.04, 4, 0.6, 0.3, 1, -5); }
      else if (e.t === 'built') { for (let i = 0; i < 26; i++) { const a = R() * 6.28, r = DEFS[e.d!].size / 2; P.add(0, e.x + Math.sin(a) * r, this.h(e.x, e.y) + 0.1, e.y + Math.cos(a) * r, Math.sin(a) * 2, 0.5, Math.cos(a) * 2, 1.2, 0.3, 1.3, 0.3, 0.3, 0.32, 1.5); } }
      else if (e.t === 'scan') { this.pings.push({ x: e.x, y: e.y, t: this.time, c: new THREE.Color(0x6fd8ff), r: 10 }); this.flash(e.x, e.y, 13, 0.4, 0.8, 1, 0.8, 2.5); }
    }
  }
  private slashes: { x: number; z: number; a: number; t0: number; s: number }[] = [];
  private flashes: { x: number; z: number; r: number; c: [number, number, number]; k: number; t0: number; d: number }[] = [];
  flash(x: number, z: number, r: number, cr: number, cg: number, cb: number, k: number, d: number) { if (this.flashes.length < 700) this.flashes.push({ x, z, r, c: [cr, cg, cb], k, t0: this.time, d }); }
  private spark(x: number, y: number, z: number, a: number, k: number) { for (let i = 0; i < k; i++) this.parts.add(2, x, y, z, -Math.sin(a) * 2 + (R() - 0.5) * 4, 1 + R() * 3, -Math.cos(a) * 2 + (R() - 0.5) * 4, 0.25 + R() * 0.2, 0.05, 0.03, 4, 2.4, 0.9, 1, -10); }
  boom(fx: string, x: number, z: number, y: number, splash: number, air: boolean) {
    const P = this.parts, big = fx === 'artillery' || fx === 'bomb' ? 1.7 : fx === 'cannon' ? 0.85 : fx === 'heavy' ? 0.7 : fx === 'rocket' ? 0.55 : 0.45;
    for (let i = 0; i < 2 + big * 6; i++) { const a = R() * 6.28, s = R() * 2.6 * big; P.add(1, x, y + 0.1, z, Math.sin(a) * s, R() * 2.2 * big, Math.cos(a) * s, 0.25 + R() * 0.3 * big, 0.2 * big, 0.6 * big, 4.5, 2.2, 0.7, 2.5); }
    for (let i = 0; i < 5 * big; i++) { const a = R() * 6.28, s = R() * 1.6 * big; P.add(0, x, y + 0.2, z, Math.sin(a) * s, 0.6 + R() * 1.4, Math.cos(a) * s, 1.1 + R() * big, 0.35 * big, 1.25 * big, 0.17, 0.16, 0.155, 1.6, 0.1, 0.05); }
    for (let i = 0; i < 8 * big; i++) { const a = R() * 6.28, s = 2 + R() * 6 * big; P.add(2, x, y + 0.1, z, Math.sin(a) * s, 2 + R() * 5, Math.cos(a) * s, 0.4 + R() * 0.5, 0.07, 0.03, 5, 2.4, 0.7, 1.2, -11); }
    this.flash(x, z, 3 + big * 4.5, 1, 0.5, 0.17, 0.8 + big * 0.6, 0.28 + big * 0.15); if (!air) this.paint.scorch(x, z, 0.5 + big * 0.9, 0.35 + big * 0.2); if (big > 1.5) this.shake = Math.min(0.6, this.shake + 0.16);
  }
  private die(e: Ev, on: boolean) {
    const d = DEFS[e.d!], v = this.vis.get(e.id!), P = this.parts, y = d.air ? AIR : this.h(e.x, e.y), bio = d.tags.includes('bio');
    if (e.s === 'scrap') { for (let i = 0; i < 20; i++) P.add(0, e.x + (R() - 0.5) * d.size, y + 0.3, e.y + (R() - 0.5) * d.size, R() - 0.5, 1, R() - 0.5, 1.5, 0.4, 1.4, 0.3, 0.3, 0.3); return; }
    this.corpses.push({ d: e.d!, x: e.x, y, z: e.y, a: v?.a ?? 0, t: v?.t ?? 0, born: this.time, col: this.cols[e.p!], bio, air: !!d.air, size: d.kind === 'building' ? d.size : d.radius, fx: v ? Math.sin(v.a) : 0, fz: v ? Math.cos(v.a) : 0 }); if (this.corpses.length > 220) this.corpses.shift(); if (!on) return;
    if (bio) { for (let i = 0; i < 6; i++) P.add(0, e.x, y + 0.6, e.y, (R() - 0.5) * 2, R() * 1.5, (R() - 0.5) * 2, 0.6, 0.15, 0.4, 0.32, 0.03, 0.02, 2); this.paint.scorch(e.x, e.y, 0.5, 0.35); return; }
    const s = d.kind === 'building' ? d.size * 0.55 : d.radius * 1.15;
    for (let i = 0; i < 16 * s; i++) { const a = R() * 6.28, q = R() * 3.4 * s; P.add(1, e.x + (R() - 0.5) * s, y + 0.4 + R() * s * 0.5, e.y + (R() - 0.5) * s, Math.sin(a) * q, R() * 3.5, Math.cos(a) * q, 0.4 + R() * 0.55, 0.35 * s, 1.15 * s, 5, 2.2, 0.6, 2.6, 0, R() * 0.18 * s); }
    for (let i = 0; i < 12 * s; i++) { const a = R() * 6.28, q = R() * 1.8 * s; P.add(0, e.x, y + 0.5, e.y, Math.sin(a) * q, 0.8 + R() * 2, Math.cos(a) * q, 2 + R() * 1.8, 0.5 * s, 1.8 * s, 0.13, 0.125, 0.12, 1.3, 0.15, R() * 0.3); }
    for (let i = 0; i < 26 * s; i++) { const a = R() * 6.28, q = 3 + R() * 8; P.add(2, e.x, y + 0.5, e.y, Math.sin(a) * q, 3 + R() * 7, Math.cos(a) * q, 0.6 + R() * 0.8, 0.09, 0.04, 6, 2.6, 0.7, 0.9, -11); }
    this.flash(e.x, e.y, 5 + s * 4, 1, 0.48, 0.16, 1.9, 0.7); if (!d.air) this.paint.scorch(e.x, e.y, 0.8 + s * 1.25, 0.75); this.shake = Math.min(0.7, this.shake + s * 0.09);
  }

  // ---------- frame ----------
  frame(dt: number, alpha: number) {
    const w = this.w, me = this.me, P = this.paint, fl = this.flocks, B = this.beam, K = this.mark, H = this.bar, now = this.time += dt; U.uTime.value = now; const ease = 1 - Math.exp(-dt * 14);
    this.want = Math.max(15, Math.min(58, this.want)); this.dist += (this.want - this.dist) * (1 - Math.exp(-dt * 9)); const n = w.n; this.tx = Math.max(4, Math.min(n - 4, this.tx)); this.tz = Math.max(4, Math.min(n - 2, this.tz)); this.cx += (this.tx - this.cx) * (1 - Math.exp(-dt * 18)); this.cz += (this.tz - this.cz) * (1 - Math.exp(-dt * 18));
    this.shake *= Math.exp(-dt * 6); const sx = (R() - 0.5) * this.shake, sy = (R() - 0.5) * this.shake, gy = 0.7, pit = 0.93 + (this.dist - 34) * 0.003; this.cam.position.set(this.cx + sx, gy + Math.sin(pit) * this.dist + sy, this.cz + Math.cos(pit) * this.dist); this.cam.lookAt(this.cx + sx, gy, this.cz); this.cam.updateMatrixWorld();
    const r = this.dist * 0.95 + 5, sh = this.sun.shadow.camera; const q = r * 2 / 2048 * 4; const lx = Math.round(this.cx / q) * q, lz = Math.round((this.cz - r * 0.12) / q) * q; this.sun.position.set(lx - 34, 31, lz + 13); this.sun.target.position.set(lx, 0, lz); if (sh.right !== r) { sh.left = -r; sh.right = r; sh.top = r; sh.bottom = -r; sh.near = 1; sh.far = 110; sh.updateProjectionMatrix(); }
    ((this.ash.material as THREE.ShaderMaterial).uniforms.uC.value as THREE.Vector3).set(this.cx, 5, this.cz); this.fogTick(1 - Math.exp(-dt * 7)); this.adapt(); B.begin();
    const c0 = this.cam.position; LOD.x = c0.x; LOD.y = c0.y; LOD.z = c0.z; if (dt > 0.004 && dt < 0.2) LOD.ms += (dt - LOD.ms) * 0.06; LOD.k = Math.max(0.12, Math.min(1, LOD.k * (LOD.ms > 0.0178 ? 0.975 : 1.004))); const cap = this.quality ? Math.min(75, this.dist * Math.min(3, Math.sqrt(BUDGET[this.quality] * LOD.k / Math.max(1, LOD.tris)) * 1.12)) : 0; LOD.d += (cap - LOD.d) * (cap < LOD.d ? 0.3 : 0.05); LOD.d2 = LOD.d * LOD.d; LOD.tris = 0; for (const id in fl) fl[id].clear(); K.begin(); H.begin(); this.line.begin();

    for (const s of this.statics) if (this.onScreen(s.v[0], s.v[2], 5)) fl[s.f].push(s.v[0], s.v[1], s.v[2], s.v[3], s.v[3], 0, 0, 0, GREY, 0, 1, 0, 0, 0);
    for (const g of this.glowSpots) if (this.onScreen(g.x, g.y, 6)) { P.light(g.x, g.y, 4.4, 1, 0.24, 0.05, 0.075 + 0.015 * Math.sin(now * 1.3 + g.x)); if (R() < dt * 0.35) this.parts.add(2, g.x + R(), -2, g.y + R(), (R() - 0.5) * 0.6, 1 + R(), (R() - 0.5) * 0.6, 2.5, 0.05, 0.02, 4, 1.2, 0.2, 0.2, 0.4); }
    const ringC = (o: number): [number, number, number] => o === me ? [0.05, 0.62, 0.15] : o < 0 ? [0.62, 0.5, 0.1] : w.ally(me, o) ? [0.08, 0.32, 0.8] : [0.85, 0.06, 0.03];
    const ring = (e: Ent, x: number, z: number, rad: number, k: number) => { const [a, b, c] = ringC(e.owner), y = this.h(x, z); const tilt = (v: number) => e.kind === 0 && e.d.air ? 0 : Math.max(-0.5, Math.min(0.5, v)); K.push(x, y + 0.1, z, rad, tilt(this.h(x + 0.5, z) - this.h(x - 0.5, z)), tilt(this.h(x, z + 0.5) - this.h(x, z - 0.5)), a, b, c, k, 5, 0); };
    const barOn = (e: Ent, sel: boolean, hv: boolean) => sel || hv || this.showBars || this.bars === 0 || this.bars === 1 && e.hp < e.d.hp;

    for (const e of w.res) {
      if (e.vent) continue; const v = w.vis[me]; if (v && !v[w.nav.cell(e.x, e.y)] || !this.onScreen(e.x, e.y, 5)) continue; const y = this.h(e.x, e.y), al = e.d.id === 'alloy', s = al ? 0.55 + 0.45 * Math.min(1, e.amt / 1000) : 1;
      fl[e.d.id].push(e.x, y - (1 - s) * 0.7, e.y, (e.id * 1.7) % 6.28, 0, 0, 0, 0, GREY, 0, 1, 0, 0, 0); if (al) P.light(e.x, e.y, 2.8, 0.2, 0.5, 1, 0.42); else { P.light(e.x, e.y, 3.4, 0.15, 1, 0.75, 0.42); if (R() < dt * 5 && this.seen(e.x, e.y)) this.parts.add(0, e.x, y + 0.2, e.y, R() - 0.5, 1.2, R() - 0.5, 2.4, 0.3, 1.1, 0.08, 0.42, 0.34, 0.3); }
      if (this.selected.has(e.id) || this.hover === e.id) ring(e, e.x, e.y, e.s * 0.62, this.selected.has(e.id) ? 1 : 0.5);
    }
    const drawB = (id: number, d: Ent['d'], x: number, yy: number, owner: number, e: Ent | null) => {
      if (!this.onScreen(x, yy, 7)) return; const y = this.h(x, yy), c = this.cols[owner], prog = e ? e.prog : 1; let v = this.vis.get(id); if (!v) this.vis.set(id, v = { a: 0, t: 0.6, ph: 0, mv: 0, rc: 0, h: y, tick: 0, pitch: 0, roll: 0, track: 0, alt: 0 });
      if (e && d.weapons.length) { const t = e.tgt ? w.ents.get(e.tgt) : undefined; v.t = t ? lerpA(v.t, Math.atan2(t.x - e.x, t.y - e.y), ease) : v.t + dt * 0.35; } v.rc *= Math.exp(-dt * 12);
      fl[d.id].push(x, y, yy, 0, v.t, 0, 0, v.rc, c, 0, prog, 0, 0, 0);
      if (prog >= 1) { if (d.id === 'extractor') P.light(x, yy, 4.2, 0.15, 1, 0.75, 0.6); else { P.light(x, yy + d.size * 0.5, d.size * 1.25, 1, 0.62, 0.3, 0.62); P.light(x, yy, d.size * 1.2, c.r, c.g, c.b, 0.35); } } else P.light(x, yy, d.size, 1, 0.55, 0.2, 0.5);
      if (e && prog >= 1 && this.seen(x, yy)) {
        const f = e.hp / d.hp; if (f < 0.6 && R() < dt * (f < 0.3 ? 14 : 5)) { const a = x + (R() - 0.5) * d.size * 0.6, b = yy + (R() - 0.5) * d.size * 0.6; this.parts.add(0, a, y + 1.2, b, 0.4, 1.4, 0, 2.6, 0.4, 1.5, 0.1, 0.1, 0.1, 0.3); if (f < 0.35) { this.parts.add(1, a, y + 1, b, 0, 1.2, 0, 0.7, 0.45, 0.2, 3.6, 1.4, 0.3, 0.5); P.light(a, b, 4, 1, 0.4, 0.1, 0.5); } }
        const st = STACKS[d.id]; if (st) for (const [a, b, c, k] of st) if (R() < dt * k) this.parts.add(0, x + a, y + b, yy + c, 0.4, 1, 0.1, 3, 0.22, 1.1, 0.13, 0.12, 0.11, 0.3);
      }
      if (e && (this.selected.has(e.id) || this.hover === e.id)) ring(e, x, yy, d.size * 0.76, this.selected.has(e.id) ? 1 : 0.5);
      if (e && (barOn(e, this.selected.has(e.id), this.hover === e.id) || prog < 1)) { const f = Math.max(0, e.hp / d.hp); H.push(x, y + Math.min(fl[d.id].h, d.size * 0.5 + 1) + 0.5, yy, d.size * 0.36, 0.085, f, 1.2 - f, 0.2 + f * 0.7, 0.18); if (e.owner === me && (prog < 1 || e.queue[0])) H.push(x, y + Math.min(fl[d.id].h, d.size * 0.5 + 1) + 0.28, yy, d.size * 0.36, 0.05, prog < 1 ? prog : e.qp / e.queue[0].t, 0.35, 0.75, 1); }
    };
    for (const b of w.blds) if (w.visible(me, b)) drawB(b.id, b.d, b.x, b.y, b.owner, b); const gh = w.ghosts[me]; if (gh) for (const g of gh.values()) { const b = w.ents.get(g.id); if (!b || !w.visible(me, b)) drawB(g.id, g.d, g.x, g.y, g.owner, null); }

    for (const u of w.units) {
      const x = u.px + (u.x - u.px) * alpha, z = u.py + (u.y - u.py) * alpha; let v = this.vis.get(u.id); if (!v) { const a = Math.atan2(u.fx, u.fy); this.vis.set(u.id, v = { a, t: a, ph: R() * 6, mv: 0, rc: 0, h: this.h(x, z), tick: 0, pitch: 0, roll: 0, track: 0, alt: u.d.air ? AIR : 0 }); }
      v.tick = w.tickN; if (!this.seen(u.x, u.y)) continue; const sp = Math.hypot(u.x - u.px, u.y - u.py), a = Math.atan2(u.fx, u.fy), pa = v.a; v.a = lerpA(v.a, a, u.d.large ? ease * 0.6 : ease); if (!this.onScreen(x, z, 4)) continue;
      const d = u.d, bio = d.tags.includes('bio'), c = this.cols[u.owner], t = u.tgt ? w.ents.get(u.tgt) : undefined; v.t = lerpA(v.t, t && !d.heal ? Math.atan2(t.x - u.x, t.y - u.y) : v.a, ease * 0.8); const mv = Math.min(1, sp * TPS / 1.2); v.mv += (mv - v.mv) * ease; v.ph += sp * TPS * dt * (d.id === 'juggernaut' ? 2.1 : 4.6); v.rc *= Math.exp(-dt * (bio ? 22 : 9));
      let y: number; const gh2 = this.h(x, z);
      if (d.air) { const tg = Math.max(gh2, 0) * 0.5 + AIR + Math.sin(now * 1.4 + u.id) * 0.08; v.alt += (tg - v.alt) * (1 - Math.exp(-dt * 3)); y = v.alt; let tr = (v.a - pa) / Math.max(dt, 0.001) * -0.22; tr = Math.max(-0.6, Math.min(0.6, tr)); v.roll += (tr - v.roll) * ease * 0.4; v.pitch += (v.mv * 0.16 - v.pitch) * ease * 0.4; }
      else { v.h += (gh2 - v.h) * Math.min(1, dt * 25); y = Math.max(gh2, v.h); const fx = Math.sin(v.a), fz = Math.cos(v.a), k = d.radius; const pt = bio ? 0 : Math.atan2(this.h(x - fx * k, z - fz * k) - this.h(x + fx * k, z + fz * k), k * 2), rl = bio ? 0 : Math.atan2(this.h(x + fz * k, z - fx * k) - this.h(x - fz * k, z + fx * k), k * 2); v.pitch += (pt - v.pitch) * ease; v.roll += (rl - v.roll) * ease; }
      const duel = v.sw !== undefined && now - v.sw < 1.5; if (!duel) v.sw = undefined;
      fl[d.id].push(x, y, z, v.a, d.weapons.length || !bio ? v.t : v.a, v.ph, v.mv, duel ? -1 - Math.min(1, (now - v.sw!) / 0.55) : u.sword ? -2 : v.rc, c, u.boost > 0 ? 0.25 + 0.1 * Math.sin(now * 20) : 0, 1, 0, v.pitch, v.roll);
      const fx = Math.sin(v.a), fz = Math.cos(v.a);
      if (bio) P.light(x + fx * 0.8, z + fz * 0.8, 1.7, 1, 0.75, 0.45, 0.16); else if (d.air) { P.light(x, z, 2.4, c.r, c.g, c.b, 0.12); if (v.mv > 0.3 && R() < dt * 16) { const k = d.id === 'harrower' ? 1.2 : 1; this.parts.add(1, x - fx * k, y, z - fz * k, 0, 0, 0, 0.4, 0.2, 0.05, 2.4, 1.1, 0.4); } }
      else { P.light(x + fx * 2.3, z + fz * 2.3, 2.7, 1, 0.86, 0.6, 0.62); P.light(x + fx * 1.2, z + fz * 1.2, 1.5, 1, 0.86, 0.6, 0.35); v.track += sp * TPS * dt; if (v.track > 0.45) { v.track = 0; const k = d.radius * 0.72; if (d.id !== 'juggernaut') { P.scorch(x + fz * k, z - fx * k, 0.24, 0.13, 0.2); P.scorch(x - fz * k, z + fx * k, 0.24, 0.13, 0.2); } if (R() < 0.6) this.parts.add(0, x - fx * d.radius, gh2 + 0.1, z - fz * d.radius, R() - 0.5, 0.4, R() - 0.5, 1, 0.2, 0.75, 0.24, 0.22, 0.2, 1); } }
      if (!bio && u.hp < d.hp * 0.4 && R() < dt * 9) this.parts.add(0, x, y + 0.7, z, 0.2, 1.3, 0, 1.5, 0.2, 0.8, 0.09, 0.09, 0.09, 0.5);
      if (u.work && R() < dt * 22) { const f = u.orders[0]; const wx = x + fx * 0.75, wz = z + fz * 0.75; if (f?.t === 'gather') this.parts.add(2, wx, y + 0.55, wz, (R() - 0.5) * 3, 1 + R() * 2, (R() - 0.5) * 3, 0.35, 0.045, 0.02, 1, 2.4, 5, 1, -8); else { this.parts.add(2, wx, y + 0.6, wz, (R() - 0.5) * 4, 1 + R() * 3, (R() - 0.5) * 4, 0.4, 0.05, 0.02, 6, 4, 1.4, 1, -9); P.light(wx, wz, 2.2, 0.6, 0.8, 1, 0.9 * R()); } }
      if (u.carry) { fl[u.ckind ? 'cargoF' : 'cargoA'].push(x + fz * 0.28 + fx * 0.36, y + 1.46 + Math.abs(Math.sin(v.ph)) * 0.05, z - fx * 0.28 + fz * 0.36, v.a, 0, 0, 0, 0, GREY, 0, 1, 0, 0, 0); if (u.ckind) P.light(x, z, 1.5, 0.15, 1, 0.7, 0.5); else P.light(x, z, 1.5, 0.25, 0.55, 1, 0.5); }
      if (u.healing) { const m = w.ents.get(u.healing); if (m) { B.push(x + fx * 0.5, y + 0.8, z + fz * 0.5, m.x, this.alt(m) + 0.7, m.y, 0.06, 0.4, 2.6, 1.1, 0.8 + 0.2 * Math.sin(now * 30)); P.light(m.x, m.y, 1.8, 0.2, 1, 0.5, 0.5); } }
      const sel = this.selected.has(u.id), hv = this.hover === u.id; if (sel || hv) { ring(u, x, z, d.radius * 1.24 + 0.14, sel ? 1 : 0.5); if (d.air) B.push(x, gh2 + 0.1, z, x, y - 0.2, z, 0.025, ...ringC(u.owner), 0.35); }
      if (barOn(u, sel, hv)) { const f = Math.max(0, u.hp / d.hp); H.push(x, y + (d.air ? 0.8 : fl[d.id].h) + 0.32, z, Math.max(0.36, d.radius * 0.76), sel || hv ? 0.075 : 0.058, f, 1.2 - f, 0.2 + f * 0.7, 0.18); }
    }
    if (w.tickN % 100 === 0) for (const [id, v] of this.vis) if (!w.ents.has(id) && !(gh && gh.has(id)) && w.tickN - v.tick > 200) this.vis.delete(id);

    // wrecks and bodies
    this.corpses = this.corpses.filter(c => now - c.born < (c.bio ? 14 : c.air ? 5 : 22));
    for (const c of this.corpses) {
      if (!this.onScreen(c.x, c.z, 6) || !this.seen(c.x, c.z)) continue; const t = now - c.born, life = c.bio ? 14 : 22; let y = c.y, pitch = 0, roll = 0, x = c.x, z = c.z, burnt = 1;
      if (c.air) { y = c.y - 6 * t * t; x += c.fx * t * 2.4; z += c.fz * t * 2.4; roll = t * 3; pitch = t * 1.2; burnt = 0.8; const g = this.h(x, z); if (y < g) { this.boom('artillery', x, z, g, 0, false); c.born = -99; continue; } if (R() < 0.7) this.parts.add(0, x, y, z, 0, 0.3, 0, 1.6, 0.3, 1, 0.1, 0.1, 0.1); this.parts.add(1, x, y, z, 0, 0, 0, 0.35, 0.4, 0.1, 4, 1.6, 0.4); }
      else if (c.bio) { pitch = -Math.min(1.5, t * 5.5); burnt = 0.45; y += 0.1 - Math.max(0, t - life + 3) * 0.2; }
      else { const b = c.size > 1.4; y -= b ? Math.min(1.3, t * 0.5) : 0.08; y -= Math.max(0, t - life + 5) * 0.35; roll = b ? 0.05 : 0.07; pitch = b ? 0.04 : -0.05; if (t < 13 && R() < dt * (b ? 16 : 7)) { const o = c.size * 0.35; this.parts.add(0, x + (R() - 0.5) * o, y + 0.9, z + (R() - 0.5) * o, 0.4, 1.3, 0, 2.6, 0.3, 1.2, 0.09, 0.09, 0.09, 0.4); if (t < 9) this.parts.add(1, x + (R() - 0.5) * o, y + 0.7, z + (R() - 0.5) * o, 0, 1, 0, 0.6, 0.32, 0.1, 3.6, 1.4, 0.3, 0.6); } if (t < 9) P.light(x, z, 2.5 + c.size * 1.3, 1, 0.42, 0.12, (0.6 + 0.2 * Math.sin(now * 17 + c.x)) * (1 - t / 9)); }
      fl[c.d].push(x, y, z, c.a, c.t + (c.bio ? 0 : 0.4), 0, 0, 0, c.col, 0, 1, burnt, pitch, roll);
    }
    // projectiles in flight
    for (const s of w.shots) {
      const x = s.px + (s.x - s.px) * alpha, z = s.py + (s.y - s.py) * alpha; if (!this.seen(x, z) || !this.onScreen(x, z, 6)) continue; const L = Math.max(0.1, Math.hypot(s.tx - s.sx, s.ty - s.sy)), f = Math.min(1, Math.hypot(x - s.sx, z - s.sy) / L), src = w.ents.get(s.src), fx = s.w.fx, y0 = src?.d.air ? AIR : this.h(s.sx, s.sy) + (MUZZLE[src?.d.id ?? '']?.[1] ?? 0.9), y1 = s.air ? AIR : this.h(s.tx, s.ty) + 0.5;
      const arc = fx === 'artillery' ? L * 0.42 : fx === 'rocket' ? 0.5 : fx === 'missile' ? 0.3 : 0, yy = (q: number) => fx === 'bomb' ? y0 + (y1 - y0) * q * q : y0 + (y1 - y0) * q + arc * 4 * q * (1 - q), dx = (s.tx - s.sx) / L, dz = (s.ty - s.sy) / L, y = yy(f), ln = fx === 'cannon' || fx === 'heavy' ? 1.1 : fx === 'flak' ? 0.6 : 0.4, g = Math.max(0, f - ln / L), hot: [number, number, number] = fx === 'heavy' ? [2.2, 4, 6] : fx === 'flak' ? [6, 4, 1.4] : [6, 2.8, 0.9];
      B.push(x - dx * (f - g) * L, yy(g), z - dz * (f - g) * L, x, y, z, fx === 'artillery' || fx === 'bomb' ? 0.15 : 0.085, ...hot, 1); P.light(x, z, 2.6, 1, 0.55, 0.25, 0.6); if (fx === 'rocket' || fx === 'missile' || fx === 'artillery') this.parts.add(0, x, y, z, (R() - 0.5) * 0.3, 0.1, (R() - 0.5) * 0.3, 0.7, 0.09, 0.32, 0.4, 0.39, 0.38, 1);
    }
    let k = 0; for (const b of this.bolts) { const t = (now - b.t0) / b.dur; if (t < 0) { this.bolts[k++] = b; continue; } if (t >= 1) { b.hit(); continue; } const L = Math.hypot(b.x1 - b.x0, b.y1 - b.y0, b.z1 - b.z0) || 1, s = Math.max(0, t - b.len / L), m = (p: number, q: number, f: number) => p + (q - p) * f; B.push(m(b.x0, b.x1, s), m(b.y0, b.y1, s), m(b.z0, b.z1, s), m(b.x0, b.x1, t), m(b.y0, b.y1, t), m(b.z0, b.z1, t), b.w, ...b.c, 1); this.bolts[k++] = b; } this.bolts.length = k;
    k = 0; for (const f of this.flashes) { const t = (now - f.t0) / f.d; if (t >= 1) continue; P.light(f.x, f.z, f.r, f.c[0], f.c[1], f.c[2], f.k * (1 - t) * (1 - t)); this.flashes[k++] = f; } this.flashes.length = k;
    // blade trails
    k = 0; for (const f of this.slashes) { const t = (now - f.t0) / 0.2; if (t >= 1) continue; const y = this.h(f.x, f.z) + 0.85, q = (u: number): [number, number, number] => { const g = f.a + f.s * (1.0 - u * 2.0), l = 0.85; return [f.x + Math.sin(g) * l, y + 0.45 - u * 0.75, f.z + Math.cos(g) * l]; }; for (let i = 0; i < 5; i++) { const a = Math.max(0, t - 0.5 + i * 0.1), b = Math.max(0, t - 0.4 + i * 0.1); if (b > a) B.push(...q(a), ...q(b), 0.05, 2.6, 2.4, 2.1, (1 - t) * (i + 1) * 0.2); } this.slashes[k++] = f; } this.slashes.length = k;
    // markers
    this.pings = this.pings.filter(p => now - p.t < (p.r > 5 ? 1.2 : 0.5)); for (const p of this.pings) K.push(p.x, this.h(p.x, p.y) + 0.1, p.y, p.r, 0, 0, p.c.r * 1.1, p.c.g * 1.1, p.c.b * 1.1, 1, 4, (now - p.t) / (p.r > 5 ? 1.2 : 0.5));
    this.blinks = this.blinks.filter(b => now - b.t < 0.9); for (const b of this.blinks) { const e = w.ents.get(b.id); if (e && Math.floor((now - b.t) * 6.7) % 2 === 0) K.push(e.x, this.h(e.x, e.y) + 0.12, e.y, e.kind ? e.s * 0.76 : e.r * 1.3 + 0.2, 0, 0, b.c.r * 0.9, b.c.g * 0.9, b.c.b * 0.9, 1, 5, 0); }
    this.plans(); for (const id of this.selected) { const e = w.ents.get(id); if (!e || e.owner !== me) continue; if (e.kind === 1 && e.d.weapons.length) K.push(e.x, this.h(e.x, e.y) + 0.1, e.y, e.d.weapons[0].range + 1, 0, 0, 0.7, 0.8, 0.9, 0.4, 2, 0); }
    for (const u of w.units) if (u.owner === me && u.d.worker) for (const o of u.orders) if (o.t === 'build') { const s = DEFS[o.b!].size; K.push(o.x, this.h(o.x, o.y) + 0.08, o.y, s / 2, 0, 0, 0.1, 0.36, 0.6, 0.8, 3, s); }
    if (this.ghost) { const g = this.ghost, d = DEFS[g.id], x = g.cx + d.size / 2, z = g.cy + d.size / 2, y = this.h(x, z); K.push(x, y + 0.09, z, d.size / 2, 0, 0, g.ok ? 0.06 : 0.8, g.ok ? 0.55 : 0.06, g.ok ? 0.18 : 0.04, 1, 3, d.size); fl[g.id].push(x, y, z, 0, 0.6, 0, 0, 0, g.ok ? OKC : BAD, 0.12, 0, 0, 0, 0); if (d.weapons.length) K.push(x, y + 0.1, z, d.weapons[0].range + 1, 0, 0, 0.7, 0.8, 0.9, 0.5, 2, 0); }
    if (this.aimRange) K.push(this.aimRange.x, this.h(this.aimRange.x, this.aimRange.y) + 0.1, this.aimRange.y, this.aimRange.r, 0, 0, 0.15, 0.5, 0.8, 1, 2, 0);

    for (const id in fl) fl[id].end(); B.end(); K.end(); H.end(); this.line.end(); this.parts.flush(); this.gl.info.reset(); P.render(this.gl); this.grade.uniforms.uT.value = now % 10; this.composer.render(dt);
  }
  /** Dashed route that hugs the ground. Returns the distance drawn so far, so dashes flow on through corners. */
  private route(x0: number, z0: number, x1: number, z1: number, c: readonly number[], k: number, from: number): number {
    const L = Math.hypot(x1 - x0, z1 - z0); if (L < 0.2) return from; const n = Math.max(1, Math.ceil(L / 1.6)); let px = x0, pz = z0, py = this.h(px, pz) + 0.2;
    for (let i = 1; i <= n; i++) { const x = x0 + (x1 - x0) * i / n, z = z0 + (z1 - z0) * i / n, y = this.h(x, z) + 0.2; if (this.onScreen(x, z, 4) || this.onScreen(px, pz, 4)) this.line.push(px, py, pz, x, y, z, 0.06, c[0], c[1], c[2], k, from + L * (i - 1) / n); px = x; py = y; pz = z; } return from + L;
  }
  private stop(x: number, z: number, c: readonly number[], k: number) { this.mark.push(x, this.h(x, z) + 0.12, z, 0.38, 0, 0, c[0], c[1], c[2], k, 6, 0); }
  /** Rally points of selected structures, and every order the selected units still have to carry out. */
  private plans() {
    const w = this.w, K = this.mark, groups = new Map<string, { us: Ent[]; pts: { x: number; y: number; t: Order['t'] }[] }>(); let shown = 0;
    for (const id of this.selected) {
      const e = w.ents.get(id); if (!e || e.owner !== this.me) continue;
      if (e.kind === 1 && e.rally.length) {
        let x = e.x, z = e.y, d = 0; e.rally.forEach((r, i) => {
          const t = r.id ? w.ents.get(r.id) : undefined, tx = t ? t.x : r.x, tz = t ? t.y : r.y, res = !!t && t.kind !== 0; d = this.route(x, z, tx, tz, PLAN.rally, 1, d); x = tx; z = tz; if (i < e.rally.length - 1) { this.stop(x, z, PLAN.rally, 1); return; }
          if (res) K.push(tx, this.h(tx, tz) + 0.12, tz, t!.s * 0.7, 0, 0, ...PLAN.rally, 1, 5, 0); else { K.push(tx, this.h(tx, tz) + 0.12, tz, 0.55, 0, 0, ...PLAN.rally, 1, 5, 0); K.push(tx, this.h(tx, tz) + 0.12, tz, 1.3, 0, 0, ...PLAN.rally, 0.9, 4, 1 - this.time * 0.8 % 1); }
          const s = res ? t!.s * 0.55 : 0; this.flocks.flag.push(tx - s, this.h(tx - s, tz), tz + s, 0, 0, 0, 0, 0, this.cols[e.owner], 0, 1, 0, 0, 0);
        }); continue;
      }
      const O = e.orders; if (e.kind || !O.length || O.length === 1 && QUIET.has(O[0].t)) continue;
      const key = O.map(o => o.t === 'patrol' ? 'p' : o.t + (o.id || o.gc || o.b + ':' + o.px + ':' + o.py)).join(); let g = groups.get(key);
      const pts: { x: number; y: number; t: Order['t'] }[] = []; for (const o of O) { const t = o.id ? w.ents.get(o.id) : undefined; if (t && (t.kind || this.seen(t.x, t.y))) pts.push({ x: t.x, y: t.y, t: o.t }); else if (o.x) pts.push({ x: o.x, y: o.y, t: o.t }); }
      if (!g) { if (groups.size >= 40) continue; groups.set(key, g = { us: [], pts: pts.map(p => ({ ...p, x: 0, y: 0 })) }); } g.us.push(e); g.pts.forEach((p, i) => { p.x += pts[i]?.x ?? 0; p.y += pts[i]?.y ?? 0; });
    }
    for (const { us, pts } of groups.values()) {
      const n = us.length, k = pts.length > 1 ? 1 : 0.6; if (!pts.length) continue; for (const p of pts) { p.x /= n; p.y /= n; } const many = n > 6 || shown > 30; let d = 0;
      if (many) d = this.route(us.reduce((s, u) => s + u.x, 0) / n, us.reduce((s, u) => s + u.y, 0) / n, pts[0].x, pts[0].y, PLAN[pts[0].t] ?? PLAN.move, k, 0); else for (const u of us) { d = this.route(u.x, u.y, pts[0].x, pts[0].y, PLAN[pts[0].t] ?? PLAN.move, k, 0); shown++; }
      pts.forEach((p, i) => { const c = PLAN[p.t] ?? PLAN.move; if (i) d = this.route(pts[i - 1].x, pts[i - 1].y, p.x, p.y, c, k, d); this.stop(p.x, p.y, c, k); });
    }
  }
  /** Flash a ring on whatever was just ordered against. */
  blink(id: number, c: number) { this.blinks = this.blinks.filter(b => b.id !== id); this.blinks.push({ id, t: this.time, c: new THREE.Color(c) }); }
  // ---------- picking ----------
  private ray = new THREE.Raycaster(); private v2 = new THREE.Vector2(); private v3 = new THREE.Vector3();
  /** Screen pixel to ground position, stepping along the ray so high ground works. */
  ground(px: number, py: number): { x: number; y: number } {
    const c = this.gl.domElement.getBoundingClientRect(); this.v2.set((px - c.left) / c.width * 2 - 1, 1 - (py - c.top) / c.height * 2); this.ray.setFromCamera(this.v2, this.cam); const o = this.ray.ray.origin, d = this.ray.ray.direction; if (d.y > -0.02) return { x: this.cx, y: this.cz };
    let t = (o.y - 5) / -d.y; const e = (o.y + 1) / -d.y; for (; t < e; t += 0.12) if (o.y + d.y * t <= this.h(o.x + d.x * t, o.z + d.z * t)) break; return { x: Math.max(0.5, Math.min(this.w.n - 0.5, o.x + d.x * t)), y: Math.max(0.5, Math.min(this.w.n - 0.5, o.z + d.z * t)) };
  }
  screen(x: number, y: number, z: number): { x: number; y: number } { const c = this.gl.domElement.getBoundingClientRect(); this.v3.set(x, y, z).project(this.cam); return { x: c.left + (this.v3.x + 1) / 2 * c.width, y: c.top + (1 - this.v3.y) / 2 * c.height }; }
  unitScreen(u: Ent) { return this.screen(u.x, this.alt(u) + (u.d.air ? 0 : 0.5), u.y); }
  pick(px: number, py: number): Ent | null {
    const w = this.w, g = this.ground(px, py); let b: Ent | null = null, bs = Infinity; const s0 = this.screen(this.cx, 0, this.cz), s1 = this.screen(this.cx + 1, 0, this.cz), ppu = Math.abs(s1.x - s0.x);
    for (const u of w.units) { if (!this.seen(u.x, u.y) || !this.onScreen(u.x, u.y)) continue; const s = this.unitScreen(u), d = Math.hypot(s.x - px, s.y - py) - Math.max(9, (u.r + 0.12) * ppu); if (d < 0 && d < bs) { bs = d; b = u; } } if (b) return b;
    for (const e of w.blds) if (w.visible(this.me, e) && Math.abs(g.x - e.x) < e.s / 2 && g.y > e.y - e.s / 2 - 0.7 && g.y < e.y + e.s / 2) return e;
    for (const e of w.res) if (!e.vent && Math.abs(g.x - e.x) < e.s / 2 && Math.abs(g.y - e.y) < e.s / 2 && w.vis[this.me]?.[w.nav.cell(e.x, e.y)] !== 0) return e; return null;
  }
  ping(x: number, y: number, c: number, r = 0.9) { this.pings.push({ x, y, t: this.time, c: new THREE.Color(c), r }); }
  dispose() { this.disposed = true; this.paint.dispose(); this.composer.dispose(); this.scene.traverse(o => { const m = o as THREE.Mesh; if (m.geometry) m.geometry.dispose(); const t = m.material as THREE.Material | undefined; if (t && 'dispose' in t) t.dispose(); }); this.gl.dispose(); }
}
/** Chimneys that smoke: offset and puffs per second. */
const STACKS: Record<string, number[][]> = { factory: [[1.3, 3.6, -1.2, 4], [0.55, 3.1, -1.45, 2.5]], hq: [[1.25, 3.0, -1.35, 2], [-1.25, 3.0, -1.35, 2]], barracks: [[0.4, 2.3, -1.05, 1.2], [-0.4, 2.3, -1.05, 1.2]], hab: [[0.42, 1.5, -0.42, 0.8]], airfield: [[1.7, 1.4, -0.85, 1]] };
function skyEnv(gl: THREE.WebGLRenderer): THREE.Texture {
  const C = (h: number) => ({ value: new THREE.Color(h) }), e = new THREE.Scene(); e.add(new THREE.Mesh(new THREE.SphereGeometry(10, 32, 24), new THREE.ShaderMaterial({ side: THREE.BackSide, uniforms: { a: C(0x3a3d44), b: C(0x74706c), c: C(0xffcf9c), d: { value: new THREE.Vector3(-34, 31, 13).normalize() } }, vertexShader: 'varying vec3 p; void main(){ p=position; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0); }', fragmentShader: 'varying vec3 p; uniform vec3 a,b,c,d; void main(){ vec3 n=normalize(p); vec3 k=mix(b,a,smoothstep(0.0,0.7,n.y)); k=mix(k,a*0.25,smoothstep(0.0,-0.3,n.y)); float s=max(0.0,dot(n,d)); k+=c*(pow(s,6.0)*0.8+pow(s,40.0)*4.0); k+=b*1.6*smoothstep(0.86,0.95,dot(n,normalize(vec3(0.6,0.5,-0.6)))); gl_FragColor=vec4(k,1.0); }' })));
  const g = new THREE.PMREMGenerator(gl), t = g.fromScene(e, 0.02).texture; g.dispose(); return t;
}
const OKC = new THREE.Color(0x3fffa0), BAD = new THREE.Color(0xff4030);

/** Renders a portrait of every model for the interface, with the same materials as the game. */
export function makeIcons(color: number): Record<string, string> {
  const S = 112, cv = document.createElement('canvas'); cv.width = cv.height = S; const gl = new THREE.WebGLRenderer({ canvas: cv, antialias: true, alpha: true, preserveDrawingBuffer: true }); gl.setSize(S, S, false); gl.toneMapping = THREE.ACESFilmicToneMapping; gl.toneMappingExposure = 1.7; const out: Record<string, string> = {}, c = new THREE.Color(TEAM[color % TEAM.length]);
  const px = (v: number) => { const t = new THREE.DataTexture(new Uint8Array([v, v, v, 255]), 1, 1); t.needsUpdate = true; return t; }, keep = [U.uFog.value, U.uLit.value, U.uTime.value] as const; U.uFog.value = px(255); U.uLit.value = px(0); U.uTime.value = 0; U.uNoise.value ??= noiseTexture(); U.uPanel.value ??= panelTexture();
  const sc = new THREE.Scene(), cam = new THREE.PerspectiveCamera(24, 1, 0.1, 80); sc.environment = skyEnv(gl); sc.environmentIntensity = 0.9; const k = new THREE.DirectionalLight(0xffe2c0, 4.5); k.position.set(-3, 5, 4); const r = new THREE.DirectionalLight(0xff8a4a, 3); r.position.set(4, 2, -4); sc.add(k, r);
  for (const id of MODEL_IDS) {
    if (!DEFS[id] && id !== 'alloy' && id !== 'vent') continue; const f = new Flock(id, 0); LOD.d2 = 1e9; f.push(0, 0, 0, 0.6, 0.6, 0, 0, 0, c, 0, 1, 0, 0, 0); f.end(); f.far.mesh.visible = false; sc.add(f.near.mesh);
    const g = model(id); g.computeBoundingSphere(); const b = g.boundingSphere!, ct = b.center.clone().applyAxisAngle(new THREE.Vector3(0, 1, 0), 0.6), D = b.radius * (DEFS[id]?.tags.includes('bio') ? 3.9 : 4.3); cam.position.set(ct.x, ct.y + D * 0.4, ct.z + D * 0.92); cam.lookAt(ct); gl.render(sc, cam); out[id] = cv.toDataURL(); sc.remove(f.near.mesh); f.near.geo.dispose(); (f.near.mesh.material as THREE.Material).dispose();
  }
  [U.uFog.value, U.uLit.value, U.uTime.value] = keep; gl.dispose(); gl.forceContextLoss(); return out;
}
void LV;
