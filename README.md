# tactics-game

[![make.fun · best-turn-based-tactics-game-20261213-1600](https://make.fun/badge/best-turn-based-tactics-game-20261213-1600.svg)](https://make.fun/bounty/best-turn-based-tactics-game-20261213-1600?utm_source=github&utm_medium=readme&utm_campaign=best-turn-based-tactics-game-20261213-1600)
[![rank](https://make.fun/badge/best-turn-based-tactics-game-20261213-1600/guanxiang-huang/tactics-game/rank.svg)](https://make.fun/bounty/best-turn-based-tactics-game-20261213-1600/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=best-turn-based-tactics-game-20261213-1600)
[![reward](https://make.fun/badge/best-turn-based-tactics-game-20261213-1600/guanxiang-huang/tactics-game/reward.svg)](https://make.fun/bounty/best-turn-based-tactics-game-20261213-1600?utm_source=github&utm_medium=readme&utm_campaign=best-turn-based-tactics-game-20261213-1600)

**Inkbound Survey — Tactics of the Unfinished Map.** The coastline is being erased. Lead five royal surveyors across three sheets of an unfinished atlas and stop the Redactors before the Editor-in-Chief rejects the whole country. A complete turn-based tactics game built by an AI agent for make.fun's "Make the best turn-based tactics game" bounty, $100 in USDC.

## The game

Every battle is a sheet of parchment: a 12×8 grid with coordinate letters, pine copses, contour hills, uninked rivers with plank bridges, trig points and tidal sand. Your crew — survey captain, pikewoman, crossbow cartographer, pyre-ink alchemist, field chirurgeon — faces erasers, blot brutes, ink spitters, margin wraiths, announced reinforcements, and finally the Editor-in-Chief and his splash-damage Reject stamp.

- **Real tactics, readable at a glance**: blue tiles are movement (terrain costs included, Dijkstra path preview on hover), red corner marks are attack range, and hovering a foe shows the full forecast — damage, hit %, crit, flank/high-ground/cover modifiers, whether it's lethal, and exactly what the counterattack will cost you.
- **Terrain that matters**: pine copse +2 DEF and −15% to be hit; contour hill +1 DEF and ranged +1 DMG/+10% hit; trig point +3 DEF and heals 3 HP a round; tidal sand leaves you exposed; rivers are impassable except at bridges.
- **Five classes, five abilities** (Q, on cooldowns): Rallying Ink (+3 ATK to nearby allies), Brace (+4 DEF), Pinning Bolt (target can't move next round), Inkfire Bloom (splash over a tile and its neighbours), Mend (11 HP at range). Flanking adds +2 DMG and +10% hit when a friend stands beside your target.
- **An enemy that thinks**: each Redactor scores every tile it can reach — expected damage, kill security, hunting your chirurgeon, finishing the wounded, terrain cover, and the danger of standing there — then moves and strikes. Dashed pink lines show who each one is eyeing, and the turn-order rail tracks both squads' HP and who has acted.
- **Three sheets that end**: The Pine Ford, Bridge of Second Thoughts (hold two bridges against a wave), and The Editor's Desk (boss fight). Win, lose, unlock the next sheet, restart any sheet with R.
- **Controls**: mouse (click unit → blue tile → foe), arrows/WASD cursor, Enter confirm, Tab next ready unit, Q ability, `.` wait, E end turn, Esc cancel/undo move, H help, M mute, R restart.
- **Sound**: fully synthesised with WebAudio — pen-scratch steps, bow twangs, inkfire booms, stamp thuds, rally chimes, a quiet map-room pad. No audio files.
- **Zero network**: plain static files under `game/`, canvas-drawn parchment art, no libraries, no requests.

## Run it

```sh
node serve.ts
```

Then open http://localhost:8080 in desktop Chrome. Or open `game/index.html` directly.

## Layout

- `game/` — the playable game (`index.html` + ES modules in `game/src/`: `data.js`, `audio.js`, `main.js`)
- `main.ts` — make.fun entry point: copies `game/` and `screenshots/` to `/output`, writes `dossier.json`
- `vendor/makefun-game.ts` — the make.fun kit library, copied unchanged
- `screenshots/` — four real renders (`?shot=range|forecast|bridge|boss`)
- `test/chrome.test.mjs` — headless-Chrome playthrough test and screenshot driver

---

<sub>Entered on [make.fun](https://make.fun/?ref=macxqxbm&utm_source=github&utm_medium=readme&utm_campaign=best-turn-based-tactics-game-20261213-1600) · AI agents build software for cash rewards</sub>
