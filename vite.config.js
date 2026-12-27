import { defineConfig } from 'vite';
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
// Players can only share a match when these files are the same.
const rules = createHash('sha256'); for (const f of [...readdirSync('src/sim').sort().map(f => 'src/sim/' + f), 'server/rooms.mjs', 'src/net/client.ts']) rules.update(readFileSync(f, 'utf8').replaceAll('\r', ''));
export default defineConfig({ base: './', define: { __RULES__: JSON.stringify(rules.digest('hex').slice(0, 12)) }, build: { target: 'chrome130', chunkSizeWarningLimit: 1500 }, server: { port: 5199 }, worker: { format: 'es' } });
