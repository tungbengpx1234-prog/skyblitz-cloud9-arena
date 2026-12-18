import type { GameMode, PhaseInfo, RankBadge, SessionTelemetry, TargetKind } from "./types";

export const BLITZ_DURATION_SEC = 45;
export const REACTION_TOTAL_ROUNDS = 10;

export function getComboMultiplier(combo: number): number {
  if (combo >= 25) return 5;
  if (combo >= 16) return 4;
  if (combo >= 10) return 3;
  if (combo >= 5) return 2;
  if (combo >= 3) return 1.5;
  return 1;
}

export function getPhaseForElapsed(elapsedSec: number): PhaseInfo {
  if (elapsedSec < 15) {
    return {
      index: 1,
      name: "PHASE 1 · WARM-UP SNAP",
      subtitle: "Lock onto Sky Orbs & golden Clutch Cores",
      accentColor: "#00AEEF",
    };
  }
  if (elapsedSec < 30) {
    return {
      index: 2,
      name: "PHASE 2 · DOUBLE-PEEK RUSH",
      subtitle: "Lead Tracking Drones — DO NOT shoot red Decoy Traps!",
      accentColor: "#7C5CFF",
    };
  }
  return {
    index: 3,
    name: "PHASE 3 · SKY'S THE LIMIT",
    subtitle: "Overdrive spawns — chain combos up to 5x!",
    accentColor: "#FE315D",
  };
}

export interface HitScoreInput {
  kind: TargetKind;
  reactionMs: number;
  distanceFromCenter: number;
  radius: number;
  comboAfterHit: number;
}

export interface HitScoreResult {
  pointsAwarded: number;
  isBullseye: boolean;
  speedBonus: number;
  multiplier: number;
}

export function calculateHitScore(input: HitScoreInput): HitScoreResult {
  const baseByKind: Record<TargetKind, number> = {
    sky_orb: 100,
    clutch_core: 220,
    tracker_drone: 180,
    decoy_trap: -250,
    reaction_node: 200,
  };

  const base = baseByKind[input.kind];
  if (input.kind === "decoy_trap") {
    return {
      pointsAwarded: base,
      isBullseye: false,
      speedBonus: 0,
      multiplier: 1,
    };
  }

  const isBullseye = input.radius > 0 && input.distanceFromCenter <= input.radius * 0.38;
  const clampedReaction = Math.max(80, Math.min(2500, input.reactionMs));
  const speedBonus = Math.max(0, Math.round((850 - clampedReaction) * 0.22));
  const bullseyeBonus = isBullseye ? Math.round(base * 0.25) : 0;
  const multiplier = getComboMultiplier(input.comboAfterHit);
  const pointsAwarded = Math.round((base + speedBonus + bullseyeBonus) * multiplier);

  return {
    pointsAwarded,
    isBullseye,
    speedBonus,
    multiplier,
  };
}

export function classifyRank(
  mode: GameMode,
  score: number,
  accuracyPct: number,
  avgReactionMs: number,
  triggerDisciplinePct: number,
  peakCombo: number
): RankBadge {
  let tier: RankBadge["tier"] = "IRON";
  let color = "#94A3B8";

  if (mode === "reaction") {
    if (avgReactionMs > 0 && avgReactionMs <= 245 && accuracyPct >= 85) {
      tier = "RADIANT SKY";
      color = "#00E5FF";
    } else if (avgReactionMs > 0 && avgReactionMs <= 300 && accuracyPct >= 75) {
      tier = "IMMORTAL";
      color = "#FE315D";
    } else if (avgReactionMs > 0 && avgReactionMs <= 370) {
      tier = "DIAMOND";
      color = "#A855F7";
    } else if (avgReactionMs > 0 && avgReactionMs <= 460) {
      tier = "PLATINUM";
      color = "#38BDF8";
    }
  } else {
    if (score >= 16000) {
      tier = "RADIANT SKY";
      color = "#00E5FF";
    } else if (score >= 10500) {
      tier = "IMMORTAL";
      color = "#FE315D";
    } else if (score >= 6500) {
      tier = "DIAMOND";
      color = "#A855F7";
    } else if (score >= 3200) {
      tier = "PLATINUM";
      color = "#38BDF8";
    }
  }

  let archetype = "Rising Contender";
  let summary = "Solid booth warmup — queue another run to climb the board.";

  if (avgReactionMs > 0 && avgReactionMs <= 275 && accuracyPct >= 80) {
    archetype = "Lightning Flicker";
    summary = "Pro-grade snap reflexes with lethal target acquisition speed.";
  } else if (accuracyPct >= 90 && score >= 4000) {
    archetype = "Surgical Sniper";
    summary = "Ice-cold crosshair placement with minimal wasted clicks.";
  } else if (peakCombo >= 18) {
    archetype = "Combo Demon";
    summary = "Relentless rhythm in Overdrive — chained massive multipliers.";
  } else if (triggerDisciplinePct === 100 && score >= 3500) {
    archetype = "Trigger-Discipline Pro";
    summary = "Zero bait clicks — stayed composed through every decoy trap.";
  }

  return { tier, color, archetype, summary };
}

export function buildSessionTelemetry(params: {
  mode: GameMode;
  score: number;
  hits: number;
  bullseyes: number;
  misses: number;
  decoysAvoided: number;
  decoysHit: number;
  reactionSamplesMs: number[];
  peakCombo: number;
  durationSec: number;
}): SessionTelemetry {
  const totalShots = params.hits + params.misses + params.decoysHit;
  const accuracyPct = totalShots > 0 ? Math.round((params.hits / totalShots) * 100) : 0;
  const totalDecoys = params.decoysAvoided + params.decoysHit;
  const triggerDisciplinePct =
    totalDecoys > 0 ? Math.round((params.decoysAvoided / totalDecoys) * 100) : 100;

  const avgReactionMs =
    params.reactionSamplesMs.length > 0
      ? Math.round(
          params.reactionSamplesMs.reduce((acc, v) => acc + v, 0) / params.reactionSamplesMs.length
        )
      : 0;

  const bestReactionMs =
    params.reactionSamplesMs.length > 0 ? Math.round(Math.min(...params.reactionSamplesMs)) : 0;

  const safeDuration = Math.max(1, params.durationSec);
  const targetsPerSecond = Number((params.hits / safeDuration).toFixed(2));

  const rank = classifyRank(
    params.mode,
    params.score,
    accuracyPct,
    avgReactionMs,
    triggerDisciplinePct,
    params.peakCombo
  );

  return {
    mode: params.mode,
    score: Math.max(0, Math.round(params.score)),
    hits: params.hits,
    bullseyes: params.bullseyes,
    misses: params.misses,
    decoysAvoided: params.decoysAvoided,
    decoysHit: params.decoysHit,
    totalShots,
    accuracyPct,
    triggerDisciplinePct,
    avgReactionMs,
    bestReactionMs,
    reactionSamplesMs: [...params.reactionSamplesMs],
    peakCombo: params.peakCombo,
    targetsPerSecond,
    durationSec: Number(safeDuration.toFixed(1)),
    rank,
  };
}
