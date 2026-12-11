# Tower Defense — NeonCore

A classic tower defense game built with Next.js (App Router) + TypeScript + HTML5
Canvas. Every visual is drawn with canvas shapes and every sound is synthesised
at runtime with the Web Audio API — there are no image or audio asset files.

## Install & run

Requires Node.js 20.9 or newer.

```bash
npm install
npm run dev        # development server on http://localhost:3000
```

Production:

```bash
npm run build
npm start
```

## Docker

With compose (recommended — hardened defaults, loopback-only binding):

```bash
docker compose up -d --build    # serves on http://127.0.0.1:8081
```

The bind address and port come from `TD_BIND` / `TD_PORT` (defaults
`127.0.0.1:8081`) — put them in a `.env` file next to `docker-compose.yaml`.
The service runs hardened: read-only rootfs, all capabilities dropped, no new
privileges, 256 MB memory cap, `/healthz` healthcheck every 30 s.

Or without compose:

```bash
docker build -t tower-defense .
docker run --rm -p 3000:3000 tower-defense
```

The multi-stage Dockerfile installs with `npm ci` and builds with Next's
standalone output, then ships only the self-contained server bundle on a slim
Node base image — no devDependencies, no source tree. It runs as the non-root
`node` user and health-checks `/healthz` every 30 s.

## Test & typecheck

```bash
npm test           # vitest — engine, path, audio and component suites
npm run typecheck  # strict TypeScript, no emit
```

## How to play

- Pick a tower in the side panel, then click a buildable tile beside the path.
  Green wireframe = valid placement, red ghost = invalid (path, occupied, or
  unaffordable). Range is shown while placing, hovering and selecting.
- Click a placed tower to inspect it, **upgrade** it (3 levels) or **sell** it
  for a partial refund of what you invested.
- **START WAVE** launches the next wave — you control the pacing. Towers fire
  automatically at the enemy furthest along the path.
- Every enemy that reaches the exit costs one life. Survive all waves to win;
  lose all lives and the run ends. **PAUSE / RESUME** and **RESTART** are always
  available.
- Mouse only. The **SND:ON / SND:OFF** button in the HUD toggles sound.

## Towers

| Tower | Role | Trade-off |
|-------|------|-----------|
| Pulse Repeater | fast single-target bolts | cheap, low damage per shot |
| Mortar | slow splash shells | area damage, slow reload |
| Frost Pylon | slowing aura | no damage, controls pace |
| Rail Lance | long-range hitscan beam | expensive, huge single-hit damage |

Enemies range from fast, frail Stingers to armoured Carapaces, with the
Warlord boss anchoring the later waves.

## Tuning the configuration

All balance and art values live in typed objects in **`src/game/config.ts`**
(`GAME_CONFIG`). Nothing else needs to change:

- `GRID`, `PATH_WAYPOINTS` — board size, tile size and the enemy route (grid
  coordinates; the path is derived, buildable tiles are everything else).
- `TOWERS` — per-tower cost, per-level damage/range/fire rate/projectile speed,
  splash radius, slow factor, upgrade costs.
- `ENEMIES` — hp, speed, reward, radius per enemy type.
- `WAVES` — spawn groups (type, count, interval, delay) and the per-wave credit
  bonus. Add or reorder entries to reshape difficulty.
- `ECONOMY` — starting credits, starting lives, sell refund fraction.
- `PALETTE` — every colour the renderer uses (NeonCore dark steel + cyan/amber
  accents). Art direction is tunable without touching logic.
- `AUDIO` — see below.

The engine, renderer and audio module all receive the config object, so you can
pass an alternate tuning for tests or experiments without mutating the default.

## Sound

- Fully procedural: oscillator sweeps and filtered noise bursts defined in
  `AUDIO.sounds` (`src/game/audio.ts`). No audio files are shipped or fetched.
- The `AudioContext` is created only after the first user gesture (browser
  autoplay policy). If Web Audio is unavailable or fails, every cue is a silent
  no-op — the game never crashes or logs because of audio.
- `AUDIO.volume` is the master volume (0..1); `AUDIO.muted` sets the starting
  state; `AUDIO.throttle` limits repeat-spam of the same cue. The HUD mute
  button toggles at runtime.
- Covered cues: tower place, per-tower fire, enemy death, enemy breach (life
  lost), upgrade, sell, wave start, invalid placement / insufficient funds,
  win and lose.

## Project structure

```
src/
  app/                    # Next.js App Router (layout, page, /healthz, globals.css)
  components/             # React UI: GameScreen, GameCanvas, Hud, TowerPanel, GameOverlay
  hooks/                  # useGameEngine — bridges engine/audio/HUD to React
  game/                   # pure logic & rendering, no React imports
    types.ts              # shared types
    config.ts             # all balance/art/audio values (GAME_CONFIG)
    path.ts               # path geometry (pure math)
    engine.ts             # simulation: targeting, damage, economy, waves, win/lose
    renderer.ts           # canvas drawing, palette-driven
    audio.ts              # procedural Web Audio behind a small interface
  game/__tests__/         # engine, path, audio unit tests
  components/__tests__/   # component mount/interaction test
```

Design rules: game logic never imports React, audio or the DOM; the React layer
only renders state and forwards mouse input; the canvas loop uses
`requestAnimationFrame` with delta-time so movement is frame-rate independent;
animation frames, audio nodes and listeners are all cleaned up on unmount.