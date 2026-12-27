// Surface detail for forged models: panels, chipped edges, grime, dust, cloth, brass and glass from per-vertex material ids.
import * as THREE from 'three';

/** Height drawing of plates, rivets and vents turned into normal (rg), cavity (b) and scratches (a). */
export function panelTexture(seed = 5, n = 1024): THREE.DataTexture {
  const cv = document.createElement('canvas'); cv.width = cv.height = n; const g = cv.getContext('2d', { willReadFrequently: true })!; let s = seed * 7919; const R = () => ((s = Math.imul(s ^ (s >>> 15), 2246822519) + 0x6d2b79f5 | 0) >>> 0) / 4294967296;
  g.fillStyle = 'rgb(128,0,0)'; g.fillRect(0, 0, n, n);
  const cut = (x: number, y: number, w: number, h: number, d: number) => {
    if (d < 6 && (w > 260 || h > 260 || (d < 4 && R() < 0.72)) && Math.max(w, h) > 90) { const k = 0.3 + R() * 0.4; if (w > h) { cut(x, y, w * k, h, d + 1); cut(x + w * k, y, w * (1 - k), h, d + 1); } else { cut(x, y, w, h * k, d + 1); cut(x, y + h * k, w, h * (1 - k), d + 1); } return; }
    const lift = 118 + R() * 22; g.fillStyle = `rgb(${lift},0,0)`; g.fillRect(x + 3, y + 3, w - 6, h - 6); g.strokeStyle = 'rgb(40,0,0)'; g.lineWidth = 5; g.strokeRect(x, y, w, h);
    const t = R(); if (t < 0.16 && w > 90 && h > 70) { const m = 6; for (let i = 0; i < m; i++) { g.fillStyle = 'rgb(50,0,0)'; g.fillRect(x + w * 0.2, y + h * (0.22 + i * 0.1), w * 0.6, h * 0.045); } }
    else if (t < 0.3 && w > 100 && h > 100) { g.strokeStyle = 'rgb(66,0,0)'; g.lineWidth = 4; g.strokeRect(x + w * 0.25, y + h * 0.25, w * 0.5, h * 0.5); g.fillStyle = `rgb(${lift + 16},0,0)`; g.fillRect(x + w * 0.27, y + h * 0.27, w * 0.46, h * 0.46); }
    if (R() < 0.6) { const st = 34, r = 4.5; for (let i = x + 14; i < x + w - 10; i += st) for (const j of [y + 13, y + h - 13]) { g.fillStyle = 'rgb(178,0,0)'; g.beginPath(); g.arc(i, j, r, 0, 7); g.fill(); } }
  };
  cut(0, 0, n, n, 0); const H = g.getImageData(0, 0, n, n).data;
  g.fillStyle = '#000'; g.fillRect(0, 0, n, n); for (let i = 0; i < 620; i++) { const x = R() * n, y = R() * n, a = R() * 6.28, l = 8 + R() * R() * 110; g.strokeStyle = `rgba(255,255,255,${0.15 + R() * 0.6})`; g.lineWidth = 0.6 + R() * 1.6; g.beginPath(); g.moveTo(x, y); g.lineTo(x + Math.cos(a) * l, y + Math.sin(a) * l); g.stroke(); } const S = g.getImageData(0, 0, n, n).data, d = new Uint8Array(n * n * 4), h = (x: number, y: number) => H[(((y + n) % n) * n + (x + n) % n) * 4];
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) { const i = (y * n + x) * 4; d[i] = Math.max(0, Math.min(255, 128 - (h(x + 1, y) - h(x - 1, y)) * 0.9)); d[i + 1] = Math.max(0, Math.min(255, 128 - (h(x, y + 1) - h(x, y - 1)) * 0.9)); d[i + 2] = Math.min(255, h(x, y) * 1.9); d[i + 3] = S[i]; }
  const t = new THREE.DataTexture(d, n, n); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearMipmapLinearFilter; t.generateMipmaps = true; t.anisotropy = 8; t.needsUpdate = true; return t;
}
/** Fragment code shared by every forged model. Expects vS (material, edge, occlusion), vP and vO in model space, and teamC / teamK. */
export const SURF_PARS = `
uniform sampler2D uPanel; uniform float uDusty; varying vec3 vS; varying vec3 vP; varying vec3 vO; varying vec3 vAx; varying vec3 vAy; float sR, sM; vec3 sN;
vec3 surface(vec3 base, vec3 teamC, float teamK) {
  vec3 o = normalize(vO), a = abs(o); int mat = int(vS.x + 0.5); float ao = vS.z, edge = clamp(vS.y, 0.0, 1.0), up = clamp(o.y, 0.0, 1.0);
  vec2 uv = a.x > a.y && a.x > a.z ? vP.zy : a.y > a.z ? vP.xz : vP.xy;
  vec4 nA = texture2D(uNoise, uv * 0.9 + vP.yx * 0.13), nB = texture2D(uNoise, uv * 3.7), nC = texture2D(uNoise, vec2(uv.x * 5.0, uv.y * 0.6)), pn = texture2D(uPanel, uv * 0.85);
  vec2 bump = vec2(0.0); sR = 0.6; sM = 0.0; vec3 bare = vec3(0.27, 0.262, 0.245); vec3 rust = vec3(0.19, 0.08, 0.035);
  if (mat == 0) {
    float lum = dot(base, vec3(0.33)); base = mix(base, teamC * (0.6 + lum), teamK); bump = (pn.rg - 0.5) * 1.6; float cav = smoothstep(0.75, 0.35, pn.b); base *= (1.0 - 0.6 * cav) * (0.82 + 0.36 * nA.g);
    float wn = texture2D(uNoise, uv * 1.6 + 0.4).r, chip = smoothstep(0.47, 0.65, edge * (0.12 + nB.r * 0.42 + wn * 0.42) + pn.a * 0.34 * nA.r) * 0.85;
    float rs = smoothstep(0.5, 0.8, nC.r * 0.7 + nA.b * 0.35) * 0.5 * (1.0 - up); base = mix(base, rust, rs * 0.6 + cav * 0.17); base = mix(base, mix(bare, rust, 0.5 * nB.g), chip); sR = mix(0.62 + 0.18 * nB.g, 0.36, chip); sM = mix(0.15, 0.85, chip);
  } else if (mat == 1) { bump = (pn.rg - 0.5) * 0.55; base *= 0.75 + 0.5 * nB.r; base = mix(base, bare * 1.4, edge * 0.4 * nB.r + pn.a * 0.14); base = mix(base, rust, smoothstep(0.5, 0.8, nA.g) * 0.35); sR = 0.36 + 0.3 * nA.r; sM = 0.85; }
  else if (mat == 2) { bump = (nB.ba - 0.5) * 0.5; base *= 0.8 + 0.4 * nB.r; sR = 0.88; }
  else if (mat == 3) { vec4 w = texture2D(uNoise, uv * 2.2); bump = (w.ba - 0.5) * 1.7 + (texture2D(uNoise, uv * 14.0).ba - 0.5) * 0.5; float lum = dot(base, vec3(0.33)); base = mix(base, teamC * (0.5 + lum), teamK); base *= 0.65 + 0.7 * w.r; sR = 0.95; }
  else if (mat == 4) { base = mix(base, base * vec3(0.3, 0.34, 0.25), smoothstep(0.45, 0.75, nA.r) * 0.6); base = mix(base, base * 1.7, edge * 0.5); bump = (nB.ba - 0.5) * 0.35; sR = 0.34 + 0.25 * nA.g; sM = 0.9; }
  else if (mat == 5) { sR = 0.08 + 0.12 * nA.r; sM = 0.75; }
  else if (mat == 6) { bump = (nB.ba - 0.5) * 1.1 + (pn.rg - 0.5) * 1.1; base *= 0.7 + 0.6 * nA.r; base *= 1.0 - 0.45 * smoothstep(0.5, 0.75, nC.r) * (1.0 - up); base *= 1.0 - 0.5 * smoothstep(0.75, 0.35, pn.b); base = mix(base, base * 1.5, edge * 0.5 * nB.r); sR = 0.92; }
  else if (mat == 7) { bump = (nB.ba - 0.5) * 0.25; base *= 0.45 + 1.1 * smoothstep(0.2, 0.9, nA.r * 0.5 + nC.g * 0.6); base += vec3(0.5) * pow(nB.g, 6.0); sR = 0.13 + 0.2 * nA.g; sM = 0.25; }
  else { bump = (nA.ba - 0.5) * 1.2 + (nB.ba - 0.5) * 1.2; base *= 0.55 + 0.9 * nA.r * (0.7 + 0.6 * nB.g); sR = 0.95; }
  if (mat != 5 && mat != 7) {
    float gr = 0.9 * (0.35 + 0.65 * nA.r) * (1.0 - smoothstep(0.25, 0.9, ao)); base = mix(base, base * vec3(0.22, 0.19, 0.16), gr); sR = mix(sR, 0.95, gr * 0.6); sM *= 1.0 - gr * 0.5;
    float du = uDusty * (up * up * 0.16 * smoothstep(0.35, 0.75, nA.g * 0.6 + nB.r * 0.45) + smoothstep(0.42, 0.0, vP.y) * 0.34 * (0.45 + 0.7 * nB.g)); base = mix(base, vec3(0.055, 0.047, 0.040) * (0.75 + 0.5 * nB.r), clamp(du, 0.0, 0.9)); sR = mix(sR, 0.96, du); sM *= 1.0 - du;
  }
  sN = a.x > a.y && a.x > a.z ? vec3(0.0, bump.y, bump.x) : a.y > a.z ? vec3(bump.x, 0.0, bump.y) : vec3(bump.x, bump.y, 0.0);
  return base * mix(0.32, 1.0, ao);
}
`;
export const SURF_AO = '{ reflectedLight.indirectDiffuse *= mix(0.15, 1.0, vS.z); reflectedLight.indirectSpecular *= vS.z * vS.z; reflectedLight.directSpecular *= mix(0.35, 1.0, vS.z); }';
export const SURF_NORMAL = '#include <normal_fragment_maps>\n { vec3 ax = normalize(vAx), ay = normalize(vAy); normal = normalize(normal + (viewMatrix * vec4(ax * sN.x + ay * sN.y + cross(ax, ay) * sN.z, 0.0)).xyz * 0.6); }';
