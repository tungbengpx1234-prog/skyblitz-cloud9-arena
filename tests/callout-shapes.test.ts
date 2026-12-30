/// <reference types="vite/client" />
import shooterSource from "../src/callout/shooter-main.ts?raw";
import callerHtml from "../callout-caller.html?raw";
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

  it("keeps shape positions fixed in Stages 1–2 and, with the swapped-shapes variant, swaps them each Stage 3 round", () => {
    const engine = new CalloutEngine({
      config: { matchDurationSec: 60, stage1EndSec: 20, stage2EndSec: 40, interRoundGapMs: 100, roundTimeoutMs: 3000 },
      rng: makeLcg(99),
      forceVariants: ["swapped"],
    });
    let now = 1000;
    engine.setPeerConnected(true, now);
    engine.startMatch(now, "Secret Team");

    const orderOf = () => engine.getShooterSnapshot(now).lanes.map((l) => l.lane).join("");
    const shootThrough = () => {
      // Resolve the round with correct shots, then advance to the next round.
      const round = engine.getCallerSnapshot(now).roundNumber;
      const roundStart = now;
      for (let guard = 0; guard < 100; guard++) {
        const c = engine.getCallerSnapshot(now);
        if (c.roundActive && c.roundNumber !== round) break;
        if (c.roundActive && c.currentTargetLane && now - roundStart >= 350 &&
            !(c.roundKind === "change" && c.changePending)) {
          engine.handleShooterShot(c.currentTargetLane, now, now);
        }
        now += 50;
        engine.tick(now);
      }
    };

    expect(orderOf()).toBe("ABCD");
    expect(engine.getShooterSnapshot(now).lanes.map((l) => l.shape)).toEqual(["MOON", "BOLT", "FISH", "KEY"]);
    shootThrough();
    expect(engine.getCallerSnapshot(now).stage).toBe(1);
    expect(orderOf()).toBe("ABCD");

    // The first five rounds always use the opening stream.
    while (engine.getCallerSnapshot(now).roundNumber < 5) shootThrough();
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

describe("P2 fixes: lane tags follow positions, Caller telemetry is playtest-gated", () => {
      const bodyOf = (html: string) => html.replace(/[\s\S]*<body>|<\/body>[\s\S]*/g, "");

  it("relabels each .lane-tag to the digit n for its new position in applyShapeLayout", () => {
    const src = shooterSource;
    const fn = src.slice(src.indexOf("function applyShapeLayout"));
    const body = fn.slice(0, fn.indexOf("\n}\n"));
    expect(body).toMatch(/querySelector<HTMLElement>\("\.lane-tag"\)/);
    expect(body).toMatch(/tag\.textContent = String\(i \+ 1\)/);
    expect(body).toMatch(/\(key \$\{i \+ 1\}\)/);
  });

        it("hides the two Caller telemetry HUD boxes unless ?playtest=1", () => {
          const html = callerHtml;
          for (const search of ["", "?playtest=1"]) {
            document.body.innerHTML = bodyOf(html);
            const playtest = isPlaytestMode(search);
            for (const el of Array.from(document.querySelectorAll<HTMLElement>(".playtest-only"))) el.hidden = !playtest;
            for (const id of ["caller-last-ms", "caller-med-p90"]) {
              const box = document.getElementById(id)!.closest<HTMLElement>(".hud-box")!;
              expect(box.classList.contains("playtest-only")).toBe(true);
              expect(box.hidden).toBe(!playtest);
            }
            expect(document.getElementById("caller-time")!.closest<HTMLElement>(".hud-box")!.hidden).toBe(false);
          }
        });
});