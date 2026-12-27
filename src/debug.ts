// Development helpers, reachable from the console as window.dbg. Not used in play.
import type { Game } from './game.ts';
export const dbg = {
  /** Two mixed armies facing each other near (x,y). */
  battle(g: Game, n = 1, x = 64, y = 64) {
    const kinds: [string, number][] = [['trooper', 16], ['breacher', 6], ['lancer', 6], ['medic', 2], ['jackal', 4], ['bastion', 5], ['warden', 2], ['mortis', 2], ['juggernaut', 2], ['wasp', 4], ['falcon', 2], ['harrower', 1]]; const w = g.w;
    for (const p of [0, 1]) { const ids: number[] = []; let i = 0; for (const [k, c] of kinds) for (let j = 0; j < c * n; j++, i++) ids.push(w.addUnit(k, p, x + (p ? 1 : -1) * (7 + Math.floor(i / 14) * 1.4), y - 9 + (i % 14) * 1.4).id); w.exec(p, { k: 'order', ids, t: 'amove', x: x + (p ? -6 : 6), y }); w.players[p].tier = 3; }
    g.look(x, y);
  },
  forward(g: Game, sec: number) { for (let i = 0; i < sec * 20; i++) g.w.tick([]); g.v.fogTick(1); },
};
