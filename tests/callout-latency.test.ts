import { describe, expect, it } from "vitest";
import {
  buildMatchExportPayload,
  buildSessionExportPayload,
  computeLatencyStats,
  computeTurnLatencyStats,
} from "../src/callout/latency";
import { DEFAULT_CALLOUT_CONFIG } from "../src/callout/config";
import type { CalloutMatchSummary, LatencyTurnRecord } from "../src/callout/types";

describe("CALLOUT Caller -> Shooter latency metrics & JSON export", () => {
  it("computes min, mean, median (p50), p90, and max accurately", () => {
    // 10 samples: 300..1200
    const stats = computeLatencyStats([1200, 300, 500, 400, 700, 600, 800, 900, 1000, 1100]);
    expect(stats.sampleCount).toBe(10);
    expect(stats.minMs).toBe(300);
    expect(stats.maxMs).toBe(1200);
    expect(stats.meanMs).toBe(750);
    expect(stats.medianMs).toBe(750);
    expect(stats.p90Ms).toBe(1110);
  });

  it("returns nulls cleanly when no hit samples exist", () => {
    const empty = computeLatencyStats([]);
    expect(empty).toEqual({
      sampleCount: 0,
      minMs: null,
      meanMs: null,
      medianMs: null,
      p90Ms: null,
      maxMs: null,
    });
  });

  it("filters turn latency by stage and outcome and exports valid JSON", () => {
    const turns: LatencyTurnRecord[] = [
      {
        roundNumber: 1,
        stage: 1,
        stepIndex: 1,
        shiftedCount: 0,
        callerShownAtMs: 1000,
        shooterPressedAtMs: 1450,
        callerReceivedAtMs: 1452,
        latencyMs: 450,
        transportDelayMs: 2,
        outcome: "hit",
        expectedLane: "A",
        shotLane: "A",
        pointsDelta: 100,
      },
      {
        roundNumber: 2,
        stage: 2,
        stepIndex: 1,
        shiftedCount: 1,
        callerShownAtMs: 3000,
        shooterPressedAtMs: 3800,
        callerReceivedAtMs: 3803,
        latencyMs: 800,
        transportDelayMs: 3,
        outcome: "hit",
        expectedLane: "C",
        shotLane: "C",
        pointsDelta: 120,
      },
      {
        roundNumber: 3,
        stage: 2,
        stepIndex: 1,
        shiftedCount: 0,
        callerShownAtMs: 5000,
        shooterPressedAtMs: 5300,
        callerReceivedAtMs: 5301,
        latencyMs: 300,
        transportDelayMs: 1,
        outcome: "wrong",
        expectedLane: "D",
        shotLane: "B",
        pointsDelta: -150,
      },
    ];

    const hitOnly = computeTurnLatencyStats(turns, { outcome: "hit" });
    expect(hitOnly.sampleCount).toBe(2);
    expect(hitOnly.medianMs).toBe(625);

    const summary: CalloutMatchSummary = {
      matchId: "callout-test-1",
      pairName: "Tung + Partner",
      startedAt: "2026-12-27T00:00:00.000Z",
      finishedAt: "2026-12-27T00:01:00.000Z",
      config: DEFAULT_CALLOUT_CONFIG,
      score: 70,
      hits: 2,
      wrongShots: 1,
      timeouts: 0,
      totalShots: 3,
      wrongShotRatePct: 33.3,
      accuracyPct: 66.7,
      longestStreak: 2,
      roundsPlayed: 3,
      latencyAllHits: hitOnly,
      latencyByStage: {
        1: computeTurnLatencyStats(turns, { stage: 1, outcome: "hit" }),
        2: computeTurnLatencyStats(turns, { stage: 2, outcome: "hit" }),
        3: computeTurnLatencyStats(turns, { stage: 3, outcome: "hit" }),
      },
      turns,
    };

    const singleJson = JSON.parse(buildMatchExportPayload(summary));
    expect(singleJson.schemaVersion).toBe("skyblitz-callout-latency-v1");
    expect(singleJson.matchCount).toBe(1);
    expect(singleJson.matches[0].turns).toHaveLength(3);

    const sessionJson = JSON.parse(buildSessionExportPayload([summary, summary]));
    expect(sessionJson.matchCount).toBe(2);
    expect(sessionJson.aggregateHitLatency.sampleCount).toBe(4);
  });
});
