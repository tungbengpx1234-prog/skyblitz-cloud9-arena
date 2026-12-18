import { describe, expect, it } from "vitest";
import {
  buildSessionTelemetry,
  calculateHitScore,
  classifyRank,
  getComboMultiplier,
  getPhaseForElapsed,
} from "../src/game/scoring";

describe("scoring & telemetry engine", () => {
  it("scales combo multipliers cleanly up to 5x Overdrive", () => {
    expect(getComboMultiplier(0)).toBe(1);
    expect(getComboMultiplier(3)).toBe(1.5);
    expect(getComboMultiplier(5)).toBe(2);
    expect(getComboMultiplier(10)).toBe(3);
    expect(getComboMultiplier(16)).toBe(4);
    expect(getComboMultiplier(25)).toBe(5);
  });

  it("advances through all 3 booth phases across a 45-second session", () => {
    expect(getPhaseForElapsed(0).index).toBe(1);
    expect(getPhaseForElapsed(14.9).index).toBe(1);
    expect(getPhaseForElapsed(15.0).index).toBe(2);
    expect(getPhaseForElapsed(29.9).index).toBe(2);
    expect(getPhaseForElapsed(30.0).index).toBe(3);
  });

  it("rewards bullseye precision and fast reaction times while penalizing decoy traps", () => {
    const fastBullseye = calculateHitScore({
      kind: "sky_orb",
      reactionMs: 180,
      distanceFromCenter: 5,
      radius: 35,
      comboAfterHit: 5,
    });
    const slowEdge = calculateHitScore({
      kind: "sky_orb",
      reactionMs: 750,
      distanceFromCenter: 30,
      radius: 35,
      comboAfterHit: 1,
    });
    const decoy = calculateHitScore({
      kind: "decoy_trap",
      reactionMs: 250,
      distanceFromCenter: 0,
      radius: 30,
      comboAfterHit: 10,
    });

    expect(fastBullseye.isBullseye).toBe(true);
    expect(slowEdge.isBullseye).toBe(false);
    expect(fastBullseye.pointsAwarded).toBeGreaterThan(slowEdge.pointsAwarded * 2);
    expect(decoy.pointsAwarded).toBe(-250);
  });

  it("builds accurate session telemetry and assigns pro rank badges", () => {
    const telemetry = buildSessionTelemetry({
      mode: "blitz",
      score: 17250,
      hits: 52,
      bullseyes: 18,
      misses: 4,
      decoysAvoided: 6,
      decoysHit: 0,
      reactionSamplesMs: [190, 210, 230, 250],
      peakCombo: 26,
      durationSec: 45,
    });

    expect(telemetry.accuracyPct).toBe(93);
    expect(telemetry.triggerDisciplinePct).toBe(100);
    expect(telemetry.avgReactionMs).toBe(220);
    expect(telemetry.bestReactionMs).toBe(190);
    expect(telemetry.rank.tier).toBe("RADIANT SKY");
    expect(telemetry.rank.archetype).toBe("Lightning Flicker");
  });

  it("classifies Reaction Duel tiers based on millisecond reaction speed", () => {
    const radiant = classifyRank("reaction", 4000, 95, 225, 100, 10);
    const diamond = classifyRank("reaction", 2800, 80, 340, 100, 6);
    expect(radiant.tier).toBe("RADIANT SKY");
    expect(diamond.tier).toBe("DIAMOND");
  });
});
