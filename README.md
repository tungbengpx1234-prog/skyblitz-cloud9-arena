# SKYBLITZ: Cloud9 Reflex Arena

**Cloud9 × JetBrains: Sky's The Limit Hackathon 2026 — Category 3 (Event Mini Game)**

A fast-paced, mouse-only **45-second esports reflex & flick-shot arcade mini-game** engineered specifically for **Cloud9 event booths**, featuring a **100% offline Second-Monitor Live Leaderboard** (`BroadcastChannel` + `localStorage`) that works with zero Wi-Fi.

- **Live Demo (Monitor 1 — Game Kiosk):** https://tungbengpx1234-prog.github.io/skyblitz-cloud9-arena/
- **Live Demo (Monitor 2 — Booth Leaderboard):** https://tungbengpx1234-prog.github.io/skyblitz-cloud9-arena/leaderboard.html
- **AI Workflow Case Study (Bonus Prize):** [AI_SHOWCASE.md](./AI_SHOWCASE.md)

---

## Why It's Booth-Ready

- **Fast & High Replayability (< 1 minute per fan):** Keeps the booth line moving with two instant-play modes:
  - **BOOTH BLITZ (45s Ranked):** 3 escalating 15-second phases (*Warm-Up Snap* → *Double-Peek Rush* → *Sky's The Limit Overdrive*) with Sky Orbs, shrinking Clutch Cores, moving Tracking Drones, and red Decoy Traps (trains real esports trigger discipline!).
  - **REACTION DUEL (10 Rounds):** Pure millisecond reaction-time drill — hold fire during amber lock, snap on emerald flash.
- **Zero Tutorial, Mouse-Only Controls:** Anyone can step up, type a callsign (or keep `C9_FAN`), click **PLAY NOW**, and immediately compete.
- **Real Esports Telemetry:** Tracks Mean Reaction Time (ms), Fastest Snap (ms), Flick Accuracy (%), Trigger Discipline (%), Peak Combo Multiplier (up to `5x`), Pro-Tier Rank Badge (`IRON` → `RADIANT SKY`), and Gamer Archetype (*Lightning Flicker*, *Surgical Sniper*, *Combo Demon*, *Trigger-Discipline Pro*).
- **Dual-Monitor Offline Live Leaderboard (Zero Wi-Fi):** Open `leaderboard.html` on a second booth screen. Live "NOW PLAYING" scores, combos, daily high scores, and new-record celebrations sync in real time over `BroadcastChannel` + `localStorage`.
- **Booth Staff Controls (`Shift+K` or ⚙ button):** Configure unattended Auto-Reset countdown (`Off` / `15s` / `30s`), inspect total runs completed, export the daily leaderboard to **CSV**, or reset the board between event days.
- **100% Original Assets & Procedural Audio:** All visuals (60 FPS Canvas2D) and sound effects (Web Audio API synth) are procedurally generated in TypeScript—zero external asset licenses or third-party game IP.

---

## JetBrains Tooling & Project Setup

This project is structured for **JetBrains WebStorm / IntelliJ IDEA** (with committed `.idea/runConfigurations/` and `.junie/guidelines.md`):

- `Dev Server (Vite)` — runs `npm run dev`
- `Vitest Unit Tests` — runs `npm test`
- `Booth Soak E2E Test` — runs `npm run test:e2e`
- `Production Build` — runs `npm run build`

---

## Quick Start (Local / Offline Booth Setup)

```bash
npm install
npm run dev
```

Then open:
- **Monitor 1 (Player Kiosk):** `http://localhost:5173/index.html`
- **Monitor 2 (Audience Leaderboard):** `http://localhost:5173/leaderboard.html`

### Run Tests & Build

```bash
npm run build      # Strict TypeScript typecheck + Vite multi-page production build
npm test           # Vitest unit tests (scoring, phases, ranks, offline leaderboard & CSV)
npm run test:e2e   # Playwright dual-window booth soak & Monitor 2 sync test
```

---

## SKYBLITZ CALLOUT Playtest and Results Export

In the packaged Windows build, double-click `MO-CALLOUT.bat`. It opens both the Shooter and Caller screens with `?playtest=1` by default. When running locally, open `http://localhost:5173/callout-caller.html?playtest=1`.

After a match ends, scroll down in the Caller window to **Call-to-shot time Log & JSON Export** and click **Export Last Match JSON**. The browser saves `skyblitz-callout-<matchId>.json` to your Downloads folder. To export every match in the current session, click **Export Session JSON**.

## License

Released under the [MIT License](./LICENSE).
