// Review page: stages real game scenes for screenshots. ?v=infantry|vehicles|air|base|melee|battle|start|icons
import { World } from '../src/sim/world.ts'; import { View, makeIcons } from '../src/render/view.ts'; import { DEFS } from '../src/sim/data.ts'; import { dbg } from '../src/debug.ts';
const q = new URLSearchParams(location.search), v = q.get('v') ?? 'infantry', D = +(q.get('d') ?? 0);
const errs: string[] = []; addEventListener('error', e => errs.push(e.message)); const t0 = performance.now();
if (v === 'icons') { const I = makeIcons(0); document.body.style.cssText = 'background:#1a1715;display:flex;flex-wrap:wrap;gap:8px;padding:8px'; for (const k in I) { const d = document.createElement('div'); d.style.cssText = 'color:#ccc;font:12px sans-serif;text-align:center'; d.innerHTML = `<img src="${I[k]}" width=160><br>${k}`; document.body.append(d); } (window as any).info = { ms: performance.now() - t0 | 0 }; setTimeout(() => document.title = 'ready', 300); }
else {
  const w = new World({ map: q.get('m') ?? 'cinder', seed: 5, players: [{ name: 'a', team: 0, color: 0, ai: 0 }, { name: 'b', team: 1, color: +(q.get('c') ?? 1), ai: 0 }] } as any); const cv = document.createElement('canvas'); document.body.append(cv);
  const C = 64; const clear = () => { for (const u of [...w.units]) (w as any).remove(u); }, face = (u: any, a: number) => { u.fx = Math.sin(a); u.fy = Math.cos(a); };
  const row = (ids: string[], gap: number, y: number, p = 0, a = 0.5) => { let x = C - (ids.reduce((s, i) => s + DEFS[i].radius * 2 + gap, 0) - gap) / 2; for (const id of ids) { x += DEFS[id].radius; face(w.addUnit(id, p, x, y), a); x += DEFS[id].radius + gap; } };
  let dist = 9, cx = C, cz = C, ticks = 1; if (v !== 'start') clear();
  if (v === 'infantry') { row(['engineer', 'trooper', 'breacher', 'lancer', 'medic'], 0.75, C + 0.3); dist = 15; }
  if (v === 'vehicles') { row(['jackal', 'bastion', 'warden'], 1.1, C - 1.2); row(['mortis', 'juggernaut'], 1.6, C + 2.6); dist = 17; }
  if (v === 'air') { row(['wasp', 'falcon', 'harrower'], 1.2, C); dist = 18; }
  if (v === 'base') { const B = (id: string, x: number, y: number, p = 0) => (w as any).addBuilding(id, p, C + x, C + y, true); let ok = true; try { B('hq', -8, -7); B('barracks', -1, -7); B('factory', 4, -8); B('airfield', -9, 1); B('armory', -3, 1); B('hab', 2, 1); B('hab', 2, 4); B('sentry', 5, 1); B('extractor', 5, 4); } catch (e) { errs.push(String(e)); ok = false; } void ok; dist = 30; cz = C; }
  if (v === 'melee') { for (let i = 0; i < 10; i++) for (const p of [0, 1]) w.addUnit(['trooper', 'breacher', 'trooper', 'lancer', 'trooper'][i % 5], p, C + (p ? 1 : -1) * (0.75 + (i > 4 ? 1.3 : 0)), C - 2.2 + (i % 5) * 1.25); for (const p of [0, 1]) w.exec(p, { k: 'order', ids: w.units.filter(u => u.owner === p).map(u => u.id), t: 'amove', x: C + (p ? -4 : 4), y: C } as any); dist = 15; ticks = +(q.get('t') ?? 26); }
  const vw = new View(cv, w, 0, 2); vw.fogF.fill(1); w.vis[0].fill(2); (w as any).vis[0].fill(2);
  if (v === 'battle') { dbg.battle({ w, look() {}, v: vw } as any, +(q.get('n') ?? 1)); dist = 34; ticks = +(q.get('t') ?? 120); }
  if (v === 'start') { cx = vw.tx; cz = vw.tz; dist = 32; ticks = 20; }
  vw.want = vw.dist = D || dist; vw.tx = vw.cx = +(q.get('x') ?? cx); vw.tz = vw.cz = +(q.get('y') ?? cz);
  const seeAll = () => w.vis[0].fill(2), go = () => { for (let i = 0; i < ticks; i++) { w.tick([]); seeAll(); vw.events(w.events); for (let k = 0; k < 3; k++) vw.frame(0.0167, (k + 1) / 3); } }; Object.assign(window as any, { vw, w }); const min = vw.want; go(); vw.dist = min; for (let i = 0; i < (ticks < 5 ? 40 : 1); i++) { vw.want = min; vw.frame(0.02, 1); vw.dist = min; }
  const g = vw.gl, info = { ms: performance.now() - t0 | 0, tris: 0, units: w.units.length, errs }; const F = vw.flocks; for (const k in F) { info.tris += F[k].near.geo.instanceCount * F[k].near.tris; } void g; (window as any).info = info; requestAnimationFrame(() => { vw.frame(0.001, 1); document.title = 'ready'; });
}
