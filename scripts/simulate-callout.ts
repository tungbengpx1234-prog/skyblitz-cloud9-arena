/**
 * CALLOUT discipline rework: simulation of shooter strategies over seeded matches.
 * Run: npx vite-node scripts/simulate-callout.ts
 * Strategies:
 *  - correct: waits for the change-of-mind switch, holds on HOLD, shoots the real target(s).
 *  - obvious: shoots immediately at whatever the Caller first shows (falls for change-of-mind), fires on HOLD.
 *  - random: presses a uniformly random key 1-4 whenever a round is active, every ~reaction ms.
 *  - alwaysFire: random key, and never holds.
 */
import { CalloutEngine, tierForScore } from "../src/callout/engine";
import { LANES, type LaneId } from "../src/callout/types";

function lcg(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (1664525 * s + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

type Strategy = "correct" | "obvious" | "random";

interface MatchResult {
  score: number;
  rounds: number;
  tier: string;
  turns: number;
}

function playMatch(strategy: Strategy, seed: number, reactionMs: number, guessSeed: number): MatchResult {
  const e = new CalloutEngine({ seed });
  e.setPeerConnected(true, 0);
  const t0 = 1000;
  e.startMatch(t0, "SIM");
  const guess = lcg(guessSeed);
  let planned = "";
  let shotAt: number | null = null;
  let lastRound = 0;
  let firstCall: LaneId | null = null;
  let firstCallRound = -1;
  for (let now = t0; now <= t0 + 60000; now += 5) {
    e.tick(now);
    const c = e.getCallerSnapshot(now);
    if (c.status !== "playing") break;
    if (c.roundNumber !== lastRound) lastRound = c.roundNumber;
    if (!c.roundActive) continue;
    if (firstCallRound !== c.roundNumber && c.currentTargetLane) {
      firstCallRound = c.roundNumber;
      firstCall = c.currentTargetLane;
    }
    const cleared = c.lanes.filter((l) => l.isCleared).length;
    const key = `${c.roundNumber}:${c.shiftedCount}:${cleared}`;
    if (strategy === "correct") {
      if (c.roundKind === "hold") continue;
      if (c.roundKind === "change" && c.changePending) continue;
      if (!c.currentTargetLane) continue;
      if (planned !== key) {
        planned = key;
        shotAt = now + reactionMs;
      }
      if (shotAt !== null && now >= shotAt) {
        e.handleShooterShot(c.currentTargetLane, now, now);
        shotAt = null;
      }
    } else if (strategy === "obvious") {
      // Shoots what the Caller first called, as soon as it hears it; on HOLD it fires a random key.
      if (planned !== `${c.roundNumber}`) {
        planned = `${c.roundNumber}`;
        shotAt = now + reactionMs;
      }
      if (shotAt !== null && now >= shotAt) {
        const lane: LaneId =
          c.roundKind === "hold" ? LANES[Math.floor(guess() * 4)] : (firstCall ?? LANES[Math.floor(guess() * 4)]);
        e.handleShooterShot(lane, now, now);
        shotAt = null;
      }
    } else {
      if (planned !== key) {
        planned = key;
        shotAt = now + reactionMs;
      }
      if (shotAt !== null && now >= shotAt) {
        e.handleShooterShot(LANES[Math.floor(guess() * 4)], now, now);
        shotAt = null;
      }
    }
  }
  e.tick(t0 + 60001);
  const s = e.getCallerSnapshot(t0 + 60001).summary;
  return {
    score: s?.score ?? 0,
    rounds: s?.roundsPlayed ?? lastRound,
    tier: s?.tier ?? tierForScore(s?.score ?? 0),
    turns: s?.turns.length ?? 0,
  };
}

const reaction = Number(process.env.REACTION_MS ?? 700);
const matches = Number(process.env.MATCHES ?? 40);
console.log(`CALLOUT simulation: ${matches} matches x 60 s per strategy, reaction ${reaction} ms`);
const summary: Record<string, { score: number; rounds: number; turns: number; tiers: Record<string, number> }> = {};
for (const strategy of ["correct", "obvious", "random"] as Strategy[]) {
  const acc = { score: 0, rounds: 0, turns: 0, tiers: {} as Record<string, number> };
  for (let m = 1; m <= matches; m++) {
    const r = playMatch(strategy, 1000 + m * 7919, reaction, 77 + m);
    acc.score += r.score;
    acc.rounds += r.rounds;
    acc.turns += r.turns;
    acc.tiers[r.tier] = (acc.tiers[r.tier] ?? 0) + 1;
  }
  summary[strategy] = acc;
  console.log(
    `${strategy.padEnd(8)} avg score/match=${(acc.score / matches).toFixed(1)} avg rounds/match=${(acc.rounds / matches).toFixed(1)} judged turns=${acc.turns} tiers=${JSON.stringify(acc.tiers)}`
  );
}
const totalTurns = summary.random.turns;
console.log(`random judged turns across ${matches} matches: ${totalTurns} (target >= 1000 rounds: ${summary.correct.rounds >= 1000 ? "yes" : "no"})`);
console.log(
  `random / correct score ratio = ${(summary.random.score / Math.max(1, summary.correct.score)).toFixed(4)}; obvious / correct = ${(summary.obvious.score / Math.max(1, summary.correct.score)).toFixed(4)}`
);
