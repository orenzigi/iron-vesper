// Shared lighting: fog of war and an unlimited-light map are sampled by every material.
import * as THREE from 'three';
import { SURF_PARS, SURF_AO, SURF_NORMAL } from './surface.ts';

export const U = {
  uFog: { value: null as THREE.Texture | null }, uLit: { value: null as THREE.Texture | null }, uScar: { value: null as THREE.Texture | null }, uNoise: { value: null as THREE.Texture | null }, uPanel: { value: null as THREE.Texture | null },
  uSize: { value: 128 }, uTime: { value: 0 },
};
const FRAG_HEAD = `
uniform sampler2D uFog; uniform sampler2D uLit; uniform sampler2D uNoise; uniform sampler2D uScar; uniform float uSize; uniform float uTime; varying vec3 vW;
`;
/** Applied last: local lights, rim light, then fog of war. */
const FRAG_TAIL = `
  vec2 muv = vW.xz / uSize; vec3 lit = texture2D(uLit, muv).rgb; lit *= 1.25 / (1.0 + 0.55 * max(lit.r, max(lit.g, lit.b)));
  vec3 wn = inverseTransformDirection(normal, viewMatrix);
  outgoingLight += diffuseColor.rgb * lit * (0.62 + 0.38 * wn.y);
  RIM
  float fw = texture2D(uFog, muv).r; outgoingLight *= smoothstep(0.02, 1.0, fw) ;
  #include <opaque_fragment>`;

const INST_HEAD = `
attribute vec3 aData; attribute vec3 aPivot; attribute vec4 iA; attribute vec4 iB; attribute vec4 iC; attribute vec4 iD;
varying vec3 vW; varying vec4 vC; varying vec4 vX; uniform float uTime; uniform float uBob;
vec3 rY(vec3 p, float a){ float s=sin(a), c=cos(a); return vec3(p.x*c+p.z*s, p.y, -p.x*s+p.z*c); }
vec3 rX(vec3 p, float a){ float s=sin(a), c=cos(a); return vec3(p.x, p.y*c-p.z*s, p.y*s+p.z*c); }
vec3 rZ(vec3 p, float a){ float s=sin(a), c=cos(a); return vec3(p.x*c-p.y*s, p.x*s+p.y*c, p.z); }
vec3 pose(vec3 p, float w){
  float k = aData.x;
  if (k > 1.5 && k < 3.5) { float a = sin(iB.y + (k > 2.5 ? 3.14159 : 0.0)) * 0.75 * iB.z; p = rX(p - aPivot * w, a) + aPivot * w; }
  else if (k > 3.5 && k < 4.5) p = rY(p - aPivot * w, uTime * 0.9 + iA.x) + aPivot * w;
  else if (k > 0.5 && k < 5.5) { if (k > 4.5) p.z -= max(iB.w, 0.0) * 0.28 * w; p = rY(p - aPivot * w, iB.x - iA.w) + aPivot * w; }
  // infantry: 6 sword arm, 7 firing pose, 8 gun lowered. iB.w below -0.5 means swords are drawn, and carries the swing
  float sw = -1.0 - iB.w; bool duel = iB.w < -0.5; if (k > 6.5 && k < 7.5) p.z -= max(iB.w, 0.0) * 0.07 * w;
  if (k > 5.5) { if ((k > 6.5 && k < 7.5) == duel) p = aPivot * w; else if (k < 6.5) { float a = mix(mix(-2.2, 0.75, smoothstep(0.0, 0.34, sw)), -1.15, smoothstep(0.45, 1.0, sw)); p = aPivot * w + rY(rX(p - aPivot * w, a), mix(-0.55, 0.6, smoothstep(0.0, 0.34, sw)) * (1.0 - smoothstep(0.45, 1.0, sw))); } }
  if (duel) { float l = sin(clamp(sw * 1.6, 0.0, 1.0) * 3.14159); if (k < 1.5 || k > 3.5) p = rX(p, l * 0.2); p.z += l * 0.16 * w; }
  p.y += abs(sin(iB.y)) * uBob * iB.z * w;
  p = rX(p, iD.z); p = rZ(p, iD.w);
  return rY(p, iA.w);
}
`;
export function instMaterial(bob: number, dusty = 1, tall = 3.6): THREE.MeshStandardMaterial {
  const m = new THREE.MeshStandardMaterial({ vertexColors: true });
  m.onBeforeCompile = s => {
    Object.assign(s.uniforms, U, { uBob: { value: bob }, uDusty: { value: dusty }, uTall: { value: tall } });
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\n' + INST_HEAD + 'attribute vec3 aSurf; varying vec3 vS; varying vec3 vP; varying vec3 vO; varying vec3 vAx; varying vec3 vAy; varying vec2 vPaint;')
      .replace('#include <beginnormal_vertex>', 'vec3 objectNormal = pose(normal, 0.0);')
      .replace('#include <begin_vertex>', 'vec3 transformed = pose(position, 1.0) + iA.xyz; vW = transformed; vC = iC; vX = vec4(iD.x, iD.y, position.y, 0.0); vPaint = aData.yz; vS = aSurf; vP = position; vO = normal; vAx = pose(vec3(1.0, 0.0, 0.0), 0.0); vAy = pose(vec3(0.0, 1.0, 0.0), 0.0);');
    s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>\n' + FRAG_HEAD + 'varying vec4 vC; varying vec4 vX; varying vec2 vPaint; uniform float uTall;' + SURF_PARS)
      .replace('#include <color_fragment>', `
        #include <color_fragment>
        vec3 raw = diffuseColor.rgb; float burnt = clamp(vX.y, 0.0, 1.0);
        vec3 paint = vPaint.x > 0.0 ? raw * 0.5 : surface(raw, pow(vC.rgb, vec3(1.12)) * 0.27, vPaint.y); if (vPaint.x > 0.0) { sR = 0.4; sM = 0.0; sN = vec3(0.0); }
        diffuseColor.rgb = mix(paint, paint * vec3(0.13, 0.11, 0.10), burnt);`)
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = mix(sR, 0.9, burnt);').replace('#include <metalnessmap_fragment>', 'float metalnessFactor = sM * (1.0 - 0.6 * burnt);')
      .replace('#include <normal_fragment_maps>', SURF_NORMAL).replace('#include <aomap_fragment>', SURF_AO)
      .replace('#include <emissivemap_fragment>', `
        totalEmissiveRadiance += raw * vPaint.x * (1.0 - burnt) * (vPaint.y > 0.5 ? vC.rgb * 1.4 : vec3(1.0)) + vC.rgb * vC.a;
        if (vX.x < 1.0) { float top = vX.x * uTall + 0.1; if (vX.z > top) { vec2 g = abs(fract(vW.xz * 2.5 + vW.y * 2.5) - 0.5); if (min(g.x, g.y) > 0.045 || vX.x < 0.0) discard; diffuseColor.rgb *= 0.3; totalEmissiveRadiance = vC.rgb * 0.35; } else totalEmissiveRadiance += vec3(1.0, 0.55, 0.2) * smoothstep(0.16, 0.0, top - vX.z) * 2.2; }`)
      .replace('#include <opaque_fragment>', FRAG_TAIL.replace('RIM', 'float fr = pow(1.0 - clamp(dot(normal, normalize(vViewPosition)), 0.0, 1.0), 3.0); outgoingLight += (vec3(0.15,0.15,0.17) + vC.rgb * 0.08) * fr * (0.45 + 0.55 * wn.y) * (1.0 - burnt) * vS.z;'));
  };
  m.customProgramCacheKey = () => 'inst'; return m;
}
export function instDepth(bob: number): THREE.MeshDepthMaterial {
  const m = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking });
  m.onBeforeCompile = s => {
    Object.assign(s.uniforms, U, { uBob: { value: bob } });
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\n' + INST_HEAD).replace('#include <begin_vertex>', 'vec3 transformed = pose(position, 1.0) + iA.xyz; vC = iC; vX = iD; vW = transformed;');
  };
  m.customProgramCacheKey = () => 'instd'; return m;
}

export function groundMaterial(): THREE.MeshStandardMaterial {
  const m = new THREE.MeshStandardMaterial({ roughness: 1, metalness: 0, color: 0xffffff });
  m.onBeforeCompile = s => {
    Object.assign(s.uniforms, U);
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vW; varying vec3 vG;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvW = position; vG = normal;');
    s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>\n' + FRAG_HEAD + `varying vec3 vG; float gR; vec3 gN; vec3 gE;
      vec2 cell2(vec2 p) { return fract(sin(vec2(dot(p, vec2(127.1, 311.7)), dot(p, vec2(269.5, 183.3)))) * 43758.5); }
      vec4 stones(vec2 p) { vec2 i = floor(p), f = fract(p); float d = 9.0; vec2 o = vec2(0.0); float id = 0.0; for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) { vec2 g = vec2(x, y), c = cell2(i + g), r = g + c * 0.8 + 0.1 - f; float rad = 0.12 + 0.33 * fract(c.x * 7.3 + c.y * 3.1), q = length(r * vec2(1.0, 1.0 + 0.6 * c.x)) / rad; if (q < d) { d = q; o = -r / rad; id = c.x; } } return vec4(o, d, id); }`)
      .replace('#include <color_fragment>', `{
        vec2 p = vW.xz; vec3 n = normalize(vG); float slope = 1.0 - clamp(n.y, 0.0, 1.0);
        vec4 a = texture2D(uNoise, p * 0.045), b = texture2D(uNoise, mat2(0.8, 0.6, -0.6, 0.8) * p * 0.17 + 0.3), c = texture2D(uNoise, p * 0.7), e = texture2D(uNoise, mat2(0.5, 0.866, -0.866, 0.5) * p * 2.3);
        vec3 g0 = vec3(0.0165, 0.0150, 0.0142), g1 = vec3(0.041, 0.0355, 0.0315), g2 = vec3(0.0095, 0.0090, 0.0092), g3 = vec3(0.082, 0.070, 0.060);
        vec3 k = mix(g0, g1, smoothstep(0.3, 0.7, a.r * 0.6 + b.r * 0.45)); k = mix(k, g2, smoothstep(0.5, 0.75, b.g) * 0.65); k = mix(k, g3, smoothstep(0.55, 0.8, c.r * 0.5 + a.g * 0.5) * 0.5);
        float high = smoothstep(0.6, 2.0, vW.y); k *= 1.0 + 0.32 * high; vec2 bp = (b.ba - 0.5) * 1.0 + (c.ba - 0.5) * 1.1 + (e.ba - 0.5) * 0.9; k *= 0.65 + 0.7 * e.r;
        // weathered cliff strata
        vec4 st = texture2D(uNoise, vec2((p.x + p.y) * 0.11, vW.y * 0.55)), s2 = texture2D(uNoise, vec2((p.x - p.y) * 0.45, vW.y * 0.9)); vec3 rock = mix(g2 * 1.5, g3 * 0.95, st.r * 0.6 + s2.g * 0.45) * (0.55 + 0.9 * s2.r) * (0.8 + 0.4 * e.g); float rk = smoothstep(0.10, 0.30, slope); k = mix(k, rock, rk); bp += (st.ba + s2.ba - 1.0) * 1.6 * rk;
        // scattered stones
        for (int i = 0; i < 2; i++) { float sc = i == 0 ? 3.2 : 8.5; vec4 s = stones(p * sc + float(i) * 7.0 + (c.rg - 0.5) * 1.1 + (e.rg - 0.5) * 0.5); float on = step(i == 0 ? 0.84 : 0.62, s.w) * (1.0 - rk); k *= 1.0 - 0.3 * smoothstep(1.5, 1.0, s.z) * on; float m = smoothstep(1.0, 0.82, s.z) * on; k = mix(k, mix(k, g3, 0.35) * (0.8 + 0.5 * c.g), m * 0.8); bp += s.xy * m * 0.9; }
        // old shell craters with wet floors
        float wet = 0.0; { vec2 q = p / 7.5, i = floor(q), f = fract(q), h = cell2(i + 3.0); float R = 0.10 + 0.13 * h.y; vec2 r = f - (0.28 + 0.44 * h.yx); float d = length(r) / R + (b.r - 0.5) * 0.35; if (h.x > 0.42) { float in1 = smoothstep(1.0, 0.8, d), rim = smoothstep(0.35, 0.0, abs(d - 1.08)); k *= 1.0 - 0.42 * in1 * (1.0 - rk); k *= 1.0 + 0.35 * rim * (1.0 - rk); bp += normalize(r + 1e-4) * (smoothstep(0.2, 0.9, d) * in1 * -1.5 + smoothstep(1.0, 1.25, d) * smoothstep(1.6, 1.25, d) * 0.8) * (1.0 - rk); wet = smoothstep(0.55, 0.25, d) * step(0.72, h.x) * (1.0 - rk) * (1.0 - high); } }
        // cracked flagstones of a dead city showing through the ash
        float ruin = smoothstep(0.60, 0.70, texture2D(uNoise, p * 0.021 + 0.61).r * 0.75 + b.r * 0.25) * (1.0 - rk); if (ruin > 0.0) { vec2 q = mat2(0.94, 0.34, -0.34, 0.94) * p * 0.85; q.x += step(1.0, mod(q.y, 2.0)) * 0.5; vec2 f = abs(fract(q) - 0.5); float h = cell2(floor(q)).x, gap = smoothstep(0.45, 0.485, max(f.x, f.y) + (c.r - 0.5) * 0.05), keep = ruin * step(0.28, h) * smoothstep(0.62, 0.45, c.g * 0.6 + b.g * 0.4); vec3 flag = vec3(0.062, 0.058, 0.055) * (0.6 + 0.65 * h) * (0.65 + 0.7 * e.r); k = mix(k, mix(flag, g2 * 0.8, gap), keep); bp = mix(bp, (e.ba - 0.5) * 0.7 + (cell2(floor(q) + 5.0) - 0.5) * 0.28, keep * (1.0 - gap)); }
        vec4 scar = texture2D(uScar, p / uSize); k *= 1.0 - 0.82 * clamp(scar.r, 0.0, 1.0); k *= 1.0 - 0.55 * wet; gR = mix(0.94, 0.12, wet); bp *= 1.0 - 0.92 * wet; diffuseColor.rgb = k; gN = vec3(bp.x, 0.0, bp.y);
        float deep = smoothstep(-1.9, -2.9, vW.y + (c.r - 0.5) * 0.9) * (1.0 - smoothstep(0.2, 0.55, slope)), flow = texture2D(uNoise, p * 0.09 + vec2(uTime * 0.006, uTime * 0.004)).r * 0.6 + b.g * 0.6, crust = smoothstep(0.42, 0.62, texture2D(uNoise, p * 0.31 + uTime * 0.003).r * 0.6 + c.r * 0.45);
        gE = mix(vec3(0.42, 0.040, 0.0), vec3(3.0, 0.95, 0.16), smoothstep(0.45, 0.85, flow)) * deep * (1.0 - 0.86 * crust) + vec3(0.55, 0.12, 0.02) * smoothstep(-0.2, -3.0, vW.y) * (1.0 - deep) * (0.08 + 0.35 * b.g); diffuseColor.rgb *= 1.0 - 0.6 * deep; }`)
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = gR;')
      .replace('#include <normal_fragment_maps>', 'normal = normalize(normal + (viewMatrix * vec4(gN, 0.0)).xyz * 0.8);')
      .replace('#include <emissivemap_fragment>', 'totalEmissiveRadiance += gE;')
      .replace('#include <opaque_fragment>', FRAG_TAIL.replace('RIM', ''));
  };
  return m;
}

export function noiseTexture(): THREE.DataTexture {
  const n = 256, rnd = (x: number, y: number, s: number, p: number) => { x = ((x % p) + p) % p; y = ((y % p) + p) % p; let h = Math.imul(x, 374761393) ^ Math.imul(y, 668265263) ^ Math.imul(s, 974634777); h = Math.imul(h ^ (h >>> 13), 1274126177); return ((h ^ (h >>> 16)) >>> 0) / 4294967296; };
  const val = (x: number, y: number, s: number, p: number) => { const xi = Math.floor(x), yi = Math.floor(y), fx = x - xi, fy = y - yi, f = (t: number) => t * t * t * (t * (t * 6 - 15) + 10), u = f(fx), v = f(fy); const g = (i: number, j: number) => { const a = rnd(xi + i, yi + j, s, p) * 6.2832; return Math.cos(a) * (fx - i) + Math.sin(a) * (fy - j); }; const a = g(0, 0), b = g(1, 0), c = g(0, 1), d = g(1, 1); return 0.5 + 0.75 * (a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v); };
  const fbm = (x: number, y: number, s: number) => { let v = 0, a = 0.5, f = 8; for (let i = 0; i < 5; i++) { v += val(x * f, y * f, s + i, f) * a; a *= 0.5; f *= 2; } return v / 0.97; };
  const h = new Float32Array(n * n), d = new Uint8Array(n * n * 4); for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) h[y * n + x] = fbm(x / n, y / n, 11);
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    const i = (y * n + x) * 4, gx = h[y * n + (x + 1) % n] - h[y * n + (x + n - 1) % n], gy = h[((y + 1) % n) * n + x] - h[((y + n - 1) % n) * n + x], c = (v: number) => Math.max(0, Math.min(255, v * 255));
    d[i] = c((h[y * n + x] - 0.5) * 1.7 + 0.5); d[i + 1] = c((fbm(x / n, y / n, 31) - 0.5) * 1.7 + 0.5); d[i + 2] = c(0.5 - gx * 4); d[i + 3] = c(0.5 - gy * 4);
  }
  const t = new THREE.DataTexture(d, n, n); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearMipmapLinearFilter; t.generateMipmaps = true; t.anisotropy = 8; t.needsUpdate = true; return t;
}
