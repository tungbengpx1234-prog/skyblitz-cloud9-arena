/** Exact notice shown when the Caller page is reloaded. */
export const CALLER_RELOAD_NOTICE = "Match stopped. Press Start to play again.";

/** Config, call-to-shot and export panels are shown only with ?playtest=1. */
export function isPlaytestMode(search: string): boolean {
  return new URLSearchParams(search).get("playtest") === "1";
}

/** Start button label always uses the configured match duration the clock uses. */
export function startButtonLabel(matchDurationSec: number): string {
  return `Start ${matchDurationSec}s Match`;
}

export function wasPageReloaded(perf: Performance = performance): boolean {
  const nav = perf.getEntriesByType?.("navigation")[0] as PerformanceNavigationTiming | undefined;
  return nav?.type === "reload";
}
