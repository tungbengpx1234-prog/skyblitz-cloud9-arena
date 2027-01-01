import { LANE_SHAPES, type LaneId } from "./types";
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

/** Caller-only big command line shown directly above the four shapes (Claude 8209187627). */
export interface CallerCommandInput {
  status: string;
  roundActive: boolean;
  roundKind: string;
  holdActive: boolean;
  shiftedCount: number;
  previousLane: LaneId | null;
  currentTargetLane: LaneId | null;
  secondTargetLane: LaneId | null;
  secondTargetVisible: boolean;
  oneWordOnly: boolean;
  lanes: readonly { isCleared: boolean }[];
  practiceStep?: string | null;
  lastFeedback: string;
}

export interface CallerCommand {
  text: string;
  kind: "say" | "hold" | "changed" | "idle";
}

export function callerCommand(st: CallerCommandInput): CallerCommand {
  const name = (lane: LaneId | null): string => (lane ? LANE_SHAPES[lane] : "?");
  const say = (lane: LaneId | null): CallerCommand => ({
    text: st.oneWordOnly ? name(lane) : `SAY: ${name(lane)}`,
    kind: "say",
  });
  // The Caller snapshot reports roundActive=false during practice rounds, so a practice round
  // counts as live when it exposes the highlighted target.
  const live =
    (st.status === "playing" && st.roundActive) ||
    (st.status === "practice" && (st.roundActive || st.currentTargetLane !== null));
  if (live) {
    if (st.holdActive) return { text: st.oneWordOnly ? "HOLD" : "SAY: HOLD", kind: "hold" };
    if (st.currentTargetLane) {
      if (st.roundKind === "change" && st.shiftedCount > 0 && st.previousLane) {
        return {
          text: st.oneWordOnly ? name(st.currentTargetLane) : `CHANGED → ${name(st.currentTargetLane)}`,
          kind: "changed",
        };
      }
      if (st.roundKind === "pair") {
        if (st.lanes.some((l) => l.isCleared)) return { text: `SAY #2: ${name(st.currentTargetLane)}`, kind: "say" };
        const second =
          st.secondTargetVisible && st.secondTargetLane ? ` THEN ${name(st.secondTargetLane)}` : " (WAIT #2…)";
        return { text: `SAY #1: ${name(st.currentTargetLane)}${st.oneWordOnly ? "" : second}`, kind: "say" };
      }
      return say(st.currentTargetLane);
    }
  }
  if (st.status === "practice" && st.practiceStep === "roles") return { text: "PRACTICE", kind: "idle" };
  switch (st.lastFeedback) {
    case "HOLD_OK":
      return { text: "HOLD KEPT (+50)", kind: "hold" };
    case "HOLD_FAIL":
      return { text: "SHOT ON HOLD (-300)", kind: "idle" };
    case "PRACTICE_OK":
      return { text: "PRACTICE: CORRECT", kind: "idle" };
    case "PRACTICE_RETRY":
      return { text: "PRACTICE: NOT THAT ONE — TRY AGAIN", kind: "idle" };
    case "WRONG":
      return { text: "SHOOTER MISSED (-150)", kind: "idle" };
    case "TIMEOUT":
      return { text: "TIMEOUT — NEXT ROUND", kind: "idle" };
    default:
      return { text: st.status === "playing" ? "NEXT ROUND…" : "", kind: "idle" };
  }
}

export interface ShooterBadge {
  text: string;
  tone: "" | "hit" | "wrong" | "warn" | "hold";
}

/**
 * Shooter feedback badge. The engine keeps the previous round's result until the next shot,
 * so while a new round is active that stale result is ignored and the badge reads "LISTEN & SHOOT".
 * STEP_1_OK is the only result produced inside a round that is still active (pair rounds).
 */
export function shooterBadge(st: {
  status: string;
  roundActive: boolean;
  lastFeedback: string;
  tier?: string | null;
}): ShooterBadge {
  if (st.status === "finished") return { text: `TIER: ${st.tier ?? "ROOKIE"}`, tone: "" };
  const inRound = (st.status === "playing" || st.status === "practice") && st.roundActive;
  const fb = inRound && st.lastFeedback !== "STEP_1_OK" ? "NONE" : st.lastFeedback;
  switch (fb) {
    case "HOLD_OK":
      return { text: "HOLD KEPT (+50)", tone: "hold" };
    case "HOLD_FAIL":
      return { text: "SHOT ON A HOLD (-300, STREAK RESET)", tone: "wrong" };
    case "PRACTICE_OK":
      return { text: "That's it!", tone: "hit" };
    case "PRACTICE_RETRY":
      return { text: "PRACTICE: NOT THAT ONE — LISTEN AGAIN", tone: "wrong" };
    case "HIT":
      return { text: "HIT!", tone: "hit" };
    case "STEP_1_OK":
      return { text: "TARGET #1 HIT! NEXT!", tone: "hit" };
    case "WRONG":
      return { text: "WRONG SHAPE (-150, STREAK RESET)", tone: "wrong" };
    case "TIMEOUT":
      return { text: "ROUND TIMEOUT", tone: "warn" };
    case "PAUSED":
      return { text: "PAUSED", tone: "wrong" };
    default:
      return { text: st.status === "playing" || st.status === "practice" ? "LISTEN & SHOOT" : "READY", tone: "" };
  }
}

/**
 * Round 4 (Claude 8291465292): after the Caller reloads, window.open("", "skyblitz_callout_shooter")
 * returns the Shooter window that is still open. A newly created blank window is about:blank instead.
 */
export function isShooterWindowLocation(href: string, pathname: string): boolean {
  if (!href || href === "about:blank") return false;
  return pathname.endsWith("/callout-shooter.html");
}
