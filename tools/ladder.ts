// Win rates between difficulty levels: node tools/ladder.ts <a> <b> <games> [map]
import { World } from '../src/sim/world.ts';
const [a, b, n, map = 'cinder'] = process.argv.slice(2); let wa = 0, wb = 0, dr = 0, t = 0; const len: number[] = [];
for (let i = 0; i < +n; i++) { const f = i & 1, w = new World({ map: i % 4 < 2 ? map : 'scar', seed: 1000 + i * 17, players: [0, 1].map(k => ({ name: '', team: k, color: k, ai: +((k ^ f) ? b : a) })) }); while (w.winner < 0 && w.tickN < 24000) w.tick([]); len.push(w.tickN / 1200); if (w.winner < 0) dr++; else if ((w.winner ^ f) === 0) wa++; else wb++; t += w.tickN; }
console.log(`level ${a} beat level ${b}: ${wa}, lost ${wb}, unfinished at 20m ${dr}, median ${len.sort((x, y) => x - y)[Math.floor(len.length / 2)].toFixed(1)}m`);
