# Tower Defense

A complete, classic tower defense game built with **Next.js (App Router)**,
**React**, **TypeScript** and the **HTML5 Canvas API**. No game engine, no
image or audio assets — every visual is drawn with canvas shapes and colors,
and every sound effect is synthesized live with the Web Audio API.

## Quick start

```bash
npm install
npm run dev
```

Open http://localhost:3000. That's it — no extra configuration.

Production:

```bash
npm run build
npm start
```

## Tests

```bash
npm test            # run the suite once (Vitest + jsdom)
npm run test:watch  # watch mode
```

The suite covers the core game logic (placement rules, targeting, damage,
splash/slow effects, economy, wave progression, win/lose conditions,
frame-rate independence, fail-safe behavior), the engine's event stream
(shots, kills, leaks, wave/stage transitions) and the procedural sound
engine (voice scheduling, rate limiting, mute, no-Web-Audio fallback), plus
a component test verifying that the React app mounts without errors and
cleans up its animation loop.

## How to play

1. Click **Start game**, then **Start Wave 1**.
2. Pick a tower type in the side panel, then click a tile beside the path to
   build it. Right-click cancels a placement. Valid cells glow faintly green;
   invalid attempts flash red and explain why.
3. Towers fire automatically at the enemy furthest along the path within
   range. Hover or click a placed tower to see its range.
4. Click a placed tower to **upgrade** it (3 levels) or **sell** it for a 60%
   refund of everything invested.
5. Enemies that reach the exit cost you lives (bosses cost 5). Clear a
   stage's 12 waves to advance to the next — there are **three stages**,
   each with its own path; clear the last to win. Reach 0 lives and it's
   over. **Restart** is available at any time, and the game can be paused
   between waves. Towers do not carry over between stages — every map is
   a fresh start.

### Towers

| Tower  | Cost | Role                                  |
|--------|------:|---------------------------------------|
| Arrow  |    50 | Cheap, fast, weak single-target fire  |
| Cannon |   120 | Slow, heavy area damage               |
| Frost  |    90 | Low damage, slows enemies             |

### Stages

| Stage | Path shape                                  | Flavor                                   |
|-------|---------------------------------------------|------------------------------------------|
| 1. Crossroads | vertical zigzag, left entry → right exit | Balanced introduction                    |
| 2. Switchback  | horizontal boustrophedon, top-left → mid-right | Longer path, harder waves from wave 1 |
| 3. The Gauntlet | long S-curve, bottom-left → top-right exit | Longest path, harshest waves (3 bosses) |

Each stage has its own 12 waves; clearing one advances to the next with
fresh resources.

### Sound effects

All sound is synthesized in the browser with the **Web Audio API** — no audio
files, nothing to load. The engine announces events (shots, kills, leaks,
wave/stage transitions, build/upgrade/sell) and the React layer maps them to
sounds: distinct shots per tower type, a heavier explosion for boss kills, a
descending alarm for leaks, a low horn when a boss spawns, arpeggios for wave
clears and stage clears, and fanfares for victory/defeat. Frequent sounds
(shots, kills) are rate-limited so firefights don't stack voices.

Browsers require a user gesture before audio can play, so the audio context
unlocks on the first click or keypress. The 🔊 button in the HUD mutes and
unmutes; the preference persists across reloads.

### Enemies

Runners (baseline), Scouts (fast, fragile), Brutes (slow, tanky) and Bosses
(huge HP, cost 5 lives if they leak). Stage 1 sends bosses on waves 6 and
12; stages 2 and 3 escalate further.

## Project structure

```
src/
├── app/                    # Next.js App Router shell
│   ├── layout.tsx          # Root layout + metadata
│   ├── page.tsx            # Renders the client GameScreen
│   └── globals.css         # Minimal dark theme
├── components/             # React UI (client)
│   ├── GameScreen.tsx      # Composes HUD + canvas + panel + overlay
│   ├── GameCanvas.tsx      # Mounts the canvas, forwards mouse input
│   ├── Hud.tsx             # Lives / money / stage / wave + phase controls
│   ├── TowerPanel.tsx      # Tower selection, upgrade/sell
│   ├── GameOverlay.tsx     # Ready / paused / stage-clear / won / lost screens
│   └── __tests__/          # Component mount + cleanup test
├── game/                   # Pure TypeScript game core (no React, no DOM)
│   ├── config.ts           # ALL balance values (tune here)
│   ├── types.ts            # Shared type definitions
│   ├── engine.ts           # Simulation: waves, enemies, towers, economy
│   ├── path.ts             # Path geometry (waypoints → polyline)
│   ├── renderer.ts         # Canvas drawing (shapes/colors only)
│   ├── audio.ts            # Procedural sound effects (Web Audio, no assets)
│   └── __tests__/          # Engine unit + balance tests
└── hooks/
    └── useGameEngine.ts    # rAF loop, delta time, UI sync, cleanup
```

**Separation of concerns:** the engine never touches React or the DOM; the
renderer never mutates state; React only reads immutable UI snapshots and
sends commands. Commands never throw — invalid input returns
`{ ok: false, reason }`, which the UI turns into a visible message.

## Tuning the game

Everything tunable lives in [`src/game/config.ts`](src/game/config.ts) as
clearly labeled, typed objects:

- `grid` — board size and tile size
- `stages` — the stages in play order; each stage carries:
  - `pathWaypoints` — that stage's enemy path (grid coordinates)
  - `start` — starting lives and money for that stage
  - `waves` — its 12 wave definitions (groups, spawn gaps, HP multipliers)
- `towers` — costs, per-level damage/range/fire rate, splash/slow values,
  upgrade costs
- `enemies` — HP, speed, reward, leak cost
- `economy` — sell refund ratio and wave-clear bonuses

Change a number, save, refresh — no logic files need to be touched.

Sound design lives in [`src/game/audio.ts`](src/game/audio.ts): `MASTER_VOLUME`
(global level), `RATE_LIMIT_MS` (per-sound minimum interval) and `SOUND_GAIN`
(per-sound trim), plus the oscillator/noise definitions for each effect.

## Implementation notes

- The game loop uses `requestAnimationFrame` with **delta-time** movement, so
  game speed is frame-rate independent (verified by a test comparing 10fps
  and 100fps runs). Delta time is clamped to prevent catch-up spirals after
  the tab is backgrounded.
- The animation frame and timers are cancelled on unmount (verified by a
  test), and the loop wraps update/render in a fail-safe that pauses the game
  instead of crashing on unexpected errors.