// Map construction. Heights live on grid vertices; a cell is walkable when its corners are nearly level.
import { sq } from './data.ts';
export interface MapData {
  id: string; name: string; n: number; h: Float32Array;
  starts: { x: number; y: number }[];
  bases: { x: number; y: number }[];
  alloy: { x: number; y: number; amt: number }[]; vents: { x: number; y: number }[];
  props: { x: number; y: number; r: number; s: number }[];
}
export interface MapInfo { id: string; name: string; players: number; desc: string }
export const MAPS: MapInfo[] = [
  { id: 'cinder', name: 'Cinder Basin', players: 2, desc: 'Raised mains, a contested central mesa and burning rifts.' },
  { id: 'scar', name: 'The Long Scar', players: 2, desc: 'One great rift splits the field. Three crossings, few hiding places.' },
  { id: 'graves', name: 'Four Graves', players: 4, desc: 'A larger battlefield for up to four commanders.' },
];
export const LV = 2.2; // world height of one level

export function hash2(x: number, y: number, s = 0): number {
  let h = Math.imul(x | 0, 374761393) ^ Math.imul(y | 0, 668265263) ^ Math.imul(s | 0, 1274126177);
  h = Math.imul(h ^ (h >>> 13), 1274126177); h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}
export function noise(x: number, y: number, s = 0): number {
  const xi = Math.floor(x), yi = Math.floor(y); let fx = x - xi, fy = y - yi;
  fx = fx * fx * (3 - 2 * fx); fy = fy * fy * (3 - 2 * fy);
  const a = hash2(xi, yi, s), b = hash2(xi + 1, yi, s), c = hash2(xi, yi + 1, s), d = hash2(xi + 1, yi + 1, s);
  return a + (b - a) * fx + (c - a) * fy + (a - b - c + d) * fx * fy;
}

export function buildMap(id: string): MapData {
  const info = MAPS.find(m => m.id === id) ?? MAPS[0];
  const four = info.players === 4, n = four ? 160 : 128, V = n + 1;
  const h = new Float32Array(V * V);
  const m: MapData = { id: info.id, name: info.name, n, h, starts: [], bases: [], alloy: [], vents: [], props: [] };
  const turns = four ? 4 : 2;
  // rotate a point about the centre: 180 degrees for two players, 90 for four
  const rot = (x: number, y: number, k: number): [number, number] => {
    for (let i = 0; i < k; i++) [x, y] = four ? [n - y, x] : [n - x, n - y];
    return [x, y];
  };
  // evaluate a shape for every rotation, so the map is exactly fair
  const paint = (inside: (x: number, y: number) => number | null) => {
    for (let k = 0; k < turns; k++) for (let j = 0; j < V; j++) for (let i = 0; i < V; i++) {
      const [x, y] = rot(i, j, (turns - k) % turns);
      const v = inside(x, y); if (v !== null) h[j * V + i] = v;
    }
  };
  const blob = (cx: number, cy: number, r: number, lv: number, rough = 2.2) => paint((x, y) => {
    const dx = x - cx, dy = y - cy, d = Math.sqrt(dx * dx + dy * dy);
    return d < r + (noise(x * 0.22, y * 0.22, 7) - 0.5) * 2 * rough ? lv * LV : null;
  });
  const strip = (x0: number, y0: number, x1: number, y1: number, w: number, lv: number, rough = 1.2) => paint((x, y) => {
    const dx = x1 - x0, dy = y1 - y0, L2 = dx * dx + dy * dy, t = Math.max(0, Math.min(1, ((x - x0) * dx + (y - y0) * dy) / L2));
    const ex = x - x0 - dx * t, ey = y - y0 - dy * t;
    return Math.sqrt(ex * ex + ey * ey) < w + (noise(x * 0.25, y * 0.25, 9) - 0.5) * 2 * rough ? lv * LV : null;
  });
  const ramp = (x0: number, y0: number, x1: number, y1: number, w: number, a: number, b: number) => paint((x, y) => {
    const dx = x1 - x0, dy = y1 - y0, L = Math.sqrt(dx * dx + dy * dy), ux = dx / L, uy = dy / L;
    const t = (x - x0) * ux + (y - y0) * uy, s = Math.abs((x - x0) * -uy + (y - y0) * ux);
    if (s > w || t < -2 || t > L + 2) return null;
    const f = Math.max(0, Math.min(1, t / L)); return (a + (b - a) * f) * LV;
  });
  // a base: resource arc centred on direction (dx,dy) seen from the command centre
  const DIR = [[1, 0], [0.966, 0.259], [0.866, 0.5], [0.707, 0.707], [0.5, 0.866], [0.259, 0.966], [0, 1]];
  const at = (deg15: number): [number, number] => {
    const k = ((deg15 % 24) + 24) % 24, q = Math.floor(k / 6); let [x, y] = DIR[k % 6];
    for (let i = 0; i < q; i++) [x, y] = [-y, x]; return [x, y];
  };
  const base = (cx: number, cy: number, dir: number, start = false, amt = 1500) => {
    for (let k = 0; k < turns; k++) {
      const [bx, by] = rot(cx, cy, k);
      m.bases.push({ x: bx, y: by }); if (start) m.starts.push({ x: bx, y: by });
      const put = (a: number, r: number, s: number): [number, number] => {
        const lo = at(Math.floor(a)), hi = at(Math.floor(a) + 1), f = a - Math.floor(a);
        const x = cx + (lo[0] + (hi[0] - lo[0]) * f) * r, y = cy + (lo[1] + (hi[1] - lo[1]) * f) * r;
        // snap in the original orientation, then rotate: footprints stay on whole cells
        const sx = Math.round(x - s / 2) + s / 2, sy = Math.round(y - s / 2) + s / 2;
        return rot(sx, sy, k);
      };
      for (let i = 0; i < 8; i++) { const [x, y] = put(dir - 3.85 + i * 1.1, i % 2 ? 7.3 : 8.1, 2); m.alloy.push({ x, y, amt: i % 2 ? amt : amt * 0.75 }); }
      for (const s of [-1, 1]) { const [x, y] = put(dir + s * 6.3, 8, 3); m.vents.push({ x, y }); }
    }
  };

  if (info.id === 'cinder') {
    blob(23, 23, 20, 1); strip(5, 5, 5, 34, 6, 1); strip(5, 5, 34, 5, 6, 1);
    ramp(35, 35, 42, 42, 3.6, 1, 0);
    blob(64, 64, 11, 1, 1.5); ramp(64, 54, 64, 46.5, 4, 1, 0); ramp(54, 64, 46.5, 64, 4, 1, 0);
    blob(104, 23, 15, 1); ramp(92, 34, 86, 40, 3.6, 1, 0);
    strip(50, 25, 50, 33, 2.4, -1.6, 0.6); strip(25, 50, 34, 50, 2.4, -1.6, 0.6);
    strip(80, 52, 85, 58, 2.2, -1.6, 0.6); strip(52, 80, 58, 85, 2.2, -1.6, 0.6);
    base(22.5, 22.5, 15, true); base(20.5, 64.5, 12); base(64.5, 17.5, 18); base(105.5, 21.5, 21, false, 1800);
  } else if (info.id === 'scar') {
    blob(22, 30, 19, 1); strip(6, 12, 6, 48, 6, 1); ramp(40, 30, 47.5, 30, 4, 1, 0);
    strip(10, 118, 44, 84, 3.2, -1.7, 1); strip(54, 74, 64, 64, 2.6, -1.7, 0.8); 
    blob(66, 14, 7, 1, 1); blob(48, 56, 5, 1, 1); 
    base(20.5, 28.5, 12, true); base(52.5, 38.5, 19.5); base(20.5, 66.5, 12); base(94.5, 17.5, 18, false, 1800);
  } else {
    blob(26, 26, 21, 1); strip(5, 5, 5, 40, 6, 1); strip(5, 5, 40, 5, 6, 1);
    ramp(39, 39, 46, 46, 3.8, 1, 0);
    blob(80, 80, 13, 1, 1.5); ramp(80, 68, 80, 60, 4.5, 1, 0);
    strip(56, 34, 56, 44, 2.4, -1.6, 0.8); strip(62, 62, 66, 66, 1.8, -1.6, 0.3);
    base(24.5, 24.5, 15, true); base(24.5, 68.5, 12); base(50.5, 84.5, 12, false, 1800);
  }
  // rim: impassable ridge around the edge
  for (let j = 0; j < V; j++) for (let i = 0; i < V; i++) {
    const e = Math.min(i, j, n - i, n - j);
    if (e < 3) h[j * V + i] = 3.2 + (3 - e) * 1.2 + noise(i * 0.3, j * 0.3, 3) * 2.4;
  }
  // decorative rocks, kept off resources and starts
  const far = (x: number, y: number, d: number) => m.bases.every(b => sq(b.x - x) + sq(b.y - y) > d * d);
  for (let i = 0; i < n * 2; i++) {
    const x = 4 + hash2(i, 1, 5) * (n - 8), y = 4 + hash2(i, 2, 5) * (n - 8);
    if (far(x, y, 12)) m.props.push({ x, y, r: hash2(i, 3, 5) * 6.283, s: 0.4 + hash2(i, 4, 5) });
  }
  return m;
}
