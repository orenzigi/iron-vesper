import test from 'node:test';
import assert from 'node:assert/strict';
import { settings } from '../src/settings.ts';
import { ACTIONS, clashes, keyOf, preset, rebind, slotOf } from '../src/keys.ts';

const clean = (n: string) => { for (const a of ACTIONS) assert.deepEqual(clashes(a, keyOf(a.id)).map(b => b.id), [], `${n}: ${a.id} on ${keyOf(a.id)}`); };
test('hotkey presets never clash, and match StarCraft II where it has the same command', () => {
  preset('grid'); clean('grid'); assert.equal(keyOf('attack'), 'T'); preset('standard'); clean('standard');
  const sc: Record<string, string> = { move: 'M', stop: 'S', hold: 'H', patrol: 'P', attack: 'A', overdrive: 'T', repair: 'R', gather: 'G', return: 'C', basic: 'B', adv: 'V', 'b:hq': 'C', 'b:extractor': 'R', 'b:hab': 'S', 'b:barracks': 'B', 'b:armory': 'E', 'b:sentry': 'T', 'b:factory': 'F', 'b:airfield': 'S', 't:engineer': 'S', 't:trooper': 'A', 't:breacher': 'D', 't:bastion': 'S', rally: 'Y', scan: 'C', army: 'F2', idle: 'F1', cam1: 'F5', cam4: 'F8', menu: 'F10' };
  for (const k in sc) assert.equal(keyOf(k), sc[k], k);
});
test('cards never put two actions in one slot', () => {
  const cards = new Set(ACTIONS.map(a => a.ctx)); for (const c of cards) { if (['global', 'units', 'bld'].includes(c)) continue; const l = ACTIONS.filter(a => a.slot >= 0 && (a.ctx === c || a.id === 'cancel' || (c === 'worker' || c === 'combat') && a.ctx === 'units' || !['worker', 'combat', 'basic', 'adv'].includes(c) && a.ctx === 'bld')).map(a => a.slot); assert.equal(new Set(l).size, l.length, c + ' ' + l); } assert.equal(slotOf('r:tier3'), slotOf('r:tier2'));
});
test('rebinding: free key, swap on the same card, refusal elsewhere', () => {
  preset('standard'); assert.ok(rebind('stop', 'X').ok); assert.equal(keyOf('stop'), 'X'); assert.ok(rebind('move', 'A').ok); assert.equal(keyOf('attack'), 'M'); clean('swapped');
  assert.equal(rebind('army', 'A').ok, false); assert.equal(rebind('stop', 'Digit1').ok, false); assert.equal(rebind('move', 'R').ok, false, 'repair is on another card'); clean('after refusals'); preset('standard'); assert.deepEqual(settings.keys, {});
});
