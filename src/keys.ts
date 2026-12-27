// Every hotkey in one table: WASD camera by default, StarCraft II's standard layout, a grid layout, or your own.
import { DEFS, RESEARCH, BUILDING_IDS } from './sim/data.ts';
import { settings, save, el, esc } from './settings.ts';

/** ctx says where a key is live: 'global' everywhere, 'units' on any unit card, 'bld' on any structure card. slot is the place on the 5x3 card. key is the default, sc the StarCraft II letter. */
export interface Action { id: string; name: string; key: string; sc: string; ctx: string; slot: number }
export const BASIC = ['hq', 'extractor', 'hab', 'barracks', 'armory', 'sentry'], ADVANCED = ['factory', 'airfield'];
const BSLOT: Record<string, number> = { hq: 0, extractor: 1, hab: 2, barracks: 5, armory: 6, sentry: 10, factory: 0, airfield: 1 }, RSLOT: Record<string, number> = { tier2: 10, tier3: 10, rigs: 11, overdrive: 10, optics: 11, turbines: 10, infw: 0, infa: 1, vehw: 5, veha: 6 };
export const CAMERA = ['up', 'left', 'down', 'right'];
/** W, A, S and D move the camera on every card, so whatever StarCraft II puts on them moves to a key nearby. */
const WASD: Record<string, string> = { up: 'W', left: 'A', down: 'S', right: 'D', attack: 'F', stop: 'X', guns: 'Q', 'b:hab': 'H', 'b:airfield': 'R', 't:engineer': 'E', 't:trooper': 'Q', 't:breacher': 'E', 't:bastion': 'F', 'r:infw': 'Q', 'r:infa': 'E' };
const A = (ctx: string, id: string, name: string, key: string, slot = -1): Action => ({ ctx, id, name, key: WASD[id] ?? key, sc: key, slot });
export const ACTIONS: Action[] = [
  A('global', 'up', 'Camera up', 'ArrowUp'), A('global', 'left', 'Camera left', 'ArrowLeft'), A('global', 'down', 'Camera down', 'ArrowDown'), A('global', 'right', 'Camera right', 'ArrowRight'),
  A('global', 'army', 'Select whole army', 'F2'), A('global', 'idle', 'Next idle Engineer (with Shift: all)', 'F1'), A('global', 'base', 'Next Command Center', 'Backspace'), A('global', 'alert', 'Jump to last alert', 'Space'), A('global', 'sub', 'Next unit type in selection', 'Tab'),
  ...[1, 2, 3, 4].map(i => A('global', 'cam' + i, `Camera location ${i} (with Shift: save)`, 'F' + (i + 4))), A('global', 'cancel', 'Cancel, or back', 'Escape', 14), A('global', 'menu', 'Game menu', 'F10'), A('global', 'fps', 'Performance readout', 'F3'),
  A('units', 'move', 'Move', 'M', 0), A('units', 'stop', 'Stop', 'S', 1), A('units', 'hold', 'Hold position', 'H', 2), A('units', 'patrol', 'Patrol', 'P', 3), A('units', 'attack', 'Attack', 'A', 4),
  A('combat', 'swords', 'Melee mode', 'E', 5), A('combat', 'guns', 'Ranged mode', 'D', 6), A('combat', 'overdrive', 'Overdrive', 'T', 10),
  A('worker', 'repair', 'Repair', 'R', 5), A('worker', 'gather', 'Gather', 'G', 6), A('worker', 'return', 'Return cargo', 'C', 7), A('worker', 'basic', 'Build structure', 'B', 10), A('worker', 'adv', 'Build advanced structure', 'V', 11),
  ...BASIC.map(b => A('basic', 'b:' + b, DEFS[b].name, DEFS[b].key, BSLOT[b])), ...ADVANCED.map(b => A('adv', 'b:' + b, DEFS[b].name, DEFS[b].key, BSLOT[b])),
  A('bld', 'rally', 'Set rally point', 'Y', 4), A('bld', 'scrap', 'Scrap', 'Delete', 13),
  ...BUILDING_IDS.flatMap(b => [...DEFS[b].trains.map((u, i) => A(b, 't:' + u, DEFS[u].name, DEFS[u].key, i < 4 ? i : i + 1)), ...(b === 'hq' ? [A('hq', 'scan', 'Orbital scan', 'C', 5)] : []), ...DEFS[b].research.filter(r => r !== 'tier3').map(r => A(b, 'r:' + r, r === 'tier2' ? 'Advance tier' : RESEARCH[r].name, RESEARCH[r].key, RSLOT[r]))]),
];
const BY = Object.fromEntries(ACTIONS.map(a => [a.id, a])), alias = (id: string) => id === 'r:tier3' ? 'r:tier2' : id;
export const slotOf = (id: string) => BY[alias(id)].slot;
export const keyOf = (id: string) => settings.keys[alias(id)] ?? BY[alias(id)].key;
/** Layout-independent name of a pressed key, so shortcuts also work with a non-Latin keyboard active. */
export const pressed = (e: KeyboardEvent) => e.code.startsWith('Key') ? e.code[3] : e.code === 'Space' ? 'Space' : e.key.length > 1 ? e.key : e.code;
const SHOW: Record<string, string> = { Escape: 'Esc', Delete: 'Del', Backquote: '`', Comma: ',', Period: '.', Slash: '/', Semicolon: ';', Quote: "'", BracketLeft: '[', BracketRight: ']', Backslash: '\\', Minus: '-', Equal: '=', ArrowUp: '↑', ArrowDown: '↓', ArrowLeft: '←', ArrowRight: '→' };
export const label = (k: string) => SHOW[k] ?? k;
export const show = (id: string) => label(keyOf(id));

const covers = (a: string, b: string) => a === b || a === 'global' || a === 'units' && (b === 'worker' || b === 'combat') || a === 'bld' && BUILDING_IDS.includes(b);
/** Other actions that would answer to the same key on the same card. */
export const clashes = (a: Action, key: string) => ACTIONS.filter(b => b !== a && keyOf(b.id) === key && (covers(a.ctx, b.ctx) || covers(b.ctx, a.ctx)));
const RESERVED = /^(Digit\d|Numpad.*|Arrow.*|Enter|Shift|Control|Alt|Meta|CapsLock|F11|Dead|Unidentified)$/;
/** Give an action a key. Swaps with one action on the same card; refuses anything it would break. Returns a message, or '' when it simply worked. */
export function rebind(id: string, key: string): { ok: boolean; msg: string } {
  const a = BY[id]; if (RESERVED.test(key) && !(CAMERA.includes(id) && key.startsWith('Arrow'))) return { ok: false, msg: `${label(key)} is reserved for the game` }; const c = clashes(a, key), old = keyOf(id);
  if (c.length > 1 || c.length && (c[0].ctx !== a.ctx || clashes(c[0], old).some(x => x !== a))) return { ok: false, msg: `${label(key)} is already used by ${c.map(x => x.name).slice(0, 3).join(', ')}` };
  settings.keys[id] = key; if (c.length) settings.keys[c[0].id] = old; tidy(); return { ok: true, msg: c.length ? `Swapped with ${c[0].name}` : '' };
}
const tidy = () => { for (const k in settings.keys) if (!BY[k] || BY[k].key === settings.keys[k]) delete settings.keys[k]; save(); };
const GRID = 'QWERTASDFGZXCVB';
type Preset = 'wasd' | 'sc2' | 'grid';
/** The other two layouts need the letters around WASD, so there the arrow keys move the camera. */
const layout = (p: Preset, a: Action) => p === 'wasd' ? a.key : p === 'grid' && a.slot >= 0 && a.id !== 'cancel' && a.id !== 'scrap' ? GRID[a.slot] : a.sc;
export function preset(p: Preset) { settings.keys = {}; for (const a of ACTIONS) settings.keys[a.id] = layout(p, a); tidy(); }
/** Keys saved before the camera moved to WASD: keep the grid as it was, and drop only the choices that no longer fit. */
export function migrate() {
  if (settings.keys.move === 'Q' && settings.keys.attack === 'T' && !settings.keys.up) { preset('grid'); return; }
  for (let again = true; again;) { again = false; for (const a of ACTIONS) if (settings.keys[a.id] && clashes(a, settings.keys[a.id]).length) { delete settings.keys[a.id]; again = true; } }
}
migrate();

const SECTIONS: [string, string][] = [['global', 'General'], ['units', 'All units'], ['combat', 'Infantry'], ['worker', 'Engineer'], ['basic', 'Build menu'], ['adv', 'Advanced build menu'], ['bld', 'All structures'], ...BUILDING_IDS.filter(b => ACTIONS.some(a => a.ctx === b)).map(b => [b, DEFS[b].name] as [string, string])];
/** Hotkey editor, used by the main menu and the in-match menu. */
export function hotkeyPage(back: () => void): HTMLElement {
  const d = el('div', 'form hot'); let wait = '', msg = '', bad = false;
  const stop = () => { wait = ''; removeEventListener('keydown', grab, true); };
  const grab = (e: KeyboardEvent) => {
    if (!d.isConnected) { stop(); return; } e.preventDefault(); e.stopImmediatePropagation(); if (/^(Shift|Control|Alt|Meta)/.test(e.key)) return; const k = /^Digit/.test(e.code) ? e.code : pressed(e), id = wait; stop();
    if (k === 'Escape' && id !== 'cancel') { msg = ''; paint(); return; } const r = rebind(id, k); msg = r.msg; bad = !r.ok; paint();
  };
  const paint = () => {
    const top = d.querySelector('.keylist')?.scrollTop ?? 0, is = (p: Preset) => ACTIONS.every(a => keyOf(a.id) === layout(p, a)) ? 'on' : '';
    d.innerHTML = `<h2>Hotkeys</h2><div class="pick"><button data-p="wasd" class="${is('wasd')}">WASD<small>WASD moves the camera</small></button><button data-p="sc2" class="${is('sc2')}">StarCraft II<small>SC2 letters, arrow keys for camera</small></button><button data-p="grid" class="${is('grid')}">Grid<small>Key matches card position, arrow keys for camera</small></button></div><p class="note">Click an action, then press its new key. On a Mac laptop, hold Fn for F keys or choose letters instead.</p><div class="err" role="status" style="${bad ? '' : 'color:var(--good)'}">${esc(msg)}</div><div class="keylist">${SECTIONS.map(([c, n]) => `<h3>${n}</h3>${ACTIONS.filter(a => a.ctx === c).map(a => `<button data-k="${a.id}" class="${wait === a.id ? 'wait' : ''}"><span>${esc(a.name)}</span><b class="${settings.keys[a.id] ? 'own' : ''}">${wait === a.id ? 'Press a key' : esc(show(a.id))}</b></button>`).join('')}`).join('')}</div><div class="row"><button class="go" data-b>Done</button></div>`;
    d.querySelector('.keylist')!.scrollTop = top; d.querySelectorAll<HTMLElement>('[data-p]').forEach(b => b.addEventListener('click', () => { stop(); preset(b.dataset.p as Preset); msg = ''; paint(); })); d.querySelectorAll<HTMLElement>('[data-k]').forEach(b => b.addEventListener('click', () => { stop(); wait = b.dataset.k!; msg = ''; addEventListener('keydown', grab, true); paint(); })); d.querySelector('[data-b]')!.addEventListener('click', () => { stop(); back(); });
  };
  paint(); return d;
}
export const controls = () => `<table class="keys">${([['Left click, drag', 'Select. Shift adds, double click takes every unit of that type on screen'], ['Right click', 'Move, attack, gather, repair, or set a rally point when a structure is selected'], ['Shift + any order', 'Queue it after the current one. Works for moves, attacks, building and rally points'], [`${show('attack')}, then click`, 'Attack-move'], [`${show('move')}, ${show('stop')}, ${show('hold')}, ${show('patrol')}`, 'Move, stop, hold position, patrol'], [`${show('swords')}, ${show('guns')}`, 'Infantry: melee mode, ranged mode'], [`${show('basic')}, ${show('adv')}`, 'Engineer: build menus'], [show('rally'), 'Set a rally point'], ['Ctrl or Cmd + 0-9', 'Set a control group. The number selects it, twice centres on it'], [show('sub'), 'Next unit type in the selection'], [show('army'), 'Select whole army'], [show('idle'), 'Next idle Engineer. With Shift, all of them'], [`${show('cam1')} to ${show('cam4')}`, 'Jump to a camera location. With Shift, save it'], [show('alert'), 'Jump to the last alert'], [show('base'), 'Next Command Center'], [`${CAMERA.map(show).join(' ')}, screen edge, middle drag`, 'Move the camera'], ['Mouse wheel', 'Zoom'], ['Alt', 'Show all health bars'], [show('cancel'), 'Cancel. Cancels the last item in production'], [show('menu'), 'Game menu']]).map(([a, b]) => `<tr><td>${esc(a)}</td><td>${b}</td></tr>`).join('')}</table>`;
