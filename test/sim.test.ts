import test from 'node:test';
import assert from 'node:assert/strict';
import { World } from '../src/sim/world.ts';
import { MAPS, buildMap } from '../src/sim/map.ts';
import { Nav, INF } from '../src/sim/path.ts';
import { DEFS, RESEARCH } from '../src/sim/data.ts';

const mk = (map = 'cinder', ai = [0, 0], seed = 1) => new World({ map, seed, players: ai.map((a, i) => ({ name: 'P' + i, team: i, color: i, ai: a })) });
const run = (w: World, s: number) => { for (let i = 0; i < s * 20; i++) w.tick([]); };
const clearUnits = (w: World) => { for (const u of [...w.units]) w.remove(u); run(w, 0.05); };

test('maps: every base is reachable and every start is mirrored', () => {
  for (const m of MAPS) {
    const d = buildMap(m.id), nav = new Nav(d.n, d.h); assert.equal(d.starts.length, m.players);
    for (const large of [false, true]) { const f = nav.field(nav.cell(d.starts[0].x, d.starts[0].y), large).cost; for (const b of d.bases) assert.notEqual(f[nav.cell(b.x, b.y)], INF, `${m.id} base ${b.x},${b.y} large=${large}`); }
    for (const s of d.starts) assert.equal(d.alloy.filter(a => (a.x - s.x) ** 2 + (a.y - s.y) ** 2 < 144).length, 8);
    const w = mk(m.id); for (const b of d.bases) if (!w.blds.some(h => w.d2(h, b) < 9)) { w.vis[0].fill(1); assert.ok(w.canPlace(0, 'hq', b.x - 2.5, b.y - 2.5), `${m.id} expansion ${b.x},${b.y}`); }
  }
});
test('two identical worlds stay identical', () => {
  const a = mk('cinder', [3, 3], 77), b = mk('cinder', [3, 3], 77); for (let i = 0; i < 5000; i++) { a.tick([]); b.tick([]); if (i % 500 === 0) assert.equal(a.sum(), b.sum(), 'tick ' + i); } assert.equal(a.sum(), b.sum());
});
test('economy is even between starts', () => { for (const m of ['cinder', 'scar']) { const w = mk(m); run(w, 120); const [a, b] = w.players.map(p => p.stats.mined); assert.ok(a > 900 && Math.abs(a - b) / a < 0.06, `${m}: ${a} vs ${b}`); } });
test('build, supply and training rules', () => {
  const w = mk(), p = w.players[0], hq = w.blds.find(b => b.owner === 0)!, e = w.units.find(u => u.owner === 0)!; p.alloy = 1000; p.flux = 500;
  w.tick([{ p: 0, c: { k: 'order', ids: [e.id], t: 'build', b: 'factory', x: hq.x + 6, y: hq.y } }]); assert.notEqual(e.orders[0]?.t, 'build', 'factory needs a barracks');
  let at: number[] | null = null; for (let x = -9; x < 9 && !at; x++) for (let y = -9; y < 9; y++) if (w.canPlace(0, 'barracks', hq.cx + x, hq.cy + y)) { at = [hq.cx + x, hq.cy + y]; break; }
  w.tick([{ p: 0, c: { k: 'order', ids: [e.id], t: 'build', b: 'barracks', x: at![0], y: at![1] } }]); run(w, 60); const b = w.blds.find(b => b.d.id === 'barracks')!; assert.equal(b.prog, 1); assert.equal(e.orders[0]?.t, 'gather', 'builder goes back to work');
  for (let i = 0; i < 5; i++) w.tick([{ p: 0, c: { k: 'train', ids: [b.id], u: 'trooper' } }]); assert.equal(b.queue.length, 5); run(w, 100); assert.equal(p.used, 15, 'stops at the supply limit'); assert.equal(w.units.filter(u => u.d.id === 'trooper').length, 5);
  w.tick([{ p: 0, c: { k: 'train', ids: [b.id], u: 'medic' } }]); assert.equal(b.queue.length, 0, 'medic needs tier II');
});
test('players cannot command what they do not own, and bad input is ignored', () => {
  const w = mk(), u = w.units.find(u => u.owner === 1)!, kind = () => u.orders.map(o => o.t + o.id).join(), before = kind(); const bad: any[] = [{ k: 'order', ids: [u.id], t: 'move', x: 60, y: 60 }, { k: 'order', ids: 'x', t: 'move' }, { k: 'order', ids: [u.id], t: 'move', x: NaN, y: 1 }, { k: 'train', ids: [1], u: '__proto__' }, { k: 'research', id: 3, r: 'nope' }, { k: 'zzz' }, null, 5, { k: 'rally', ids: [w.blds[0].id], x: 'a', y: {} }, { k: 'cancel', id: w.blds[0].id, i: 99 }, { k: 'order', ids: [w.units[0].id], t: 'build', b: 'constructor', x: 1, y: 1 }, { k: 'research', id: w.blds[0].id, r: 'constructor' }];
  for (const c of bad) w.tick([{ p: 0, c }]); assert.equal(kind(), before);
});
test('counters hold at equal cost', () => {
  const duel = (a: string, na: number, b: string, nb: number) => { let s = 0; for (const flip of [0, 1]) { const w = mk('cinder', [0, 0], 5); clearUnits(w); const put = (k: string, n: number, p: number) => { const ids: number[] = []; for (let i = 0; i < n; i++) ids.push(w.addUnit(k, p, 64 + (p ? 6 : -6), 58 + (i % 12)).id); w.exec(p, { k: 'order', ids, t: 'amove', x: 64 + (p ? -5 : 5), y: 64 }); }; put(a, na, flip); put(b, nb, 1 - flip); run(w, 60); const v = (p: number) => w.units.filter(u => u.owner === p).reduce((q, u) => q + u.hp / u.d.hp * (u.d.alloy + u.d.flux), 0); s += v(flip) - v(1 - flip); } return s; };
  for (const [a, na, b, nb] of [['lancer', 10, 'bastion', 4], ['breacher', 6, 'trooper', 15], ['jackal', 8, 'trooper', 16], ['trooper', 16, 'lancer', 8], ['warden', 5, 'wasp', 4], ['falcon', 5, 'harrower', 2], ['bastion', 5, 'breacher', 10]] as const) { const s = duel(a, na, b, nb); console.log(`  ${na} ${a} vs ${nb} ${b}: ${s | 0}`); assert.ok(s > 0, `${a} should beat ${b}`); }
});
test('infantry draw swords when enemy infantry closes in, and only then', () => {
  const swords = (a: string, b: string, gap: number, air = false) => { const w = mk('cinder', [0, 0], 5); clearUnits(w); const x = w.addUnit(a, 0, 64 - gap / 2, 64), y = w.addUnit(b, 1, 64 + gap / 2, 64); void air; for (const [p, u, t] of [[0, x, y], [1, y, x]] as const) w.exec(p, { k: 'order', ids: [u.id], t: 'attack', id: t.id }); let sw = 0, gun = 0; for (let i = 0; i < 100 && !x.dead && !y.dead; i++) { w.tick([]); for (const e of w.events) if (e.t === 'fire' && e.id === x.id) { if (e.fx === 'sword') sw++; else gun++; } } return { sw, gun }; };
  assert.ok(swords('trooper', 'breacher', 1.4).sw > 0, 'trooper swings at close infantry'); assert.ok(swords('lancer', 'trooper', 1.2).sw > 0, 'lancer defends itself');
  assert.equal(swords('trooper', 'trooper', 4.8).sw, 0, 'no swords at range'); assert.equal(swords('lancer', 'bastion', 1.8).sw, 0, 'vehicles are shot, not slashed'); assert.equal(swords('trooper', 'wasp', 1.5).sw, 0, 'aircraft are shot');
});
test('a large group crosses the map and arrives', () => {
  const w = mk(); clearUnits(w); const ids: number[] = []; for (let i = 0; i < 100; i++) ids.push(w.addUnit(i % 4 ? 'trooper' : 'bastion', 0, 22 + i % 10 * 1.4, 26 + (i / 10 | 0) * 1.2).id); w.exec(0, { k: 'order', ids, t: 'move', x: 100, y: 62 }); run(w, 75);
  const l = w.units.filter(u => Math.hypot(u.x - 100, u.y - 62) < 14).length; assert.ok(l >= 97, `${l} of 100 arrived`); assert.ok(w.units.every(u => !w.nav.block[w.nav.cell(u.x, u.y)]), 'nobody inside a wall');
});
test('1000 fighting units stay well inside the tick budget', () => {
  const w = mk(); clearUnits(w); const k = ['trooper', 'trooper', 'lancer', 'breacher', 'bastion', 'jackal', 'wasp', 'mortis']; for (const p of [0, 1]) { const ids: number[] = []; for (let i = 0; i < 500; i++) ids.push(w.addUnit(k[i % 8], p, 64 + (p ? 1 : -1) * (5 + (i / 34 | 0) * 1.3), 40 + i % 34 * 1.4).id); for (let i = 0; i < 500; i += 250) w.exec(p, { k: 'order', ids: ids.slice(i, i + 250), t: 'amove', x: 64 + (p ? -20 : 20), y: 64 }); }
  let worst = 0, sum = 0; for (let i = 0; i < 200; i++) { const t = performance.now(); w.tick([]); const d = performance.now() - t; sum += d; if (i > 20) worst = Math.max(worst, d); } console.log(`  avg ${(sum / 200).toFixed(2)} ms, worst ${worst.toFixed(1)} ms of 50 ms`); assert.ok(sum / 200 < 12);
});
test('data is consistent', () => { for (const d of Object.values(DEFS)) { for (const t of d.trains) assert.ok(DEFS[t]); for (const r of d.research) assert.ok(RESEARCH[r]); const keys = [...d.trains.map(t => DEFS[t].key), ...d.research.filter(r => r !== 'tier3').map(r => RESEARCH[r].key)]; assert.equal(new Set(keys).size, keys.length, d.id + ' hotkeys clash'); } });
