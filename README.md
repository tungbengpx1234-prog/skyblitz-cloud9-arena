# SKYBLITZ: CALLOUT

**Cloud9 × JetBrains: Sky's The Limit Hackathon 2026, Category 3 (Event Mini Game)**

Two fans, two screens, sixty seconds. One sees the target. The other has the trigger.

CALLOUT is a two-player booth game. The **Caller** sees which shape is real but cannot shoot. The **Shooter** sees four shapes (MOON, BOLT, FISH, KEY) but not which one is real, and presses 1–4. The only link between them is their voices.

- **AI workflow story (bonus):** [AI_SHOWCASE.md](./AI_SHOWCASE.md)
- **WebStorm session log:** [docs/WEBSTORM_LOG.md](./docs/WEBSTORM_LOG.md)

---

## Play in the browser

- Open the [Caller screen](https://tungbengpx1234-prog.github.io/skyblitz-cloud9-arena/callout-caller.html) on a computer and click **Open Shooter Window**. Drag the two windows apart, so the Shooter cannot see the Caller's screen, and press **Start 60s Match**.
- Both windows must be in the same browser on one computer.
- Playing alone? The one-player mode is on the [home page](https://tungbengpx1234-prog.github.io/skyblitz-cloud9-arena/).

---

## How to play

1. Open the Caller screen (`callout-caller.html`) and the Shooter screen (`callout-shooter.html`) in the same browser on one computer. Put them on two screens, or drag them apart, so the Shooter cannot see the Caller's screen.
2. On the Caller screen, press **Start 60s Match**.
3. New pairs get a short practice: one sentence per role and two unscored rounds. A pair that has played before can press **S** on the Shooter screen to skip practice.
4. The Caller says the name of the real shape out loud. The Shooter listens, then presses **1–4** for the shape in that position.
5. A match lasts 60 seconds and gets faster as it goes. It ends with a pair score and a rank. After 15 seconds the booth resets itself for the next pair.

### Rules that reward listening
- **HOLD.** Sometimes there is no real target. The Caller says "hold", and the Shooter wins the round by doing nothing. Firing costs up to 300 points.
- **Change of mind.** The real target switches half a second after it appears. The Caller has to correct the call out loud. Shooting the first shape costs up to 200 points.
- **A different finish.** Each match draws two of five twists for its last stretch: swapped shapes, two targets in order, more HOLD rounds, one hidden shape, or a Caller limited to one word.

The score never drops below zero, and a press made less than 350 milliseconds into a round is ignored. That forgives a slightly late press from the last round, but not one that comes later.

No microphone, no account and no internet are needed at the booth. The game never records anyone.

### Playing alone
The original one-player, 45-second reflex game is still on the home page (`index.html`), with the offline leaderboard on `leaderboard.html`.

---

## Run from source

```bash
npm install
npm run dev
```

Then open:
- **Caller:** `http://localhost:5173/callout-caller.html`
- **Shooter:** `http://localhost:5173/callout-shooter.html`
- **One-player mode:** `http://localhost:5173/index.html`

Add `?playtest=1` to the Caller URL to show the playtest panel.

### Build and test

```bash
npm run build      # TypeScript typecheck + Vite production build
npm test           # Vitest unit tests
npm run test:e2e   # Playwright booth soak test (one-player game only)
```

`npm run test:e2e` tests only the one-player game (`index.html`, `leaderboard.html`), not CALLOUT, and requires Google Chrome at `/usr/bin/google-chrome`.

## Export results

The export table is shown only when the Caller is opened with `?playtest=1`. After a match ends, scroll down in the Caller window to **Call-to-shot time Log & JSON Export** and click **Export Last Match JSON**. The browser saves `skyblitz-callout-<matchId>.json` to your Downloads folder. To export every match in the current session, click **Export Session JSON**.

## How it is built

CALLOUT is TypeScript and Vite with no runtime dependencies. The two windows talk through `BroadcastChannel`, with a `localStorage` fallback. The engine runs on the Caller side, and the Shooter window never receives the answer. If the Shooter window closes, the match pauses and no shot counts; when the window is back, the match goes on with the time it had left. If the Caller window closes, the match is over and is not scored. Each match is generated from a fresh seed, shown with the result, so the same round plan can be rebuilt when testing.

The repository began on 18 December with the one-player game. That first version was not built in a JetBrains IDE. Everything in CALLOUT is new.

## JetBrains tooling

The project includes committed `.idea/runConfigurations/` and `.junie/guidelines.md`:

- `Dev Server (Vite)`: runs `npm run dev`
- `Vitest Unit Tests`: runs `npm test`
- `Booth Soak E2E Test`: runs `npm run test:e2e`
- `Production Build`: runs `npm run build`

## License

Released under the [MIT License](./LICENSE). All shapes are original. No Riot Games names, art or audio.
