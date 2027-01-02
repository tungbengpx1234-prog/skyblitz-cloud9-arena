import { describe, expect, it } from "vitest";
import { CalloutEngine, PAIR_SECOND_WINDOW_MS, PACE } from "../src/callout/engine";
import type { CallerPaintRef } from "../src/callout/types";
import type { LaneId } from "../src/callout/types";

// Times below are ms from match start. The engine clock starts at B.
const B = 1_000_000;
type E = any;

function snapshot(e: E) {
  return { anchor: e.activeAnswerShownAtMs - B, deadline: e.roundTimeoutAtMs - B };
}

/**
 * Seed 373, 50 ms ticks (the game's tick interval). Earlier rounds are shot correctly.
 * Stops on the Stage 3 pair round that is open at 49.300 s, before target #1 is hit.
 * Old deadline of that round: 50.040 s (Claude 8301490176, An's case).
 */
function reachAnPair(): { e: E; ref: CallerPaintRef; first: LaneId; second: LaneId } {
  const e = new CalloutEngine({ seed: 373 }) as E;
  e.setPeerConnected(true, B);
  e.startMatch(B, "T", { practice: false });
  for (let t = B; t <= B + 49300; t += 50) {
    e.tick(t);
    if (!e.roundActive) continue;
    const c = e.getCallerSnapshot(t);
    if (e.roundKind === "pair" && e.roundStage === 3) {
      if (e.completedSteps === 0 && t >= B + 49300) {
        return {
          e,
          ref: { matchId: e.matchId, roundNumber: e.roundNumber, stepIndex: 2 },
          first: e.targetSequence[0],
          second: e.targetSequence[1],
        };
      }
      continue;
    }
    if (
      e.roundKind !== "hold" &&
      c.currentTargetLane &&
      !(e.roundKind === "change" && c.changePending) &&
      t - e.roundStartedAtMs >= 380
    ) {
      e.handleShooterShot(c.currentTargetLane, t, t);
    }
  }
  throw new Error("pair round not reached");
}

function hitFirst(e: E, first: LaneId) {
  expect(e.handleShooterShot(first, B + 49300, B + 49300)).toEqual({ accepted: true, outcome: "hit" });
  expect(e.completedSteps).toBe(1);
}

function advanceTo(e: E, ms: number) {
  for (let t = B + 49450; t < B + ms; t += 50) e.tick(t);
}

function lastTurn(e: E) {
  return e.turns[e.turns.length - 1];
}

describe("pair step 2 window (Claude 8301490176)", () => {
  it("PAIR_SECOND_WINDOW_MS equals PACE.timeoutEndMs (1800 ms)", () => {
    expect(PAIR_SECOND_WINDOW_MS).toBe(1800);
    expect(PAIR_SECOND_WINDOW_MS).toBe(PACE.timeoutEndMs);
  });

  it("An's case: old deadline 50.040, hit 49.300, shown 49.420 -> received at 51.219 is a hit", () => {
    const { e, ref, first, second } = reachAnPair();
    expect(snapshot(e).deadline).toBe(50040);
    hitFirst(e, first);
    expect(snapshot(e)).toEqual({ anchor: 49300, deadline: 51100 });
    e.markCallerAnswerPainted(B + 49420, ref);
    expect(snapshot(e)).toEqual({ anchor: 49420, deadline: 51220 });
    advanceTo(e, 51219);
    expect(e.handleShooterShot(second, B + 51219, B + 51219)).toEqual({ accepted: true, outcome: "hit" });
    const t = lastTurn(e);
    expect([t.stepIndex, t.outcome, t.kind]).toEqual([2, "hit", "pair"]);
  });

  it("An's case: received from 51.220 is a timeout, recorded with kind pair at step 2", () => {
    const { e, ref, first, second } = reachAnPair();
    hitFirst(e, first);
    e.markCallerAnswerPainted(B + 49420, ref);
    expect(snapshot(e).deadline).toBe(51220);
    advanceTo(e, 51220);
    expect(e.handleShooterShot(second, B + 51220, B + 51220)).toEqual({ accepted: false });
    const t = lastTurn(e);
    expect(t.outcome).toBe("timeout");
    expect(t.kind).toBe("pair");
    expect(t.stepIndex).toBe(2);
    expect(e.timeouts).toBeGreaterThan(0);
  });

  it("a repeated confirmation, or one from another match, round or step, leaves anchor and deadline unchanged", () => {
    const { e, ref, first } = reachAnPair();
    hitFirst(e, first);
    e.markCallerAnswerPainted(B + 49420, ref);
    const settled = snapshot(e);
    expect(settled).toEqual({ anchor: 49420, deadline: 51220 });
    e.markCallerAnswerPainted(B + 49800, ref); // repeat
    expect(snapshot(e)).toEqual(settled);
    e.markCallerAnswerPainted(B + 49800); // missing reference
    expect(snapshot(e)).toEqual(settled);

    const others: Array<[string, CallerPaintRef]> = [
      ["other match", { ...ref, matchId: ref.matchId + "-other" }],
      ["other round", { ...ref, roundNumber: ref.roundNumber + 1 }],
      ["step 1", { ...ref, stepIndex: 1 }],
    ];
    for (const [label, bad] of others) {
      const fresh = reachAnPair();
      hitFirst(fresh.e, fresh.first);
      fresh.e.markCallerAnswerPainted(B + 49420, fresh.ref);
      const before = snapshot(fresh.e);
      fresh.e.markCallerAnswerPainted(B + 49900, bad);
      expect(snapshot(fresh.e), label).toEqual(before);
      // The valid confirmation was already used; a later valid one is a repeat and is ignored too.
      fresh.e.markCallerAnswerPainted(B + 49950, fresh.ref);
      expect(snapshot(fresh.e), label).toEqual(before);
    }

    // A wrong reference arriving BEFORE the valid one does not consume the single confirmation.
    const late = reachAnPair();
    hitFirst(late.e, late.first);
    late.e.markCallerAnswerPainted(B + 49400, { ...late.ref, roundNumber: late.ref.roundNumber - 1 });
    expect(snapshot(late.e)).toEqual({ anchor: 49300, deadline: 51100 });
    late.e.markCallerAnswerPainted(B + 49420, late.ref);
    expect(snapshot(late.e)).toEqual({ anchor: 49420, deadline: 51220 });
  });

  it("a press before the deadline that arrives after the deadline is a timeout", () => {
    const { e, ref, first, second } = reachAnPair();
    hitFirst(e, first);
    e.markCallerAnswerPainted(B + 49420, ref);
    advanceTo(e, 51230);
    expect(e.handleShooterShot(second, B + 51200, B + 51230)).toEqual({ accepted: false });
    const t = lastTurn(e);
    expect([t.outcome, t.kind, t.stepIndex]).toEqual(["timeout", "pair", 2]);
  });

  it("a paint confirmation before target #1 is hit does not change the deadline", () => {
    const { e, ref } = reachAnPair();
    const before = snapshot(e);
    expect(before.deadline).toBe(50040);
    e.markCallerAnswerPainted(B + 48500, { ...ref, stepIndex: 1 });
    expect(snapshot(e).deadline).toBe(before.deadline);
    e.markCallerAnswerPainted(B + 48600, ref);
    expect(snapshot(e).deadline).toBe(before.deadline);
    e.markCallerAnswerPainted(B + 48700);
    expect(snapshot(e).deadline).toBe(before.deadline);
    expect(e.completedSteps).toBe(0);
  });

  it("when the match ends during step 2, it ends exactly at 60 s and no unfinished record is added", () => {
    const e = new CalloutEngine({ seed: 16 }) as E;
    e.setPeerConnected(true, B);
    e.startMatch(B, "T", { practice: false });
    let hit: { round: number; at: number } | null = null;
    for (let t = B; t <= B + 60000; t += 50) {
      e.tick(t);
      if (e.status !== "playing") break;
      if (!e.roundActive) continue;
      const c = e.getCallerSnapshot(t);
      if (
        !hit &&
        e.roundKind === "pair" &&
        e.roundStage === 3 &&
        e.roundStartedAtMs - B >= 57500 &&
        e.completedSteps === 0 &&
        t - e.roundStartedAtMs >= 400
      ) {
        expect(e.handleShooterShot(c.currentTargetLane!, t, t)).toEqual({ accepted: true, outcome: "hit" });
        e.markCallerAnswerPainted(t + 20, { matchId: e.matchId, roundNumber: e.roundNumber, stepIndex: 2 });
        hit = { round: e.roundNumber, at: t - B };
        expect(e.roundTimeoutAtMs - B).toBeGreaterThan(60000);
        continue;
      }
      if (hit) continue; // stay in step 2 until the match ends
      if (e.roundKind === "pair") continue;
      if (
        e.roundKind !== "hold" &&
        c.currentTargetLane &&
        !(e.roundKind === "change" && c.changePending) &&
        t - e.roundStartedAtMs >= 380
      ) {
        e.handleShooterShot(c.currentTargetLane, t, t);
      }
    }
    expect(hit).not.toBeNull();
    expect(e.status).toBe("finished");
    expect(e.finishedAtMs - B).toBe(60000);
    expect(e.summary.finishedAt).toBe(new Date(B + 60000).toISOString());
    const last = lastTurn(e);
    expect([last.roundNumber, last.stepIndex, last.outcome]).toEqual([hit!.round, 1, "hit"]);
    expect(e.turns.some((t: any) => t.roundNumber === hit!.round && t.stepIndex === 2)).toBe(false);
  });

  it("[leak] Shooter data before the first shot is identical across round kinds, and carries no kind", () => {
    const samples = new Map<string, string[]>();
    for (let seed = 1; seed <= 40; seed++) {
      const e = new CalloutEngine({ seed }) as E;
      e.setPeerConnected(true, B);
      e.startMatch(B, "T", { practice: false });
      const seen = new Set<number>();
      for (let t = B; t < B + 60000; t += 50) {
        e.tick(t);
        if (e.status !== "playing") break;
        if (!e.roundActive || seen.has(e.roundNumber)) continue;
        seen.add(e.roundNumber);
        const s = e.getShooterSnapshot(t) as unknown as Record<string, unknown>;
        const keys = Object.keys(s).sort().join(",");
        const kind = e.roundKind as string;
        samples.set(kind, [...(samples.get(kind) ?? []), keys]);
        expect(keys).not.toMatch(/kind|answer|expected|decoy|sequence/i);
        expect(JSON.stringify(s)).not.toContain('"kind"');
        // Play the round so the match is not ended by the no-shot reminder.
        const c = e.getCallerSnapshot(t + 400);
        if (kind === "pair") {
          if (c.currentTargetLane) e.handleShooterShot(c.currentTargetLane, t + 400, t + 400);
          const c2 = e.getCallerSnapshot(t + 450);
          if (e.completedSteps === 1 && c2.currentTargetLane) e.handleShooterShot(c2.currentTargetLane, t + 450, t + 450);
        } else if (kind !== "hold" && c.currentTargetLane && !(kind === "change" && c.changePending)) {
          e.handleShooterShot(c.currentTargetLane, t + 400, t + 400);
        }
      }
    }
    const kinds = [...samples.keys()].sort();
    expect(kinds).toEqual(["change", "hold", "normal", "pair"]);
    const reference = samples.get("normal")![0];
    for (const k of kinds) for (const keys of samples.get(k)!) expect(keys, k).toBe(reference);
  });
});
