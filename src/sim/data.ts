// All balance data. Times are in seconds, distances in map cells.
export const TPS = 20;
/** Browsers may round ** differently, and one stray bit puts an online match out of sync. */
export const sq = (v: number) => v * v;

export type Tag = 'bio' | 'mech' | 'light' | 'armored' | 'air' | 'struct';

export interface Weapon {
  dmg: number; range: number; cd: number;
  hits: 'g' | 'a' | 'b';               // ground, air, both
  bonus?: Partial<Record<Tag, number>>;
  splash?: number; speed?: number;     // projectile speed; absent = instant hit
  min?: number; ground?: boolean;      // ground: aimed at a spot, can be dodged
  up: number;                          // damage per weapon upgrade level
  fx: 'rifle' | 'shotgun' | 'rocket' | 'auto' | 'cannon' | 'flak' | 'missile' | 'artillery' | 'heavy' | 'bomb' | 'tool' | 'sword';
}

export interface Def {
  id: string; name: string; desc: string; key: string; // key: default hotkey, after StarCraft II
  kind: 'unit' | 'building';
  alloy: number; flux: number; time: number; hp: number; armor: number; sight: number;
  tags: Tag[]; tier: number; req?: string;
  weapons: Weapon[]; melee?: Weapon;   // melee: drawn when enemy infantry gets within reach
  charge?: Weapon;                     // the only weapon in melee stance: hits harder and strikes anything on the ground
  radius: number;
  // units
  speed: number; supply: number; air: boolean; large: boolean; moveShoot: boolean; heal: number; worker: boolean;
  // buildings
  size: number; gives: number; trains: string[]; research: string[];
}

const U = (d: Partial<Def> & { id: string; name: string; desc: string; key: string }): Def => ({
  kind: 'unit', alloy: 0, flux: 0, time: 10, hp: 50, armor: 0, sight: 9, tags: [], tier: 1, weapons: [], radius: 0.4,
  speed: 3, supply: 1, air: false, large: false, moveShoot: false, heal: 0, worker: false, size: 0, gives: 0, trains: [], research: [], ...d,
});
const B = (d: Partial<Def> & { id: string; name: string; desc: string; key: string }): Def =>
  U({ kind: 'building', tags: ['struct', 'armored', 'mech'], armor: 1, supply: 0, speed: 0, radius: (d.size ?? 3) / 2, ...d });

const blade = (dmg: number, cd: number, bonus?: Weapon['bonus']): Weapon => ({ dmg, cd, range: 0.6, hits: 'g', up: 1, bonus, fx: 'sword' });
const list: Def[] = [
  U({ id: 'engineer', name: 'Engineer', key: 'S', desc: 'Gathers, builds and repairs.', alloy: 50, time: 11, hp: 45, sight: 8, speed: 3.4, radius: 0.36, tags: ['bio', 'light'], worker: true,
    weapons: [{ dmg: 5, range: 0.4, cd: 1, hits: 'g', up: 0, fx: 'tool' }] }),
  U({ id: 'trooper', name: 'Trooper', key: 'A', desc: 'Versatile rifle infantry. Hits ground and air, draws a sword up close.', alloy: 50, time: 16, hp: 50, speed: 3.15, radius: 0.36, tags: ['bio', 'light'],
    weapons: [{ dmg: 6, range: 5, cd: 0.6, hits: 'b', up: 1, fx: 'rifle' }], melee: blade(10, 0.75) }),
  U({ id: 'breacher', name: 'Breacher', key: 'D', desc: 'Shield-bearing shotgun infantry. Holds the line and dominates sword fights.', alloy: 100, flux: 25, time: 21, hp: 135, armor: 1, supply: 2, speed: 3, radius: 0.5, tags: ['bio', 'armored'],
    weapons: [{ dmg: 11, range: 2.4, cd: 0.8, hits: 'g', bonus: { light: 6 }, up: 1, fx: 'shotgun' }], melee: blade(20, 0.9, { light: 6 }) }),
  U({ id: 'lancer', name: 'Lancer', key: 'R', desc: 'Rocket infantry. Kills armor and aircraft.', alloy: 75, flux: 25, time: 20, hp: 65, supply: 2, speed: 3, radius: 0.4, tags: ['bio', 'light'],
    weapons: [{ dmg: 10, range: 6, cd: 1.25, hits: 'b', bonus: { armored: 12 }, speed: 15, up: 2, fx: 'rocket' }], melee: blade(9, 0.8) }),
  U({ id: 'medic', name: 'Medic', key: 'G', desc: 'Heals nearby infantry automatically.', alloy: 75, flux: 50, time: 22, hp: 70, supply: 1, speed: 3.3, radius: 0.38, tags: ['bio', 'light'], tier: 2, heal: 11, melee: blade(7, 0.9) }),
  U({ id: 'jackal', name: 'Jackal', key: 'E', desc: 'Fast raider that burns down light units. Fires on the move.', alloy: 100, time: 20, hp: 95, supply: 2, speed: 5.6, radius: 0.62, sight: 10, tags: ['mech', 'light'], moveShoot: true,
    weapons: [{ dmg: 9, range: 4.5, cd: 1, hits: 'g', bonus: { light: 9 }, splash: 0.8, up: 1, fx: 'auto' }] }),
  U({ id: 'bastion', name: 'Bastion', key: 'S', desc: 'Main battle tank. Strong against armor, fires on the move.', alloy: 150, flux: 100, time: 32, hp: 200, armor: 1, supply: 3, speed: 2.9, radius: 0.88, large: true, sight: 10, tags: ['mech', 'armored'], tier: 2, moveShoot: true,
    weapons: [{ dmg: 20, range: 6.5, cd: 1.7, hits: 'g', bonus: { armored: 14 }, splash: 0.9, speed: 26, up: 3, fx: 'cannon' }] }),
  U({ id: 'warden', name: 'Warden', key: 'C', desc: 'Flak carrier. Area damage against aircraft, weak against ground.', alloy: 125, flux: 50, time: 25, hp: 150, armor: 1, supply: 2, speed: 3.4, radius: 0.78, large: true, sight: 11, tags: ['mech', 'armored'], tier: 2,
    weapons: [{ dmg: 10, range: 8.5, cd: 0.7, hits: 'a', bonus: { light: 5 }, splash: 1.3, speed: 24, up: 1, fx: 'flak' }, { dmg: 6, range: 5, cd: 0.7, hits: 'g', up: 1, fx: 'auto' }] }),
  U({ id: 'mortis', name: 'Mortis', key: 'R', desc: 'Siege artillery. Huge range, helpless up close.', alloy: 175, flux: 150, time: 40, hp: 140, armor: 1, supply: 4, speed: 2.3, radius: 0.92, large: true, sight: 10, tags: ['mech', 'armored'], tier: 3,
    weapons: [{ dmg: 38, range: 13, min: 4, cd: 3.8, hits: 'g', bonus: { struct: 40, armored: 12 }, splash: 1.8, speed: 13, ground: true, up: 4, fx: 'artillery' }] }),
  U({ id: 'juggernaut', name: 'Juggernaut', key: 'T', desc: 'Assault walker. Tremendous armor and firepower.', alloy: 300, flux: 250, time: 55, hp: 500, armor: 3, supply: 6, speed: 2.25, radius: 1.05, large: true, sight: 11, tags: ['mech', 'armored'], tier: 3, moveShoot: true,
    weapons: [{ dmg: 32, range: 7, cd: 1.1, hits: 'b', bonus: { armored: 14 }, speed: 30, up: 4, fx: 'heavy' }] }),
  U({ id: 'wasp', name: 'Wasp', key: 'E', desc: 'Gunship. Strikes ground targets from over cliffs.', alloy: 150, flux: 100, time: 32, hp: 155, supply: 3, speed: 4.2, radius: 0.8, air: true, sight: 10, tags: ['mech', 'armored', 'air'], tier: 2,
    weapons: [{ dmg: 14, range: 5, cd: 0.85, hits: 'g', bonus: { light: 4 }, speed: 20, up: 1, fx: 'missile' }] }),
  U({ id: 'falcon', name: 'Falcon', key: 'V', desc: 'Interceptor. Only attacks aircraft.', alloy: 125, flux: 75, time: 26, hp: 125, supply: 2, speed: 6.2, radius: 0.75, air: true, sight: 11, tags: ['mech', 'light', 'air'], tier: 2, moveShoot: true,
    weapons: [{ dmg: 13, range: 6, cd: 1, hits: 'a', bonus: { armored: 9 }, speed: 22, up: 1, fx: 'missile' }] }),
  U({ id: 'harrower', name: 'Harrower', key: 'B', desc: 'Heavy bomber. Flattens bases and clumped armies.', alloy: 250, flux: 225, time: 52, hp: 390, armor: 2, supply: 6, speed: 2.9, radius: 1.3, air: true, sight: 11, tags: ['mech', 'armored', 'air'], tier: 3, moveShoot: true,
    weapons: [{ dmg: 42, range: 3, cd: 2.4, hits: 'g', bonus: { struct: 35 }, splash: 2, speed: 9, ground: true, up: 4, fx: 'bomb' }] }),

  B({ id: 'hq', name: 'Command Center', key: 'C', desc: 'Trains Engineers, receives resources and advances your tier.', alloy: 400, time: 62, hp: 1500, sight: 11, size: 5, gives: 15, trains: ['engineer'], research: ['tier2', 'tier3', 'rigs'] }),
  B({ id: 'hab', name: 'Hab Module', key: 'S', desc: 'Raises your supply limit by 8.', alloy: 100, time: 20, hp: 400, sight: 7, size: 2, gives: 8 }),
  B({ id: 'extractor', name: 'Extractor', key: 'R', desc: 'Built on a Flux vent. Lets Engineers gather Flux.', alloy: 75, time: 20, hp: 500, sight: 7, size: 3 }),
  B({ id: 'barracks', name: 'Barracks', key: 'B', desc: 'Trains infantry.', alloy: 150, time: 40, hp: 1000, sight: 9, size: 3, req: 'hq', trains: ['trooper', 'breacher', 'lancer', 'medic'], research: ['overdrive', 'optics'] }),
  B({ id: 'factory', name: 'Factory', key: 'F', desc: 'Builds vehicles.', alloy: 150, flux: 75, time: 44, hp: 1250, sight: 9, size: 4, req: 'barracks', trains: ['jackal', 'bastion', 'warden', 'mortis', 'juggernaut'], research: ['turbines'] }),
  B({ id: 'airfield', name: 'Airfield', key: 'S', desc: 'Builds aircraft.', alloy: 150, flux: 100, time: 42, hp: 1200, sight: 9, size: 4, tier: 2, req: 'factory', trains: ['wasp', 'falcon', 'harrower'] }),
  B({ id: 'armory', name: 'Armory', key: 'E', desc: 'Researches weapon and armor upgrades.', alloy: 125, flux: 50, time: 30, hp: 850, sight: 8, size: 3, req: 'barracks', research: ['infw', 'infa', 'vehw', 'veha'] }),
  B({ id: 'sentry', name: 'Sentry Gun', key: 'T', desc: 'Defensive turret. Hits ground and air.', alloy: 100, flux: 25, time: 20, hp: 260, armor: 2, sight: 10, size: 2, req: 'barracks',
    weapons: [{ dmg: 14, range: 7, cd: 0.8, hits: 'b', up: 0, fx: 'auto' }] }),
];
/** Melee stance: sword damage goes up by this much, but the gun stays slung. */
export const CHARGE = 1.5, STANCE_TICKS = 10;
for (const d of list) if (d.melee && d.weapons.length) d.charge = { ...d.melee, dmg: Math.round(d.melee.dmg * CHARGE), bonus: d.melee.bonus && Object.fromEntries(Object.entries(d.melee.bonus).map(([k, v]) => [k, Math.round(v! * CHARGE)])) };
export const DEFS: Record<string, Def> = Object.fromEntries(list.map(d => [d.id, d]));
export const UNIT_IDS = list.filter(d => d.kind === 'unit').map(d => d.id);
export const BUILDING_IDS = list.filter(d => d.kind === 'building').map(d => d.id);

export interface Research { id: string; name: string; desc: string; key: string; levels: { alloy: number; flux: number; time: number; tier: number; req?: string }[] }
const rl: Research[] = [
  { id: 'tier2', name: 'Advance to Tier II', key: 'B', desc: 'Unlocks tanks, flak, medics and the Airfield.', levels: [{ alloy: 150, flux: 100, time: 45, tier: 1, req: 'barracks' }] },
  { id: 'tier3', name: 'Advance to Tier III', key: 'B', desc: 'Unlocks artillery, Juggernauts and heavy bombers.', levels: [{ alloy: 250, flux: 200, time: 60, tier: 2, req: 'factory' }] },
  { id: 'rigs', name: 'Harvest Rigs', key: 'R', desc: 'Engineers carry 20% more Alloy.', levels: [{ alloy: 150, flux: 100, time: 50, tier: 2 }] },
  { id: 'overdrive', name: 'Overdrive', key: 'T', desc: 'Troopers and Breachers can burn 10 health to move and fire 50% faster for 8 seconds.', levels: [{ alloy: 100, flux: 100, time: 60, tier: 1 }] },
  { id: 'optics', name: 'Lancer Optics', key: 'C', desc: 'Lancers gain +1 range.', levels: [{ alloy: 125, flux: 125, time: 55, tier: 2 }] },
  { id: 'turbines', name: 'Turbines', key: 'B', desc: 'Jackals and Wasps move 20% faster.', levels: [{ alloy: 125, flux: 100, time: 50, tier: 2 }] },
  { id: 'infw', name: 'Infantry Weapons', key: 'W', desc: 'More damage for all infantry.', levels: [{ alloy: 100, flux: 100, time: 75, tier: 1 }, { alloy: 150, flux: 150, time: 90, tier: 2 }, { alloy: 200, flux: 200, time: 105, tier: 3 }] },
  { id: 'infa', name: 'Infantry Armor', key: 'A', desc: '+1 armor for all infantry.', levels: [{ alloy: 100, flux: 100, time: 75, tier: 1 }, { alloy: 150, flux: 150, time: 90, tier: 2 }, { alloy: 200, flux: 200, time: 105, tier: 3 }] },
  { id: 'vehw', name: 'Vehicle Weapons', key: 'V', desc: 'More damage for vehicles and aircraft.', levels: [{ alloy: 100, flux: 100, time: 75, tier: 1 }, { alloy: 175, flux: 175, time: 90, tier: 2 }, { alloy: 250, flux: 250, time: 105, tier: 3 }] },
  { id: 'veha', name: 'Vehicle Plating', key: 'P', desc: '+1 armor for vehicles and aircraft.', levels: [{ alloy: 100, flux: 100, time: 75, tier: 1 }, { alloy: 175, flux: 175, time: 90, tier: 2 }, { alloy: 250, flux: 250, time: 105, tier: 3 }] },
];
export const RESEARCH: Record<string, Research> = Object.fromEntries(rl.map(r => [r.id, r]));

export const SUPPLY_MAX = 200;
/** Share of a human's income that each computer level earns from the same work. */
export const AI_INCOME = [1, 0.75, 0.75, 0.75, 0.9375];
export const CARRY_ALLOY = 5, CARRY_FLUX = 4;
export const GATHER_TICKS_ALLOY = 40, GATHER_TICKS_FLUX = 30;
export const SCAN_CD = 60, SCAN_TIME = 9, SCAN_R = 10;
export const QUEUE_MAX = 5, RALLY_MAX = 8;
