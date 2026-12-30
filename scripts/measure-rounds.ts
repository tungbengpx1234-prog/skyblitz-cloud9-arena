/**
 * Rounds per 60 s: baseline ea04dfb (package 1da041e0) vs the discipline rework.
 * Baseline numbers come from running the same correct-pair driver on a checkout of ea04dfb
 * (recorded in docs/ROUNDS_PER_60S.md). This script measures the current source.
 * Run: npx vite-node scripts/measure-rounds.ts
 */
import { CalloutEngine } from "../src/callout/engine";

const BASELINE: Record<number, number> = { 300: 73.0, 600: 51.0, 900: 39.0, 1200: 32.0, 1500: 20.0 };

function run(reactionMs: number, seed: number): number {
  const e = new CalloutEngine({ seed });
  e.setPeerConnected(true, 0);
  const t0 = 1000;
  e.startMatch(t0, "SIM");
  let planned = "";
  let shotAt: number | null = null;
  let lastRound = 0;
  for (let now = t0; now <= t0 + 60000; now += 5) {
    e.tick(now);
    const c = e.getCallerSnapshot(now);
    if (c.status !== "playing") break;
    if (c.roundNumber !== lastRound) lastRound = c.roundNumber;
    if (c.roundActive && c.currentTargetLane && !(c.roundKind === "change" && c.changePending)) {
      const key = `${c.roundNumber}:${c.shiftedCount}:${c.lanes.filter((l) => l.isCleared).length}`;
      if (planned !== key) {
        planned = key;
        shotAt = now + reactionMs;
      }
      if (shotAt !== null && now >= shotAt) {
        e.handleShooterShot(c.currentTargetLane, now, now);
        shotAt = null;
      }
    }
  }
  e.tick(t0 + 60001);
  return e.getCallerSnapshot(t0 + 60001).summary?.roundsPlayed ?? lastRound;
}

console.log("reaction_ms | baseline_ea04dfb | rework | change");
for (const r of [300, 600, 900, 1200, 1500]) {
  let sum = 0;
  const n = 50;
  for (let seed = 1; seed <= n; seed++) sum += run(r, seed * 104729);
  const avg = sum / n;
  const base = BASELINE[r];
  console.log(`${r} | ${base.toFixed(1)} | ${avg.toFixed(2)} | +${(((avg - base) / base) * 100).toFixed(1)}%`);
}
