import { describe, expect, it } from "vitest";
import { CalloutEngine } from "../src/callout/engine";
import { FINAL_VARIANTS } from "../src/callout/seed";

describe("Shooter requiredSteps stays 1 until the first target is hit", () => {
  it("keeps requiredSteps at 1 on every open turn with no step hit, across many seeds", () => {
    const sets: (typeof FINAL_VARIANTS)[number][][] = [
      ["pair", "denseHold"],
      ["pair", "hidden"],
      ["pair", "oneWord"],
      ["pair", "swapped"],
    ];
    let openTurns = 0;
    let pairTurns = 0;
    let pairAfterFirstHit = 0;
    for (const variants of sets) {
      for (let seed = 1; seed <= 40; seed++) {
        const e = new CalloutEngine({ seed, forceVariants: variants });
        e.setPeerConnected(true, 0);
        e.startMatch(1000, "SIM");
        for (let now = 1000; now <= 61000; now += 20) {
          e.tick(now);
          const caller = e.getCallerSnapshot(now);
          if (caller.status === "reminder_pause") {
            e.wakeFromReminderPause(now, now);
            continue;
          }
          if (caller.status !== "playing") break;
          const shooter = e.getShooterSnapshot(now);
          if (caller.roundActive && shooter.completedSteps === 0) {
            openTurns++;
            if (caller.roundKind === "pair") pairTurns++;
            expect(shooter.requiredSteps).toBe(1);
          }
          if (caller.roundActive && caller.roundKind === "pair" && shooter.completedSteps === 1) {
            pairAfterFirstHit++;
            expect(shooter.requiredSteps).toBe(2);
          }
          if (
            caller.roundActive &&
            caller.currentTargetLane &&
            !(caller.roundKind === "change" && caller.changePending) &&
            now % 200 === 0
          ) {
            e.handleShooterShot(caller.currentTargetLane, now, now);
          }
        }
      }
    }
    expect(openTurns).toBeGreaterThan(1000);
    expect(pairTurns).toBeGreaterThan(50);
    expect(pairAfterFirstHit).toBeGreaterThan(20);
  }, 30_000);
});
