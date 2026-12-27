# Iron Vesper

A dark, fast real-time strategy game for desktop. Space marines, tanks and aircraft; two resources, three tech tiers; skirmish against four AI levels, or play others online with room codes.

**Play in the browser:** https://orenzigi.github.io/iron-vesper/ (a computer with a mouse and keyboard)

Every push to `main` runs the tests and, if they pass, updates that page.

## Run

```bash
npm install
npm start          # build and open the desktop app
npm run dev        # browser version with live reload, http://localhost:5199
npm run dist:mac   # packaged app and DMG in release/
npm run dist:win   # Windows installer (not tested yet)
```

The Mac build is not signed. On another Mac, the first launch has to be allowed in System Settings, Privacy & Security.

## Play online

One player opens **Play online**, creates a room and shares its 5-character code. Everyone needs the same version of the game; the browser version and the desktop app can play together.

- **Direct (default):** players' computers connect straight to the host's, using WebRTC. The free public [PeerJS](https://peerjs.com) service introduces them, so there is no server to run. The match runs in the host's window: if the host leaves, it ends. Players in a room can see each other's IP address, and some strict networks block direct connections.
- **Relay on the same network:** in the desktop app, choose Relay server, then "Run a relay on this computer". The screen shows the address the others enter.
- **Relay over the internet:** run `server/relay.mjs` on any host that supports Node and WebSockets. It needs `server/rooms.mjs` and the `ws` package, and reads the port from `PORT` (default 8787). Players enter `wss://your-host` as the relay server. The browser version accepts only `wss://` relays.

The host or relay only orders and forwards commands. Every client simulates the whole match, so a modified client could reveal the map. Matches are not cheat-proof.

If a player drops, the match pauses for up to 45 seconds while their game reconnects. After that they forfeit.

## Controls

W, A, S and D move the camera. Other hotkeys follow StarCraft II except where it uses those four letters: attack is F, stop is X. Change any of them under Settings, Hotkeys, or in the match menu (F10), where you can also switch to StarCraft II's own letters or a grid layout, both with the arrow keys for the camera.

- **Rally points:** select a structure and right-click. Shift adds more stops, and right-clicking the structure itself clears them.
- **Queued orders:** hold Shift while giving orders. The route is drawn while the units are selected.
- **Melee mode:** E gives Troopers, Breachers and Lancers swords only, for 50% more sword damage and no ranged attack. D switches back.
- **Cameras:** Shift+F5 to F8 saves a view and F5 to F8 returns to it.

## Code

| Path | What it holds |
| --- | --- |
| `src/sim` | Deterministic simulation: unit data, maps, pathfinding, rules, AI |
| `src/render` | Three.js view and effects. `army.ts` and `works.ts` hold every model, built in code with the `forge.ts` kit |
| `concepts` | Art review pages. With `npm run dev`, open `/concepts/game.html?v=infantry` (or `vehicles`, `air`, `base`, `melee`, `battle`, `icons`) |
| `src/game.ts`, `src/main.ts` | Match input and HUD; menus and lobby |
| `src/keys.ts` | Every hotkey and its place on the command card, the three layouts, and the hotkey editor |
| `src/net`, `server` | Connections. `server/rooms.mjs` holds the room logic shared by the relay and the player who hosts |
| `electron` | Desktop shell |

Balance lives in `src/sim/data.ts`. Simulation code must not use `Math.random`, the clock or trigonometry, or online matches will fall out of sync.

```bash
npm test                              # rules, determinism, performance, networking
npm run typecheck
node tools/ladder.ts 2 3 14           # AI level 2 against 3, 14 matches
node tools/match.ts cinder 3 3 1000   # trace one AI match
```
