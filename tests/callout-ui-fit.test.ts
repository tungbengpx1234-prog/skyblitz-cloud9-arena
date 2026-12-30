/// <reference types="vite/client" />
import callerHtml from "../callout-caller.html?raw";
import shooterHtml from "../callout-shooter.html?raw";
import { describe, expect, it } from "vitest";
import { CalloutEngine } from "../src/callout/engine";
import { callerCommand, shooterBadge, type CallerCommandInput } from "../src/callout/ui-helpers";
import { LANE_SHAPES, type LaneId } from "../src/callout/types";

function started(seed: number) {
  const e = new CalloutEngine({ seed });
  e.setPeerConnected(true, 0);
  e.startMatch(1000, "SIM");
  return e;
}

type Caller = ReturnType<CalloutEngine["getCallerSnapshot"]>;

function input(c: Caller): CallerCommandInput {
  return {
    status: c.status,
    roundActive: c.roundActive,
    roundKind: c.roundKind,
    holdActive: c.holdActive,
    shiftedCount: c.shiftedCount,
    previousLane: c.previousLane,
    currentTargetLane: c.currentTargetLane,
    secondTargetLane: c.secondTargetLane,
    secondTargetVisible: c.secondTargetVisible,
    oneWordOnly: c.oneWordOnly,
    lanes: c.lanes,
    practiceStep: c.practice?.step ?? null,
    lastFeedback: c.lastFeedback,
  };
}

function advanceTo(e: CalloutEngine, pred: (c: Caller) => boolean, from = 1000) {
  for (let now = from; now < 61000; now += 10) {
    e.tick(now);
    const c = e.getCallerSnapshot(now);
    if (c.status !== "playing") return { now, c };
    if (pred(c)) return { now, c };
    if (c.roundActive && c.currentTargetLane && !(c.roundKind === "change" && c.changePending) && now % 300 === 0) {
      e.handleShooterShot(c.currentTargetLane, now, now);
    }
  }
  throw new Error("not found");
}

const shapeOf = (lane: LaneId | null) => (lane ? LANE_SHAPES[lane] : "?");

describe("caller command line", () => {
  it("is in the Caller page directly above the four shapes, and absent from the Shooter page", () => {
    const cmd = callerHtml.indexOf('id="caller-command"');
    const lanes = callerHtml.indexOf(`<section class="lanes-grid" id="caller-lanes">`);
    expect(cmd).toBeGreaterThan(-1);
    expect(cmd).toBeLessThan(lanes);
    expect(callerHtml.slice(callerHtml.indexOf("</div>", cmd), lanes)).not.toContain("<section");
    expect(shooterHtml).not.toContain("caller-command");
  });

  it("says SAY: <SHAPE> on a normal round", () => {
    const e = started(3);
    const { c } = advanceTo(e, (c) => c.roundActive && c.roundKind === "normal");
    expect(callerCommand(input(c))).toEqual({ text: `SAY: ${shapeOf(c.currentTargetLane)}`, kind: "say" });
  });

  it("says SAY: HOLD on a HOLD round, with the hold colour kind", () => {
    const e = started(3);
    const { c } = advanceTo(e, (c) => c.roundActive && c.roundKind === "hold");
    expect(callerCommand(input(c))).toEqual({ text: "SAY: HOLD", kind: "hold" });
  });

  it("says SAY: <decoy> before the switch and CHANGED → <SHAPE> after it", () => {
    const e = started(3);
    const { now, c } = advanceTo(e, (c) => c.roundActive && c.roundKind === "change" && c.changePending);
    expect(callerCommand(input(c))).toEqual({ text: `SAY: ${shapeOf(c.currentTargetLane)}`, kind: "say" });
    let after = c;
    let t = now;
    for (; t < now + 1000; t += 10) {
      e.tick(t);
      after = e.getCallerSnapshot(t);
      if (after.roundActive && after.roundKind === "change" && after.shiftedCount > 0) break;
    }
    expect(after.shiftedCount).toBeGreaterThan(0);
    expect(callerCommand(input(after))).toEqual({ text: `CHANGED → ${shapeOf(after.currentTargetLane)}`, kind: "changed" });
  });

  it("says SAY: <SHAPE> in a practice round", () => {
    const e = new CalloutEngine({ seed: 3 });
    e.setPeerConnected(true, 0);
    e.startMatch(1000, "P", { practice: true });
    e.continuePractice(1500);
    e.tick(1600);
    const c = e.getCallerSnapshot(1600);
    expect(c.status).toBe("practice");
    expect(callerCommand(input(c))).toEqual({ text: `SAY: ${shapeOf(c.currentTargetLane)}`, kind: "say" });
  });
});

describe("shooter badge", () => {
  it("shows HOLD KEPT between rounds but resets to LISTEN & SHOOT when the next round starts", () => {
    const e = started(3);
    const h = advanceTo(e, (c) => c.roundActive && c.roundKind === "hold");
    let keptAt: number | null = null;
    for (let t = h.now; t < h.now + 4000; t += 10) {
      e.tick(t);
      const s = e.getShooterSnapshot(t);
      if (!s.roundActive && s.lastFeedback === "HOLD_OK" && keptAt === null) {
        keptAt = t;
        expect(shooterBadge({ status: s.status, roundActive: s.roundActive, lastFeedback: s.lastFeedback }).text).toBe(
          "HOLD KEPT (+50)"
        );
      }
      if (keptAt !== null && s.roundActive && s.roundNumber > h.c.roundNumber) {
        expect(s.lastFeedback).toBe("HOLD_OK");
        expect(shooterBadge({ status: s.status, roundActive: s.roundActive, lastFeedback: s.lastFeedback })).toEqual({
          text: "LISTEN & SHOOT",
          tone: "",
        });
        return;
      }
    }
    throw new Error("no HOLD KEPT followed by a new round");
  });

  it("keeps STEP_1_OK inside an active pair round and the tier when finished", () => {
    expect(shooterBadge({ status: "playing", roundActive: true, lastFeedback: "STEP_1_OK" }).text).toBe(
      "TARGET #1 HIT! NEXT!"
    );
    expect(shooterBadge({ status: "playing", roundActive: true, lastFeedback: "HIT" }).text).toBe("LISTEN & SHOOT");
    expect(shooterBadge({ status: "finished", roundActive: false, lastFeedback: "HIT", tier: "ACE" }).text).toBe("TIER: ACE");
    expect(shooterBadge({ status: "waiting", roundActive: false, lastFeedback: "NONE" }).text).toBe("READY");
  });
});
