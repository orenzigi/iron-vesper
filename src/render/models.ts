// Every model in the game, built once in a detailed and a distant version.
import * as THREE from 'three';
import { Forge } from './forge.ts';
import { ARMY } from './army.ts';
import { WORKS } from './works.ts';

const MODELS: Record<string, (f: Forge) => void> = { ...ARMY, ...WORKS };
/** Infantry are drawn a little larger than life so they read at a distance. */
const SCALE: Record<string, number> = { trooper: 1.05, breacher: 1.04, lancer: 1.05, medic: 1.05, engineer: 1.03, jackal: 1.05, wasp: 0.95, falcon: 0.95, harrower: 0.98, extractor: 0.95, sentry: 1.02 };
export const AIRCRAFT = new Set(['wasp', 'falcon', 'harrower']);
const cache = new Map<string, THREE.BufferGeometry>();
export function model(id: string, far = false): THREE.BufferGeometry {
  const key = far ? id + '~' : id; let g = cache.get(key);
  if (!g) { const small = id in ARMY || AIRCRAFT.has(id), f = new Forge(far, small ? 0.09 : 0.16); MODELS[id](f); g = f.build({ scale: SCALE[id] ?? 1, floor: !AIRCRAFT.has(id), cell: small ? 0.3 : 0.45 }); cache.set(key, g); }
  return g;
}
export const MODEL_IDS = Object.keys(MODELS);
/** Muzzle position: forward, up, sideways. */
export const MUZZLE: Record<string, [number, number, number]> = { trooper: [0.88, 0.88, 0.07], breacher: [0.72, 0.86, 0.26], lancer: [0.55, 1.16, 0.22], engineer: [0.52, 0.86, 0.07], jackal: [0.3, 1.0, 0.06], bastion: [1.28, 1.0, 0], warden: [0.55, 1.6, 0.1], mortis: [0.65, 2.1, 0], juggernaut: [1.2, 1.5, 0.88], wasp: [0.9, -0.2, 0.36], falcon: [0.75, -0.1, 0.52], harrower: [0, -0.45, 0], sentry: [1.05, 1.22, 0.5] };
