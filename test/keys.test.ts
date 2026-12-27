import test from 'node:test';
import assert from 'node:assert/strict';
import { settings } from '../src/settings.ts';
import { ACTIONS, CAMERA, clashes, keyOf, migrate, preset, rebind, slotOf } from '../src/keys.ts';

const clean = (n: string) => { for (const a of ACTIONS) assert.deepEqual(clashes(a, keyOf(a.id)).map(b => b.id), [], `${n}: ${a.id} on ${keyOf(a.id)}`); };
test('hotkey presets never clash, and match StarCraft II where it has the same command', () => {
  preset('grid'); clean('grid'); assert.equal(keyOf('attack'), 'T'); assert.equal(keyOf('up'), 'ArrowUp'); preset('wasd'); clean('wasd'); assert.equal(CAMERA.map(keyOf).join(''), 'WASD'); assert.deepEqual(settings.keys, {}); preset('sc2'); clean('sc2'); assert.equal(keyOf('left'), 'ArrowLeft');
  const sc: Record<string, string> = { move: 'M', stop: 'S', hold: 'H', patrol: 'P', attack: 'A', overdrive: 'T', repair: 'R', gather: 'G', return: 'C', basic: 'B', adv: 'V', 'b:hq': 'C', 'b:extractor': 'R', 'b:hab': 'S', 'b:barracks': 'B', 'b:armory': 'E', 'b:sentry': 'T', 'b:factory': 'F', 'b:airfield': 'S', 't:engineer': 'S', 't:trooper': 'A', 't:breacher': 'D', 't:bastion': 'S', rally: 'Y', scan: 'C', army: 'F2', idle: 'F1', cam1: 'F5', cam4: 'F8', menu: 'F10' };
  for (const k in sc) assert.equal(keyOf(k), sc[k], k);
});
test('cards never put two actions in one slot', () => {
  const cards = new Set(ACTIONS.map(a => a.ctx)); for (const c of cards) { if (['global', 'units', 'bld'].includes(c)) continue; const l = ACTIONS.filter(a => a.slot >= 0 && (a.ctx === c || a.id === 'cancel' || (c === 'worker' || c === 'combat') && a.ctx === 'units' || !['worker', 'combat', 'basic', 'adv'].includes(c) && a.ctx === 'bld')).map(a => a.slot); assert.equal(new Set(l).size, l.length, c + ' ' + l); } assert.equal(slotOf('r:tier3'), slotOf('r:tier2'));
});
test('rebinding: free key, swap on the same card, refusal elsewhere', () => {
  preset('wasd'); assert.ok(rebind('stop', 'Z').ok); assert.equal(keyOf('stop'), 'Z'); assert.ok(rebind('move', 'F').ok); assert.equal(keyOf('attack'), 'M'); clean('swapped');
  assert.equal(rebind('army', 'F').ok, false); assert.equal(rebind('stop', 'W').ok, false, 'the camera owns W'); assert.equal(rebind('stop', 'Digit1').ok, false); assert.equal(rebind('stop', 'ArrowUp').ok, false); assert.equal(rebind('move', 'R').ok, false, 'repair is on another card'); clean('after refusals');
  assert.ok(rebind('up', 'ArrowUp').ok, 'the camera may use arrows'); clean('arrow'); preset('wasd'); assert.deepEqual(settings.keys, {});
});
test('keys saved before WASD: choices that still fit survive, the rest return to default', () => {
  settings.keys = { stop: 'Z', hold: 'W', 't:trooper': 'D' }; migrate(); assert.deepEqual(settings.keys, { stop: 'Z' }); clean('migrated');
  settings.keys = { move: 'Q', stop: 'W', hold: 'E', patrol: 'R', attack: 'T' }; migrate(); assert.equal(keyOf('stop'), 'W'); assert.equal(keyOf('up'), 'ArrowUp'); clean('old grid'); preset('wasd');
});
