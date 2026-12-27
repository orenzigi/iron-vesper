import test from 'node:test';
import assert from 'node:assert/strict';
import { World } from '../src/sim/world.ts';
import { DEFS } from '../src/sim/data.ts';

const mk = () => { const w = new World({ map: 'cinder', seed: 5, players: [0, 1].map(i => ({ name: 'P' + i, team: i, color: i, ai: 0 })) }); for (const u of [...w.units]) w.remove(u); w.tick([]); return w; };
const run = (w: World, s: number) => { for (let i = 0; i < s * 20; i++) w.tick([]); };
const shots = (w: World, id: number, n: number) => { const out: string[] = []; for (let i = 0; i < n; i++) { w.tick([]); for (const e of w.events) if (e.t === 'fire' && e.id === id) out.push(e.fx!); } return out; };

test('melee stance: swords only, harder hits, no reach, and back again', () => {
  const w = mk(), a = w.addUnit('trooper', 0, 60, 64), b = w.addUnit('bastion', 1, 64, 64); b.d = { ...b.d, weapons: [] };
  w.tick([{ p: 0, c: { k: 'stance', ids: [a.id], on: true } }]); assert.ok(a.sword); w.exec(0, { k: 'order', ids: [a.id], t: 'hold' });
  assert.deepEqual(shots(w, a.id, 60), [], 'cannot hurt anything 4 cells away'); w.exec(0, { k: 'order', ids: [a.id], t: 'attack', id: b.id }); const hp = b.hp, f = shots(w, a.id, 80);
  assert.ok(f.length > 2 && f.every(x => x === 'sword'), 'closes in and cuts, even at tanks'); assert.ok(b.hp < hp); assert.ok(DEFS.trooper.charge!.dmg > DEFS.trooper.melee!.dmg);
  w.exec(0, { k: 'stance', ids: [a.id], on: false }); a.x = 58; w.exec(0, { k: 'order', ids: [a.id], t: 'attack', id: b.id }); assert.ok(shots(w, a.id, 60).includes('rifle'), 'shoots again');
});
test('melee stance cannot touch aircraft, cuts structures, and is refused for others', () => {
  const w = mk(), a = w.addUnit('breacher', 0, 63, 64), air = w.addUnit('wasp', 1, 64, 64), t = w.addUnit('bastion', 0, 50, 64), m = w.addUnit('medic', 0, 52, 64), foe = w.addUnit('trooper', 1, 40, 64); air.d = { ...air.d, weapons: [] };
  w.exec(0, { k: 'stance', ids: [a.id, t.id, m.id, foe.id], on: true }); assert.deepEqual([a.sword, t.sword, m.sword, foe.sword], [true, false, false, false]); assert.deepEqual(shots(w, a.id, 40), []);
  w.remove(air); w.remove(foe); const hab = w.addBuilding('hab', 1, 68, 63, true); w.exec(0, { k: 'order', ids: [a.id], t: 'amove', x: 72, y: 64 }); const hp = hab.hp; run(w, 8); assert.ok(hab.hp < hp, 'structure takes sword damage');
});
test('rally points: queue, gather, clear', () => {
  const w = mk(), hq = w.blds.find(b => b.owner === 0)!, p = w.players[0]; p.alloy = 1000; const alloy = w.res.find(r => r.d.id === 'alloy' && w.d2(r, hq) < 144)!; const cx = 64, cy = 64;
  w.exec(0, { k: 'rally', ids: [hq.id], x: cx, y: cy }); w.exec(0, { k: 'rally', ids: [hq.id], x: cx + 6, y: cy, q: true }); assert.equal(hq.rally.length, 2);
  w.exec(0, { k: 'train', ids: [hq.id], u: 'engineer' }); run(w, 11.2); const u = w.units.find(u => u.owner === 0)!; assert.deepEqual(u.orders.map(o => o.t), ['move', 'move']); run(w, 40); assert.ok(Math.hypot(u.x - cx - 6, u.y - cy) < 2, 'walks both legs');
  w.exec(0, { k: 'rally', ids: [hq.id], x: alloy.x, y: alloy.y, id: alloy.id }); w.exec(0, { k: 'train', ids: [hq.id], u: 'engineer' }); run(w, 11.2); assert.equal(w.units.at(-1)!.orders[0].t, 'gather');
  w.exec(0, { k: 'rally', ids: [hq.id], x: hq.x, y: hq.y, id: hq.id }); assert.equal(hq.rally.length, 0);
  for (const id of [1e9, hq.id]) w.exec(1, { k: 'rally', ids: [hq.id], x: 60, y: 60, id }); assert.equal(hq.rally.length, 0, 'enemies cannot set it');
});
test('queued orders run in sequence, also after holding position', () => {
  const w = mk(), u = w.addUnit('trooper', 0, 60, 64); w.exec(0, { k: 'order', ids: [u.id], t: 'hold' });
  for (const [x, y] of [[64, 64], [64, 68], [60, 68]]) w.exec(0, { k: 'order', ids: [u.id], t: 'move', x, y, q: true }); assert.equal(u.orders.length, 3); run(w, 8); assert.ok(Math.hypot(u.x - 60, u.y - 68) < 1); assert.equal(u.orders.length, 0);
});
