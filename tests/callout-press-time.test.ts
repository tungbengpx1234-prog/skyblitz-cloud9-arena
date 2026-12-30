import { describe, expect, it } from "vitest";
import sameClockBaseline from "./fixtures-same-clock.json";
import { CALLOUT_SCORING, CalloutEngine } from "../src/callout/engine";
import { buildMatchPlan } from "../src/callout/seed";
import { LANES, type LaneId } from "../src/callout/types";

function started(seed: number) {
  const e = new CalloutEngine({ seed });
  e.setPeerConnected(true, 0);
  e.startMatch(1000, "SIM");
  return e;
}

/** An 8211753069 repro: seed 8, earlier rounds shot correctly as soon as the 350 ms grace ends. */
function reach(roundNumber: number) {
  const e = started(8);
  for (let now = 1000; now < 20000; now++) {
    e.tick(now);
    const c = e.getCallerSnapshot(now);
    if (c.roundActive && c.roundNumber === roundNumber) return { e, start: now };
    if (
      c.roundActive &&
      c.roundNumber < roundNumber &&
      c.roundKind !== "hold" &&
      c.currentTargetLane &&
      !(c.roundKind === "change" && c.changePending)
    ) {
      const st = (e as unknown as { roundStartedAtMs: number }).roundStartedAtMs;
      if (now - st >= 350) e.handleShooterShot(c.currentTargetLane, now, now);
    }
  }
  throw new Error("round not reached");
}

const plan8 = buildMatchPlan(8).streams.opening;

describe("press time vs arrival time (An 8211753069)", () => {
  it("seed 8 round 4 is the change-of-mind round with decoy C and final target A", () => {
    expect(plan8[3].kind).toBe("change");
    expect(plan8[3].decoyFirst).toBe("C");
    expect(plan8[3].targets[0]).toBe("A");
    expect(plan8[4].kind).toBe("hold");
    const { start } = reach(4);
    expect(start).toBe(3092);
    expect(reach(5).start).toBe(3936);
  });

  it("case 1: final target A pressed at 499 ms and received at 501 ms is a wrong shot and loses the streak", () => {
    const { e, start } = reach(4);
    const before = e.getCallerSnapshot(start);
    expect(before.score).toBe(360);
    expect(before.streak).toBe(3);
    e.tick(start + 501);
    expect(e.handleShooterShot("A", start + 499, start + 501)).toEqual({ accepted: true, outcome: "wrong" });
    const after = e.getCallerSnapshot(start + 501);
    expect(after.score).toBe(210);
    expect(after.streak).toBe(0);
  });

  it("case 1: decoy C pressed at 499 ms and received at 501 ms costs 200 and loses the streak", () => {
    const { e, start } = reach(4);
    e.tick(start + 501);
    expect(e.handleShooterShot("C", start + 499, start + 501)).toEqual({ accepted: true, outcome: "wrong" });
    const after = e.getCallerSnapshot(start + 501);
    expect(after.score).toBe(160);
    expect(after.streak).toBe(0);
  });

  it("case 1: the other cell pressed at 499 ms and received at 501 ms is wrong for every non-decoy lane", () => {
    for (const lane of LANES.filter((l) => l !== "C") as LaneId[]) {
      const { e, start } = reach(4);
      const before = e.getCallerSnapshot(start);
      e.tick(start + 501);
      expect(e.handleShooterShot(lane, start + 499, start + 501)).toEqual({ accepted: true, outcome: "wrong" });
      const after = e.getCallerSnapshot(start + 501);
      expect(after.score).toBe(before.score - CALLOUT_SCORING.WRONG_PENALTY);
      expect(after.streak).toBe(0);
    }
  });

  it("change boundary stays exact on press time: 499 ms wrong, 500 ms on the new target scores", () => {
    {
      const { e, start } = reach(4);
      e.tick(start + 700);
      expect(e.handleShooterShot("A", start + 499, start + 700)).toEqual({ accepted: true, outcome: "wrong" });
      expect(e.getCallerSnapshot(start + 700).streak).toBe(0);
    }
    {
      const { e, start } = reach(4);
      const before = e.getCallerSnapshot(start);
      e.tick(start + 700);
      expect(e.handleShooterShot("A", start + 500, start + 700)).toEqual({ accepted: true, outcome: "hit" });
      const after = e.getCallerSnapshot(start + 700);
      expect(after.score).toBeGreaterThan(before.score);
      expect(after.streak).toBe(before.streak + 1);
    }
  });

  it("case 2: HOLD round press at 349 ms received at 351 ms is ignored and keeps score and streak", () => {
    const { e, start } = reach(5);
    const before = e.getCallerSnapshot(start);
    expect(before.roundKind).toBe("hold");
    expect(before.score).toBe(520);
    expect(before.streak).toBe(4);
    e.tick(start + 351);
    expect(e.handleShooterShot("A", start + 349, start + 351)).toEqual({ accepted: false });
    const after = e.getCallerSnapshot(start + 351);
    expect(after.roundActive).toBe(true);
    expect(after.score).toBe(520);
    expect(after.streak).toBe(4);
  });

  it("HOLD boundary stays exact on press time: 349 ms ignored, 350 ms is HOLD_FAIL", () => {
    {
      const { e, start } = reach(5);
      e.tick(start + 360);
      expect(e.handleShooterShot("B", start + 349, start + 360)).toEqual({ accepted: false });
      expect(e.getCallerSnapshot(start + 360).score).toBe(520);
    }
    {
      const { e, start } = reach(5);
      e.tick(start + 360);
      expect(e.handleShooterShot("B", start + 350, start + 360)).toEqual({ accepted: true, outcome: "wrong" });
      const after = e.getCallerSnapshot(start + 360);
      expect(after.score).toBe(220);
      expect(after.streak).toBe(0);
      expect(after.lastFeedback).toBe("HOLD_FAIL");
    }
  });

  it("drops a press made before the round started even if it arrives after the 350 ms grace", () => {
    const { e, start } = reach(5);
    e.tick(start + 400);
    expect(e.handleShooterShot("A", start - 1, start + 400)).toEqual({ accepted: false });
    const after = e.getCallerSnapshot(start + 400);
    expect(after.roundActive).toBe(true);
    expect(after.score).toBe(520);
    expect(after.streak).toBe(4);
  });

  it("drops a press with an invalid time instead of using the arrival time", () => {
    for (const bad of [Number.NaN, Number.POSITIVE_INFINITY]) {
      const { e, start } = reach(4);
      e.tick(start + 600);
      expect(e.handleShooterShot("A", bad, start + 600)).toEqual({ accepted: false });
      const after = e.getCallerSnapshot(start + 600);
      expect(after.roundActive).toBe(true);
      expect(after.score).toBe(360);
      expect(after.streak).toBe(3);
    }
  });

  it("keeps the timeout check on arrival time: a press after the round timed out is rejected", () => {
    const { e, start } = reach(5);
    let t = start + 400;
    for (; t < start + 10000; t++) {
      e.tick(t);
      if (!e.getCallerSnapshot(t).roundActive) break;
    }
    const ended = e.getCallerSnapshot(t);
    expect(ended.roundActive).toBe(false);
    expect(e.handleShooterShot("A", start + 400, t)).toEqual({ accepted: false });
    expect(e.getCallerSnapshot(t).score).toBe(ended.score);
  });
  it("scores exactly as c4728ce when the press time equals the received time (Claude 8212316213)", () => {
    // Baseline recorded from the c4728ce engine: seeds 1-40, every round kind, press == receive at
    // 0, 200, 349, 350, 351, 499, 500, 501, 650, 900 and 1200 ms, on a deterministic lane per round.
    const lanes: LaneId[] = ["A", "B", "C", "D"];
    const out: unknown[] = [];
    for (let seed = 1; seed <= 40; seed++) {
      const e = started(seed);
      const p = e as unknown as {
        roundActive: boolean; roundNumber: number; roundKind: string; roundStartedAtMs: number;
        score: number; streak: number; hits: number; wrongShots: number; lastFeedback: string; matchId: string;
      };
      let lastRound = -1;
      let shotPlan: { off: number; lane: LaneId; skip: boolean } | null = null;
      for (let t = 1000; t < 61000; t++) {
        e.tick(t);
        const c = e.getCallerSnapshot(t);
        if (c.status !== "playing") break;
        if (!p.roundActive) continue;
        if (p.roundNumber !== lastRound) {
          lastRound = p.roundNumber;
          const h = (seed * 7919 + p.roundNumber * 104729) % 1000;
          const offs = [0, 200, 349, 350, 351, 499, 500, 501, 650, 900, 1200];
          shotPlan = { off: offs[h % offs.length], lane: lanes[(h >> 2) % 4], skip: h % 7 === 0 };
        }
        if (shotPlan && !shotPlan.skip && t - p.roundStartedAtMs === shotPlan.off) {
          const before = { score: p.score, streak: p.streak };
          const r = e.handleShooterShot(shotPlan.lane, t, t, p.matchId, p.roundNumber);
          out.push([seed, p.roundNumber, p.roundKind, shotPlan.off, shotPlan.lane, before.score, before.streak, JSON.stringify(r), p.score, p.streak, p.roundActive, p.lastFeedback]);
          shotPlan.skip = true;
        }
      }
      e.getCallerSnapshot(61001);
      out.push([seed, "end", p.score, p.streak, p.hits, p.wrongShots]);
    }
    expect(out).toHaveLength((sameClockBaseline as unknown[]).length);
    expect(out).toEqual(sameClockBaseline);
  });

});
