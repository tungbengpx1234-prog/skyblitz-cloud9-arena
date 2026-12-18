# Best AI-Powered Workflow Story — Building SKYBLITZ with JetBrains Project Conventions

## Challenge
Event booth mini-games fail in predictable ways: Wi-Fi drops out at convention halls, tutorials slow down booth queues, and unattended kiosks freeze or leak memory after dozens of consecutive players. Our goal for **Cloud9 × JetBrains: Sky's The Limit Hackathon 2026** was to ship a 60 FPS, zero-dependency, offline-first dual-monitor arcade experience with provable booth stability.

## How JetBrains Tooling & AI Coding Workflow Accelerated Delivery
1. **Strict TypeScript Architecture & Run Configurations (`.idea/runConfigurations/` & `.junie/guidelines.md`)**
   - We separated deterministic esports telemetry math (`src/game/scoring.ts`), offline dual-monitor state sync (`src/game/leaderboard.ts`), procedural Web Audio synthesis (`src/game/audio.ts`), and the 60 FPS Canvas2D loop (`src/game/engine.ts`).
   - Defining explicit project rules in `.junie/guidelines.md` and one-click JetBrains run configurations (`Dev Server`, `Vitest Unit Tests`, `Booth Soak E2E Test`, `Production Build`) kept every edit strictly typed (`strict: true`, `noUnusedLocals: true`) and immediately verifiable.
2. **Automated Dual-Monitor Verification**
   - Rather than manually clicking through two browser windows after every UI tweak, we built an automated Playwright dual-page soak test (`tests/booth-soak.e2e.mjs`) that opens Monitor 1 (`index.html`) and Monitor 2 (`leaderboard.html`) simultaneously, plays consecutive full runs, verifies real-time `BroadcastChannel` score sync, and checks for zero console errors.
3. **Zero-Cost, Zero-Asset Execution**
   - All visual effects (tactical grid, glowing targets, bullseye shockwaves, particle bursts) and arcade sound effects (pitch-escalating combo chimes, decoy buzzers, new-record fanfare) are generated procedurally in TypeScript—eliminating asset licensing risks and keeping the production bundle under 30 KB gzipped.

## Measured Outcome
- **Build time:** ~170 ms (`tsc --noEmit && vite build`)
- **Unit tests:** 7/7 passing in < 1 second (`npm test`)
- **E2E dual-monitor booth soak test:** 100% passing with 0 console errors (`npm run test:e2e`)
- **Hosting & runtime cost:** $0 (static bundle deployed on GitHub Pages, runs 100% offline locally at events)
