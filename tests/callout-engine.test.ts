import { describe, expect, it } from "vitest";
import { CalloutEngine } from "../src/callout/engine";
import { LANES, type LaneId } from "../src/callout/types";

function makeLcg(seed = 42): () => number {
  let state = seed >>> 0;
  return () => {
    state = (1664525 * state + 1013904223) >>> 0;
    return state / 4294967296;
  };
}

describe("CalloutEngine core mechanics, fairness & anti-leakage", () => {
  it("runs Stage 1 -> Stage 2 -> Stage 3 final stretch; change-of-mind switches once after 0.5 s", () => {
    const engine = new CalloutEngine({
      config: {
        matchDurationSec: 60,
        stage1EndSec: 20,
        stage2EndSec: 40,
        laneChangeCadenceMs: 900,
        targetSpacingMs: 700,
        interRoundGapMs: 200,
        roundTimeoutMs: 5000,
      },
      rng: makeLcg(1234),
      forceVariants: ["pair", "swapped"],
    });

    let now = 10_000;
    engine.setPeerConnected(true, now);
    expect(engine.startMatch(now, "Tung + Minh")).toBe(true);

    // Stage 1, round 1: single target, accurate shot records exact Caller -> Shooter latency
    const s1Caller = engine.getCallerSnapshot(now);
    expect(s1Caller.stage).toBe(1);
    expect(s1Caller.roundKind).toBe("normal");
    expect(s1Caller.currentTargetLane).not.toBeNull();
    engine.markCallerAnswerPainted(now + 10);

    const shotAt = now + 560; // 550ms human reaction
    const r1 = engine.handleShooterShot(s1Caller.currentTargetLane!, shotAt, shotAt + 2);
    expect(r1).toEqual({ accepted: true, outcome: "hit" });
    expect(engine.getCallerSnapshot(shotAt + 2).lastLatencyMs).toBe(550);

    // Advance to the early HOLD round: no real target on the Caller screen.
    now = shotAt + 2 + 350;
    engine.tick(now);
    for (let g = 0; g < 200 && !(engine.getCallerSnapshot(now).roundActive && engine.getCallerSnapshot(now).roundKind === "hold"); g++) {
      now += 50;
      engine.tick(now);
    }
    const hold = engine.getCallerSnapshot(now);
    expect(hold.roundKind).toBe("hold");
    expect(hold.currentTargetLane).toBeNull();
    expect(hold.holdActive).toBe(true);

    // Advance to the early change-of-mind round: decoy first, switch after 500 ms.
    for (let g = 0; g < 400; g++) {
      const c = engine.getCallerSnapshot(now);
      if (c.roundActive && c.roundKind === "change" && c.changePending) break;
      now += 50;
      engine.tick(now);
    }
    const chg = engine.getCallerSnapshot(now);
    expect(chg.roundKind).toBe("change");
    expect(chg.changePending).toBe(true);
    const decoy = chg.currentTargetLane!;
    now += 500;
    engine.tick(now);
    const switched = engine.getCallerSnapshot(now);
    expect(switched.changePending).toBe(false);
    expect(switched.shiftedCount).toBe(1);
    expect(switched.currentTargetLane).not.toBe(decoy);
    expect(switched.previousLane).toBe(decoy);
    expect(engine.getShooterSnapshot(now)).not.toHaveProperty("shiftPulseSeq");
    const switchAt = now;
    // No second shift later in the same round.
    engine.tick(now);
    expect(engine.getCallerSnapshot(now).shiftedCount).toBe(1);
    expect(switchAt).toBeGreaterThan(0);

    const r2 = engine.handleShooterShot(switched.currentTargetLane!, now + 420, now + 422);
    expect(r2).toEqual({ accepted: true, outcome: "hit" });
    expect(engine.getCallerSnapshot(now + 422).lastLatencyMs).toBe(420);

    // Stage 2 by time
    now = 31_000;
    engine.tick(now);
    expect(engine.getCallerSnapshot(now).stage).toBe(2);

    // Stage 3 (elapsed = 42s): final stretch with the forced "pair" variant; find a pair round.
    now = 52_000;
    let pairSeen = false;
    for (let guard = 0; guard < 30 && !pairSeen; guard++) {
      engine.tick(now);
      const c = engine.getCallerSnapshot(now);
      expect(c.stage).toBe(3);
      if (c.roundActive && c.roundKind === "pair") {
        pairSeen = true;
        expect(c.secondTargetVisible).toBe(false);
        const lane1 = c.currentTargetLane!;
        now += 320; // target #2 unlocks after min(targetSpacingMs, 300)
        engine.tick(now);
        const both = engine.getCallerSnapshot(now);
        expect(both.secondTargetVisible).toBe(true);
        const lane2 = both.secondTargetLane!;
        expect(lane2).not.toBe(lane1);
        expect(engine.handleShooterShot(lane1, now + 100, now + 102)).toEqual({ accepted: true, outcome: "hit" });
        expect(engine.getShooterSnapshot(now + 102).completedSteps).toBe(1);
        expect(engine.handleShooterShot(lane2, now + 300, now + 302)).toEqual({ accepted: true, outcome: "hit" });
        break;
      }
      if (c.roundActive && c.currentTargetLane) {
        if (c.roundKind === "change") {
          now += 500;
          engine.tick(now);
        }
        const t = engine.getCallerSnapshot(now).currentTargetLane!;
        engine.handleShooterShot(t, now + 10, now + 10);
      }
      now += 300;
      // let HOLD rounds expire
      engine.tick(now + 2500);
      now += 2500;
    }
    expect(pairSeen).toBe(true);

    // Finish match at 60s
    now = 70_000;
    engine.tick(now);
    const finalCaller = engine.getCallerSnapshot(now);
    expect(finalCaller.status).toBe("finished");
    expect(finalCaller.summary).not.toBeNull();
    expect(finalCaller.summary!.hits).toBeGreaterThanOrEqual(4);
    expect(finalCaller.summary!.seed).toMatch(/^[0-9A-F]{8}$/);
    expect(finalCaller.summary!.latencyAllHits.medianMs).not.toBeNull();
    expect(finalCaller.summary!.latencyAllHits.p90Ms).not.toBeNull();
  });

  it("pauses round immediately on disconnect and awards zero points while disconnected", () => {
    const engine = new CalloutEngine({ rng: makeLcg(7) });
    let now = 1000;
    engine.setPeerConnected(true, now);
    engine.startMatch(now, "Test Pair");

    const target = engine.getCallerSnapshot(now).currentTargetLane!;
    engine.handleDisconnect("Shooter closed", now + 500);

    const shooterDuringPause = engine.getShooterSnapshot(now + 500);
    expect(shooterDuringPause.status).toBe("disconnected");
    expect(shooterDuringPause.roundActive).toBe(false);
    expect(shooterDuringPause.disconnectReason).toContain("Shooter closed");

    // Any shot arriving while disconnected must be rejected and award 0 points
    const rejected = engine.handleShooterShot(target, now + 600, now + 605);
    expect(rejected.accepted).toBe(false);
    expect(engine.getShooterSnapshot(now + 605).score).toBe(0);

    // Reconnect resumes cleanly without draining match time during pause
    engine.handleReconnect(now + 5500);
    const resumed = engine.getShooterSnapshot(now + 5500);
    expect(resumed.status).toBe("playing");
    expect(resumed.timeLeftMs).toBe(59_500);
  });

  it("strictly prevents answer leakage in Shooter public snapshot", () => {
    const engine = new CalloutEngine({ rng: makeLcg(99) });
    const now = 5000;
    engine.setPeerConnected(true, now);
    engine.startMatch(now, "Leak Check");

    const caller = engine.getCallerSnapshot(now);
    const shooter = engine.getShooterSnapshot(now);
    expect(caller.currentTargetLane).not.toBeNull();

    // All 4 lanes in Shooter snapshot must be identical except for their fixed lane ID
    const uniqueShapes = new Set(shooter.lanes.map((l) => `${l.active}:${l.visualState}`));
    expect(uniqueShapes.size).toBe(1);
    expect(shooter.lanes.map((l) => l.lane)).toEqual(["A", "B", "C", "D"]);

    // No secret keys anywhere in serialized Shooter JSON
    const serialized = JSON.stringify(shooter);
    expect(serialized).not.toContain("targetSequence");
    expect(serialized).not.toContain("currentTargetLane");
    expect(serialized).not.toContain("secondTargetLane");
    expect(serialized).not.toContain("expectedLane");
    expect(serialized).not.toContain("orderBadge");
  });

  it("fairness check: 1,000 simulated rounds distribute targets evenly across A/B/C/D and random shooter scores very low", () => {
    const counts: Record<LaneId, number> = { A: 0, B: 0, C: 0, D: 0 };
    const rng = makeLcg(20261227);
    const guessRng = makeLcg(99991);

    let totalRandomScore = 0;
    let totalCoordinatedScore = 0;
    const matchesToRun = 20; // ~50 rounds per match = 1,000+ rounds

    for (let m = 0; m < matchesToRun; m++) {
      const randomEngine = new CalloutEngine({
        config: { matchDurationSec: 60, interRoundGapMs: 100, roundTimeoutMs: 3000 },
        rng,
      });
      const coordEngine = new CalloutEngine({
        config: { matchDurationSec: 60, interRoundGapMs: 100, roundTimeoutMs: 3000 },
        rng: makeLcg(5000 + m),
      });

      let t = 100_000 + m * 100_000;
      randomEngine.setPeerConnected(true, t);
      randomEngine.startMatch(t, "Random");
      coordEngine.setPeerConnected(true, t);
      coordEngine.startMatch(t, "Coordinated");

      for (let r = 0; r < 50; r++) {
        t += 500;
        randomEngine.tick(t);
        coordEngine.tick(t);

        const rCaller = randomEngine.getCallerSnapshot(t);
        if (rCaller.status === "playing" && rCaller.roundActive && rCaller.currentTargetLane) {
          counts[rCaller.currentTargetLane] += 1;
          const randomGuess = LANES[Math.floor(guessRng() * 4)];
          randomEngine.handleShooterShot(randomGuess, t + 100, t + 101);
        }

        const cCaller = coordEngine.getCallerSnapshot(t);
        if (cCaller.status === "playing" && cCaller.roundActive && cCaller.currentTargetLane) {
          coordEngine.handleShooterShot(cCaller.currentTargetLane, t + 200, t + 201);
        }
      }

      totalRandomScore += randomEngine.getShooterSnapshot(t).score;
      totalCoordinatedScore += coordEngine.getShooterSnapshot(t).score;
    }

    const totalObserved = counts.A + counts.B + counts.C + counts.D;
    // HOLD rounds have no real target and are not counted here (see tests/callout-discipline.test.ts).
    expect(totalObserved).toBeGreaterThanOrEqual(300);

    // Every lane should be within [20%, 30%] of total rounds (ideal 25%)
    for (const lane of LANES) {
      const share = counts[lane] / totalObserved;
      expect(share).toBeGreaterThan(0.2);
      expect(share).toBeLessThan(0.3);
    }

    // Random shooter must score dramatically lower than a coordinated pair
    const avgRandom = totalRandomScore / matchesToRun;
    const avgCoord = totalCoordinatedScore / matchesToRun;
    expect(avgRandom).toBeLessThan(200);
    expect(avgCoord).toBeGreaterThan(avgRandom * 3);
  });
});
