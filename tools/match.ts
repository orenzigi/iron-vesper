// Headless AI match: node tools/match.ts <map> <lvlA> <lvlB> <seed> [minutes]
import { World } from '../src/sim/world.ts';
import { MAPS } from '../src/sim/map.ts';
const [map = 'cinder', a = '3', b = '3', seed = '1', min = '30'] = process.argv.slice(2);
const k = MAPS.find(m => m.id === map)!.players;
const w = new World({ map, seed: +seed, players: Array.from({ length: k }, (_, i) => ({ name: 'AI' + i, team: i, color: i, ai: +(i % 2 ? b : a) })) });
let worst = 0, sum = 0; const t0 = performance.now(); const quiet = process.argv.includes('-q');
while (w.winner < 0 && w.tickN < +min * 1200) {
  const t = performance.now(); w.tick([]); const d = performance.now() - t; sum += d; if (d > worst && w.tickN > 20) worst = d;
  if (!quiet && w.tickN % 1200 === 0) console.log(w.tickN / 1200 + 'm', w.players.map(p => { const u = w.units.filter(u => u.owner === p.id), c: any = {}; u.forEach(e => c[e.d.id] = (c[e.d.id] ?? 0) + 1); return `P${p.id} T${p.tier} ${p.used}/${p.cap} a${p.alloy | 0} f${p.flux | 0} hq${w.blds.filter(b => b.owner === p.id && b.d.id === 'hq').length} b${w.blds.filter(b => b.owner === p.id).length} ${w.ais[p.id]!.mode} ${Object.entries(c).map(([k, v]) => k.slice(0, 4) + v).join(' ')}`; }).join(' | '));
}
console.log(`${map} ${a}v${b} s${seed}: winner ${w.winner} at ${(w.tickN / 1200).toFixed(1)}m avg ${(sum / w.tickN).toFixed(2)}ms worst ${worst.toFixed(1)}ms fields ${w.nav.built} sum ${w.sum()} razed ${w.players.map(p => p.stats.razed)}`);
