import type { CalloutMatchSummary, CalloutStage, LatencyStats, LatencyTurnRecord } from "./types";

/**
 * Computes percentile using linear interpolation on a sorted ascending array.
 */
export function computePercentile(sortedAsc: readonly number[], p: number): number | null {
  if (sortedAsc.length === 0) return null;
  if (sortedAsc.length === 1) return Math.round(sortedAsc[0]);
  const rank = (p / 100) * (sortedAsc.length - 1);
  const low = Math.floor(rank);
  const high = Math.ceil(rank);
  if (low === high) return Math.round(sortedAsc[low]);
  const weight = rank - low;
  return Math.round(sortedAsc[low] * (1 - weight) + sortedAsc[high] * weight);
}

export function computeLatencyStats(samplesMs: readonly number[]): LatencyStats {
  const valid = samplesMs
    .filter((v) => Number.isFinite(v) && v >= 0)
    .slice()
    .sort((a, b) => a - b);

  if (valid.length === 0) {
    return {
      sampleCount: 0,
      minMs: null,
      meanMs: null,
      medianMs: null,
      p90Ms: null,
      maxMs: null,
    };
  }

  const sum = valid.reduce((acc, v) => acc + v, 0);
  return {
    sampleCount: valid.length,
    minMs: Math.round(valid[0]),
    meanMs: Math.round(sum / valid.length),
    medianMs: computePercentile(valid, 50),
    p90Ms: computePercentile(valid, 90),
    maxMs: Math.round(valid[valid.length - 1]),
  };
}

export function computeTurnLatencyStats(
  turns: readonly LatencyTurnRecord[],
  options?: { stage?: CalloutStage; outcome?: "hit" | "wrong" | "all" }
): LatencyStats {
  const outcomeFilter = options?.outcome ?? "hit";
  const samples: number[] = [];
  for (const turn of turns) {
    if (options?.stage !== undefined && turn.stage !== options.stage) continue;
    if (outcomeFilter !== "all" && turn.outcome !== outcomeFilter) continue;
    if (turn.latencyMs !== null && Number.isFinite(turn.latencyMs)) {
      samples.push(turn.latencyMs);
    }
  }
  return computeLatencyStats(samples);
}

export interface SessionExportPayload {
  schemaVersion: "skyblitz-callout-latency-v1";
  exportedAt: string;
  matchCount: number;
  aggregateHitLatency: LatencyStats;
  matches: CalloutMatchSummary[];
}

export function buildMatchExportPayload(summary: CalloutMatchSummary): string {
  return JSON.stringify(
    {
      schemaVersion: "skyblitz-callout-latency-v1",
      exportedAt: new Date().toISOString(),
      matchCount: 1,
      aggregateHitLatency: summary.latencyAllHits,
      matches: [summary],
    } satisfies SessionExportPayload,
    null,
    2
  );
}

export function buildSessionExportPayload(matches: readonly CalloutMatchSummary[]): string {
  const allHitSamples: number[] = [];
  for (const m of matches) {
    for (const t of m.turns) {
      if (t.outcome === "hit" && t.latencyMs !== null) {
        allHitSamples.push(t.latencyMs);
      }
    }
  }
  return JSON.stringify(
    {
      schemaVersion: "skyblitz-callout-latency-v1",
      exportedAt: new Date().toISOString(),
      matchCount: matches.length,
      aggregateHitLatency: computeLatencyStats(allHitSamples),
      matches: [...matches],
    } satisfies SessionExportPayload,
    null,
    2
  );
}
