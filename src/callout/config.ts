import defaultConfigJson from "./callout.config.json";
import type { CalloutConfig } from "./types";

export const DEFAULT_CALLOUT_CONFIG: CalloutConfig = {
  matchDurationSec: defaultConfigJson.matchDurationSec,
  stage1EndSec: defaultConfigJson.stage1EndSec,
  stage2EndSec: defaultConfigJson.stage2EndSec,
  laneChangeCadenceMs: defaultConfigJson.laneChangeCadenceMs,
  targetSpacingMs: defaultConfigJson.targetSpacingMs,
  roundTimeoutMs: defaultConfigJson.roundTimeoutMs,
  interRoundGapMs: defaultConfigJson.interRoundGapMs,
  heartbeatIntervalMs: defaultConfigJson.heartbeatIntervalMs,
  connectionTimeoutMs: defaultConfigJson.connectionTimeoutMs,
  autoResetSec: defaultConfigJson.autoResetSec,
};

function clampInt(value: unknown, fallback: number, min: number, max: number): number {
  const n = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, Math.round(n)));
}

export function normalizeCalloutConfig(partial?: Partial<CalloutConfig>): CalloutConfig {
  const base = DEFAULT_CALLOUT_CONFIG;
  const matchDurationSec = clampInt(partial?.matchDurationSec, base.matchDurationSec, 15, 180);
  const rawStage1 = clampInt(partial?.stage1EndSec, Math.round(matchDurationSec / 3), 5, matchDurationSec - 10);
  const stage1EndSec = Math.min(rawStage1, matchDurationSec - 10);
  const rawStage2 = clampInt(
    partial?.stage2EndSec,
    Math.round((matchDurationSec * 2) / 3),
    stage1EndSec + 5,
    matchDurationSec - 5
  );
  const stage2EndSec = Math.max(stage1EndSec + 5, Math.min(rawStage2, matchDurationSec - 5));

  const heartbeatIntervalMs = clampInt(partial?.heartbeatIntervalMs, base.heartbeatIntervalMs, 100, 2000);
  const connectionTimeoutMs = Math.max(
    heartbeatIntervalMs * 2,
    clampInt(partial?.connectionTimeoutMs, base.connectionTimeoutMs, 500, 10000)
  );

  return {
    matchDurationSec,
    stage1EndSec,
    stage2EndSec,
    laneChangeCadenceMs: clampInt(partial?.laneChangeCadenceMs, base.laneChangeCadenceMs, 300, 6000),
    targetSpacingMs: clampInt(partial?.targetSpacingMs, base.targetSpacingMs, 0, 4000),
    roundTimeoutMs: clampInt(partial?.roundTimeoutMs, base.roundTimeoutMs, 1500, 15000),
    interRoundGapMs: clampInt(partial?.interRoundGapMs, base.interRoundGapMs, 100, 2000),
    heartbeatIntervalMs,
    connectionTimeoutMs,
    autoResetSec: clampInt(partial?.autoResetSec, base.autoResetSec, 0, 60),
  };
}

/**
 * Supports overriding config via URL query parameters without modifying code.
 * Accepts both full names and short aliases:
 * - laneChangeCadenceMs / cadence
 * - targetSpacingMs / spacing
 * - roundTimeoutMs / timeout
 * - matchDurationSec / duration
 * - interRoundGapMs / gap
 * - autoResetSec / autoReset
 */
export function parseCalloutConfigFromSearch(
  search: string,
  base: CalloutConfig = DEFAULT_CALLOUT_CONFIG
): CalloutConfig {
  const params = new URLSearchParams(search.startsWith("?") ? search.slice(1) : search);
  const readNum = (...keys: string[]): number | undefined => {
    for (const key of keys) {
      const val = params.get(key);
      if (val !== null && val.trim() !== "") {
        const parsed = Number(val);
        if (Number.isFinite(parsed)) return parsed;
      }
    }
    return undefined;
  };

  return normalizeCalloutConfig({
    ...base,
    matchDurationSec: readNum("matchDurationSec", "duration") ?? base.matchDurationSec,
    stage1EndSec: readNum("stage1EndSec") ?? base.stage1EndSec,
    stage2EndSec: readNum("stage2EndSec") ?? base.stage2EndSec,
    laneChangeCadenceMs: readNum("laneChangeCadenceMs", "cadence") ?? base.laneChangeCadenceMs,
    targetSpacingMs: readNum("targetSpacingMs", "spacing") ?? base.targetSpacingMs,
    roundTimeoutMs: readNum("roundTimeoutMs", "timeout") ?? base.roundTimeoutMs,
    interRoundGapMs: readNum("interRoundGapMs", "gap") ?? base.interRoundGapMs,
    heartbeatIntervalMs: readNum("heartbeatIntervalMs") ?? base.heartbeatIntervalMs,
    connectionTimeoutMs: readNum("connectionTimeoutMs") ?? base.connectionTimeoutMs,
    autoResetSec: readNum("autoResetSec", "autoReset") ?? base.autoResetSec,
  });
}

export function serializeCalloutConfigToQuery(config: CalloutConfig, room?: string): string {
  const params = new URLSearchParams();
  if (room && room !== "skyblitz-callout") {
    params.set("room", room);
  }
  params.set("laneChangeCadenceMs", String(config.laneChangeCadenceMs));
  params.set("targetSpacingMs", String(config.targetSpacingMs));
  params.set("roundTimeoutMs", String(config.roundTimeoutMs));
  params.set("matchDurationSec", String(config.matchDurationSec));
  params.set("interRoundGapMs", String(config.interRoundGapMs));
  params.set("autoResetSec", String(config.autoResetSec));
  return params.toString();
}
