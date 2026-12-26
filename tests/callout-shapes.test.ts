import { describe, expect, it } from "vitest";
import { CalloutEngine } from "../src/callout/engine";
import { buildMatchExportPayload, buildSessionExportPayload } from "../src/callout/latency";
import { renderShapeSlots, shapeName } from "../src/callout/shapes";
import { LANES, LANE_SHAPES, type CalloutMatchSummary } from "../src/callout/types";
import {
  CALLER_RELOAD_NOTICE,
  isPlaytestMode,
  startButtonLabel,
} from "../src/callout/ui-helpers";

function makeLcg(seed = 7): () => number {
  let state = seed >>> 0;
  return () => {
    state = (1664525 * state + 1013904223) >>> 0;
    return state / 4294967296;
  };
}

describe("CALLOUT shapes, playtest gating, duration label, export privacy, reload notice", () => {
  it("maps lanes A–D to MOON, BOLT, FISH, KEY with drawing + word markup", () => {
    expect(LANES.map(shapeName)).toEqual(["MOON", "BOLT", "FISH", "KEY"]);
    document.body.innerHTML = LANES.map((l) => `<span data-shape-lane="${l}"></span>`).join("");
    renderShapeSlots();
    for (const lane of LANES) {
      const el = document.querySelector(`[data-shape-lane="${lane}"]`)!;
      expect(el.querySelector("svg")).not.toBeNull();
      expect(el.textContent).toContain(LANE_SHAPES[lane]);
    }
  });

  it("keeps shape positions fixed in Stages 1–2 and swaps them each Stage 3 round", () => {
    const engine = new CalloutEngine({
      config: { matchDurationSec: 60, stage1EndSec: 20, stage2EndSec: 40, interRoundGapMs: 100, roundTimeoutMs: 3000 },
      rng: makeLcg(99),
    });
    let now = 1000;
    engine.setPeerConnected(true, now);
    engine.startMatch(now, "Secret Team");

    const orderOf = () => engine.getShooterSnapshot(now).lanes.map((l) => l.lane).join("");
    const shootThrough = () => {
      // Resolve the round with correct shots, then advance to the next round.
      for (let guard = 0; guard < 3; guard++) {
        const c = engine.getCallerSnapshot(now);
        if (!c.roundActive || !c.currentTargetLane) break;
        now += 50;
        engine.handleShooterShot(c.currentTargetLane, now, now);
        now += 1000; // let Stage 3 target #2 unlock
        engine.tick(now);
      }
      now += 150;
      engine.tick(now);
    };

    expect(orderOf()).toBe("ABCD");
    expect(engine.getShooterSnapshot(now).lanes.map((l) => l.shape)).toEqual(["MOON", "BOLT", "FISH", "KEY"]);
    shootThrough();
    expect(engine.getCallerSnapshot(now).stage).toBe(1);
    expect(orderOf()).toBe("ABCD");

    now = 1000 + 45_000; // Stage 3
    engine.tick(now);
    expect(engine.getCallerSnapshot(now).stage).toBe(3);
    const seen = new Set<string>();
    let prev = "";
    for (let i = 0; i < 6; i++) {
      const order = orderOf();
      expect(order).not.toBe(prev);
      expect([...order].sort().join("")).toBe("ABCD");
      // Caller and Shooter agree on shape order.
      expect(engine.getCallerSnapshot(now).lanes.map((l) => l.shape)).toEqual(
        engine.getShooterSnapshot(now).lanes.map((l) => l.shape)
      );
      seen.add(order);
      prev = order;
      shootThrough();
    }
    expect(seen.size).toBeGreaterThan(1);
  });

  it("gates playtest panels on ?playtest=1 and labels Start from match duration", () => {
    expect(isPlaytestMode("?room=x")).toBe(false);
    expect(isPlaytestMode("?playtest=1")).toBe(true);
    expect(isPlaytestMode("?duration=15&playtest=1")).toBe(true);
    expect(startButtonLabel(15)).toBe("Start 15s Match");
    expect(startButtonLabel(60)).toBe("Start 60s Match");
  });

  it("omits pairName and any name field from exported JSON", () => {
    const summary = {
      matchId: "m1",
      pairName: "Real Names Here",
      startedAt: "",
      finishedAt: "",
      config: {},
      score: 1,
      turns: [],
      latencyAllHits: {},
      latencyByStage: {},
    } as unknown as CalloutMatchSummary;
    for (const json of [buildMatchExportPayload(summary), buildSessionExportPayload([summary])]) {
      expect(json).not.toMatch(/name/i);
      expect(json).not.toContain("Real Names Here");
    }
  });

  it("uses the exact reload notice", () => {
    expect(CALLER_RELOAD_NOTICE).toBe("Match stopped. Press Start to play again.");
  });
});
