# JetBrains Junie / Air Project Guidelines — SKYBLITZ: Cloud9 Reflex Arena

## Architecture Rules
- Keep `src/game/scoring.ts` and `src/game/leaderboard.ts` pure and DOM-light so Vitest unit tests run in < 1 second.
- All game assets, effects, and sound cues must be 100% original procedural code (Canvas2D + Web Audio API) with zero copyrighted or third-party game IP.
- Preserve 100% offline booth reliability: never require external network requests for gameplay, scoring, or Monitor 2 leaderboard sync (`BroadcastChannel` + `localStorage`).

## Verification Commands
1. `npm run build` — strict TypeScript check (`tsc --noEmit`) + Vite multi-page bundle (`index.html` + `leaderboard.html`).
2. `npm test` — Vitest unit test suite covering combo multipliers, phase transitions, bullseye/speed math, rank classification, and offline CSV export.
3. `npm run test:e2e` — Playwright dual-window booth soak test verifying consecutive runs, Monitor 2 live sync, clean kiosk resets, and zero console errors.
