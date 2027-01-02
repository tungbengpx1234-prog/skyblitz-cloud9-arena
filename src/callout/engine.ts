import { DEFAULT_CALLOUT_CONFIG, normalizeCalloutConfig } from "./config";
import {
  VARIANT_LABELS,
  buildMatchPlan,
  freshSeed,
  type FinalVariant,
  type MatchPlan,
  type PlanPhase,
  type PlannedRound,
  type RoundKind,
} from "./seed";
import { computeTurnLatencyStats } from "./latency";
import {
  LANES,
  LANE_SHAPES,
  type CallerLaneView,
  type CallerState,
  type CalloutConfig,
  type CalloutMatchSummary,
  type CalloutStage,
  type CalloutStatus,
  type CallerPaintRef,
  type LaneId,
  type LatencyTurnRecord,
  type PairTier,
  type PracticePublicState,
  type PracticeStep,
  type ShooterLaneVisualState,
  type ShooterPublicLane,
  type ShooterPublicState,
} from "./types";

export const CALLOUT_SCORING = {
  HIT_BASE: 100,
  STREAK_STEP: 20,
  MAX_STREAK_BONUS_LEVEL: 5,
  STAGE3_PAIR_BONUS: 50,
  WRONG_PENALTY: 150,
  /** HOLD round: firing when there is no real target. */
  HOLD_PENALTY: 300,
  /** HOLD round: letting the round pass without firing. */
  HOLD_BONUS: 50,
  /** Change-of-mind: shooting the decoy that was shown first. */
  CHANGE_DECOY_PENALTY: 200,
} as const;

/** Change-of-mind rounds: the decoy is shown as real for this long, then the real target switches. */
export const CHANGE_OF_MIND_SWITCH_MS = 500;
export const PRACTICE_SKIP_KEY = "S" as const;
export const PRACTICE_ROUNDS = 2;
/** Ignore Shooter presses during this initial part of every scored round, without penalty. */
export const ROUND_INPUT_GRACE_MS = 350;
export const NO_SHOT_REMINDER_THRESHOLD = 3;
export const REMINDER_PAUSE_MS = 20_000;
export const COUNTDOWN_MS = 3_000;

export const CALLER_ROLE_LINE =
  "Only you can see the real target. Say its name out loud. You cannot shoot.";
export const SHOOTER_ROLE_LINE = "You cannot see the real target. Listen, then press 1–4.";

/** Tier thresholds on the pair score (tuned from the 1,000-round simulation, see scripts/simulate-callout.ts). */
export const TIER_THRESHOLDS: ReadonlyArray<{ tier: PairTier; minScore: number }> = [
  { tier: "ACE", minScore: 7000 },
  { tier: "GOLD", minScore: 5500 },
  { tier: "SILVER", minScore: 4000 },
  { tier: "BRONZE", minScore: 2000 },
  { tier: "ROOKIE", minScore: 0 },
];

export function tierForScore(score: number): PairTier {
  for (const t of TIER_THRESHOLDS) {
    if (score >= t.minScore) return t.tier;
  }
  return "ROOKIE";
}

/** Pace: round timeout and gap shrink linearly over the match (pace speeds up over the 60 s). */
export const PACE = {
  timeoutStartMs: 3000,
  timeoutEndMs: 1800,
  holdTimeoutStartMs: 1900,
  holdTimeoutEndMs: 1500,
  gapStartMs: 350,
  gapEndMs: 200,
} as const;

/** Pair round, step 2: after target #1 is hit, target #2 gets at least this long (Claude 8301490176). */
export const PAIR_SECOND_WINDOW_MS = PACE.timeoutEndMs;

function lerp(a: number, b: number, f: number): number {
  return Math.round(a + (b - a) * Math.max(0, Math.min(1, f)));
}

export interface CalloutEngineOptions {
  config?: Partial<CalloutConfig>;
  rng?: () => number;
  /** Fixed seed for tests/simulation; otherwise a fresh CSPRNG seed per match. */
  seed?: number;
  /** Test hook: fix the two final-stretch variants. */
  forceVariants?: FinalVariant[];
}

function defaultCryptoRng(): number {
  if (typeof crypto !== "undefined" && typeof crypto.getRandomValues === "function") {
    const arr = new Uint32Array(1);
    crypto.getRandomValues(arr);
    return arr[0] / 4294967296;
  }
  return Math.random();
}

function stageTitleFor(stage: CalloutStage): string {
  if (stage === 1) return "STAGE 1 · CALL · HOLD · CORRECT";
  if (stage === 2) return "STAGE 2 · FASTER · HOLD · CHANGE OF MIND";
  return "STAGE 3 · FINAL STRETCH";
}

function makeMatchId(nowMs: number, rng: () => number): string {
  const rand = Math.floor(rng() * 1e6)
    .toString(36)
    .padStart(4, "0");
  return `callout-${nowMs.toString(36)}-${rand}`;
}

export class CalloutEngine {
  private config: CalloutConfig;
  private readonly rng: () => number;

  private matchId = "";
  private pairName = "DUO #1";
  private status: CalloutStatus = "waiting";
  private peerConnected = false;
  private disconnectReason: string | null = null;

  private matchStartedAtMs = 0;
  private matchStartedIso = "";
  private pausedAtMs: number | null = null;
  private matchEndsAtMs = 0;

  private roundNumber = 0;
  private roundActive = false;
  private roundStage: CalloutStage = 1;
  private roundStartedAtMs = 0;
  private roundTimeoutAtMs = 0;
  private nextRoundAtMs: number | null = null;

  // Secret authoritative round state (NEVER exposed in getShooterSnapshot)
  private targetSequence: LaneId[] = [];
  private completedSteps = 0;
  private previousLane: LaneId | null = null;
  private shiftedCount = 0;
  private secondTargetUnlockAtMs: number | null = null;
  private activeAnswerShownAtMs = 0;
  /** Pair step 2: the Caller's paint confirmation for target #2 is accepted only once per turn. */
  private pairSecondPaintConfirmed = false;

  // Public visual state for Shooter (always safe)
  private laneVisuals: Record<LaneId, ShooterLaneVisualState> = {
    A: "idle",
    B: "idle",
    C: "idle",
    D: "idle",
  };
  private lastFeedback: ShooterPublicState["lastFeedback"] = "NONE";

  /**
   * Stage 3 shape swap: lane id shown at each screen position (index = position 1..4).
   * Identity in Stages 1 & 2; reshuffled every Stage 3 round so the Caller must call the shape.
   */
  private positionLanes: LaneId[] = [...LANES];

  // Match telemetry
  private score = 0;
  private streak = 0;
  private longestStreak = 0;
  private hits = 0;
  private wrongShots = 0;
  private timeouts = 0;
  private lastLatencyMs: number | null = null;
  private turns: LatencyTurnRecord[] = [];
  private summary: CalloutMatchSummary | null = null;
  private finishedAtMs: number | null = null;

  // Discipline rework state
  private readonly fixedSeed: number | null;
  private readonly injectedRng: boolean = false;
  private readonly forcedVariants: FinalVariant[] | null;
  private plan: MatchPlan | null = null;
  private phaseCursor: Record<PlanPhase, number> = { opening: 0, middle: 0, final: 0 };
  private roundKind: RoundKind = "normal";
  private roundDecoy: LaneId | null = null;
  private changeSwitched = false;
  private changeSwitchAtMs: number | null = null;
  private hiddenLane: LaneId | null = null;
  private holdOk = 0;
  private holdFails = 0;
  private changeRounds = 0;
  private practiceStep: PracticeStep = "roles";
  private practiceCleared = 0;
  private practiceAttempts = 0;
  private practiceTarget: LaneId = "A";
  private pausedFrom: CalloutStatus | null = null;
  private useCountdown = false;
  private countdownEndsAtMs: number | null = null;
  private countdownRemainingMs: number | null = null;
  private consecutiveNoShotTargetTurns = 0;
  private noShotLightReminder = false;
  private reminderPauseUsed = false;
  private reminderPauseDeadlineMs: number | null = null;
  private reminderPauseRemainingMs: number | null = null;

  constructor(options?: CalloutEngineOptions) {
    this.fixedSeed = options?.seed ?? null;
    this.injectedRng = options?.rng !== undefined;
    this.forcedVariants = options?.forceVariants ? [...options.forceVariants] : null;
    this.config = normalizeCalloutConfig(options?.config ?? DEFAULT_CALLOUT_CONFIG);
    this.rng = options?.rng ?? defaultCryptoRng;
  }

  getConfig(): CalloutConfig {
    return { ...this.config };
  }

  updateConfig(partial: Partial<CalloutConfig>): CalloutConfig {
    this.config = normalizeCalloutConfig({ ...this.config, ...partial });
    return this.getConfig();
  }

  setPeerConnected(connected: boolean, nowMs: number, reason = "Peer connection lost"): void {
    if (connected) {
      this.handleReconnect(nowMs);
    } else {
      this.handleDisconnect(reason, nowMs);
    }
  }

  handleDisconnect(reason: string, nowMs: number): void {
    this.peerConnected = false;
    if (
      this.status === "playing" ||
      this.status === "practice" ||
      this.status === "countdown" ||
      this.status === "reminder_pause"
    ) {
      const prevStatus = this.status;
      this.pausedFrom = prevStatus;
      if (prevStatus === "reminder_pause") {
        this.reminderPauseRemainingMs =
          this.reminderPauseDeadlineMs !== null ? Math.max(0, this.reminderPauseDeadlineMs - nowMs) : REMINDER_PAUSE_MS;
        this.reminderPauseDeadlineMs = null;
      } else if (prevStatus === "countdown") {
        this.countdownRemainingMs =
          this.countdownEndsAtMs !== null ? Math.max(0, this.countdownEndsAtMs - nowMs) : COUNTDOWN_MS;
        this.countdownEndsAtMs = null;
      } else {
        this.pausedAtMs = nowMs;
      }
      this.status = "disconnected";
      this.roundActive = false;
      this.targetSequence = [];
      this.completedSteps = 0;
      this.secondTargetUnlockAtMs = null;
      this.nextRoundAtMs = null;
      this.resetLaneVisuals();
      this.lastFeedback = "PAUSED";
      this.disconnectReason = reason || "Connection lost between Caller and Shooter. Round paused, no points awarded.";
    } else if (this.status === "waiting") {
      this.disconnectReason = reason || "Waiting for Shooter screen to connect.";
    }
  }

  handleReconnect(nowMs: number): void {
    this.peerConnected = true;
    if (this.status === "disconnected") {
      const back: CalloutStatus = this.pausedFrom ?? "playing";
      if (back === "playing" && this.pausedAtMs !== null) {
        const pausedDuration = Math.max(0, nowMs - this.pausedAtMs);
        this.matchStartedAtMs += pausedDuration;
        this.matchEndsAtMs += pausedDuration;
        this.pausedAtMs = null;
      }
      this.pausedFrom = null;
      this.disconnectReason = null;
      this.status = back;
      this.lastFeedback = "NONE";
      if (back === "practice") {
        if (this.practiceStep !== "roles") this.startPracticeRound(nowMs);
      } else if (back === "countdown") {
        this.countdownEndsAtMs = nowMs + (this.countdownRemainingMs ?? COUNTDOWN_MS);
        this.countdownRemainingMs = null;
      } else if (back === "reminder_pause") {
        this.reminderPauseDeadlineMs = nowMs + (this.reminderPauseRemainingMs ?? REMINDER_PAUSE_MS);
        this.reminderPauseRemainingMs = null;
      } else {
        this.nextRoundAtMs = nowMs + this.currentGapMs(nowMs);
      }
    } else {
      this.disconnectReason = null;
    }
  }

  /**
   * With { practice: true } starts the pre-match practice; otherwise the scored match directly.
   * Practice: role lines + two unscored practice rounds; the match begins only after both are cleared
   * with a correct shot, or when a returning player skips with S.
   */
  startMatch(nowMs: number, pairName?: string, options?: { practice?: boolean; countdown?: boolean }): boolean {
    if (!this.peerConnected) {
      this.disconnectReason = "Connect the Shooter screen before starting a match.";
      return false;
    }

    this.pairName = (pairName ?? this.pairName).trim().slice(0, 32) || "DUO #1";
    this.matchId = makeMatchId(nowMs, this.rng);
    this.disconnectReason = null;
    this.summary = null;
    this.finishedAtMs = null;
    this.pausedFrom = null;
    this.useCountdown = options?.countdown === true;
    this.countdownEndsAtMs = null;
    this.countdownRemainingMs = null;
    this.consecutiveNoShotTargetTurns = 0;
    this.noShotLightReminder = false;
    this.reminderPauseUsed = false;
    this.reminderPauseDeadlineMs = null;
    this.reminderPauseRemainingMs = null;

    if (options?.practice === true) {
      this.status = "practice";
      this.plan = null;
      this.roundNumber = 0;
      this.practiceCleared = 0;
      this.practiceAttempts = 0;
      this.practiceStep = "roles";
      this.score = 0;
      this.streak = 0;
      this.longestStreak = 0;
      this.hits = 0;
      this.wrongShots = 0;
      this.timeouts = 0;
      this.holdOk = 0;
      this.holdFails = 0;
      this.changeRounds = 0;
      this.lastLatencyMs = null;
      this.turns = [];
      this.lastFeedback = "NONE";
      this.roundActive = false;
      this.nextRoundAtMs = null;
      this.targetSequence = [];
      this.resetLaneVisuals();
      this.positionLanes = [...LANES];
      this.roundKind = "normal";
      this.hiddenLane = null;
      return true;
    }
    this.beginScoredMatch(nowMs);
    return true;
  }

  /** Role lines acknowledged (either screen pressed a key / the Caller pressed Continue). */
  continuePractice(nowMs: number): boolean {
    if (this.status !== "practice" || this.practiceStep !== "roles") return false;
    this.practiceStep = "round1";
    this.startPracticeRound(nowMs);
    return true;
  }

  /** Returning player skips practice with one key (S). */
  skipPractice(nowMs: number): boolean {
    if (this.status !== "practice") return false;
    this.practiceStep = "done";
    this.beginScoredMatch(nowMs);
    return true;
  }

  private startPracticeRound(nowMs: number): void {
    this.roundNumber = this.practiceCleared + 1;
    this.roundActive = true;
    this.roundStage = 1;
    this.roundKind = "normal";
    this.completedSteps = 0;
    this.hiddenLane = null;
    this.positionLanes = [...LANES];
    this.practiceTarget = this.pickRandomTargetLane(this.practiceCleared > 0 ? this.practiceTarget : undefined);
    this.targetSequence = [this.practiceTarget];
    this.activeAnswerShownAtMs = nowMs;
    this.roundTimeoutAtMs = Number.POSITIVE_INFINITY;
    this.nextRoundAtMs = null;
    this.resetLaneVisuals();
  }

  private beginScoredMatch(nowMs: number): void {
    this.pausedAtMs = null;
    this.finishedAtMs = null;
    this.roundNumber = 0;
    this.roundActive = false;
    this.roundStage = 1;
    this.targetSequence = [];
    this.completedSteps = 0;
    this.previousLane = null;
    this.shiftedCount = 0;
    this.secondTargetUnlockAtMs = null;
    this.nextRoundAtMs = null;

    this.score = 0;
    this.streak = 0;
    this.longestStreak = 0;
    this.hits = 0;
    this.wrongShots = 0;
    this.timeouts = 0;
    this.lastLatencyMs = null;
    this.turns = [];
    this.summary = null;
    this.lastFeedback = "NONE";
    this.resetLaneVisuals();
    this.holdOk = 0;
    this.holdFails = 0;
    this.changeRounds = 0;
    this.consecutiveNoShotTargetTurns = 0;
    this.noShotLightReminder = false;
    this.reminderPauseUsed = false;
    this.reminderPauseDeadlineMs = null;
    this.reminderPauseRemainingMs = null;

    const seed = this.fixedSeed ?? (this.injectedRng ? Math.floor(this.rng() * 4294967296) >>> 0 : freshSeed());
    this.plan = buildMatchPlan(seed);
    if (this.forcedVariants) this.plan = buildMatchPlan(seed, this.forcedVariants);
    this.phaseCursor = { opening: 0, middle: 0, final: 0 };

    if (this.useCountdown) {
      this.status = "countdown";
      this.countdownEndsAtMs = nowMs + COUNTDOWN_MS;
      this.countdownRemainingMs = null;
      return;
    }
    this.enterPlaying(nowMs);
  }

  private enterPlaying(nowMs: number): void {
    this.status = "playing";
    this.countdownEndsAtMs = null;
    this.countdownRemainingMs = null;
    this.matchStartedAtMs = nowMs;
    this.matchStartedIso = new Date(nowMs).toISOString();
    this.matchEndsAtMs = nowMs + this.config.matchDurationSec * 1000;
    this.startNextRound(nowMs);
  }

  resetToWaiting(): void {
    this.status = "waiting";
    this.roundActive = false;
    this.roundNumber = 0;
    this.targetSequence = [];
    this.completedSteps = 0;
    this.previousLane = null;
    this.shiftedCount = 0;
    this.secondTargetUnlockAtMs = null;
    this.nextRoundAtMs = null;
    this.pausedAtMs = null;
    this.finishedAtMs = null;
    this.summary = null;
    this.lastFeedback = "NONE";
    this.countdownEndsAtMs = null;
    this.countdownRemainingMs = null;
    this.consecutiveNoShotTargetTurns = 0;
    this.noShotLightReminder = false;
    this.reminderPauseUsed = false;
    this.reminderPauseDeadlineMs = null;
    this.reminderPauseRemainingMs = null;
    this.resetLaneVisuals();
  }

  /**
   * Called by the Caller UI right after it paints the newly revealed answer
   * so latency measures real visual-presentation-to-click time.
   */
  markCallerAnswerPainted(shownAtMs: number, painted?: CallerPaintRef): void {
    if (this.status !== "playing" || !this.roundActive) return;
    if (this.roundKind === "pair" && this.completedSteps === 1) {
      // Step 2: only the first confirmation captured for this match, this round and step 2 counts.
      // A missing or mismatched reference, or a repeat, leaves the anchor and the deadline unchanged.
      if (
        !painted ||
        painted.matchId !== this.matchId ||
        painted.roundNumber !== this.roundNumber ||
        painted.stepIndex !== 2 ||
        this.pairSecondPaintConfirmed
      ) {
        return;
      }
      this.pairSecondPaintConfirmed = true;
      if (shownAtMs >= this.activeAnswerShownAtMs) this.activeAnswerShownAtMs = shownAtMs;
      this.roundTimeoutAtMs = Math.max(this.roundTimeoutAtMs, this.activeAnswerShownAtMs + PAIR_SECOND_WINDOW_MS);
      return;
    }
    if (shownAtMs >= this.activeAnswerShownAtMs) {
      this.activeAnswerShownAtMs = shownAtMs;
    }
  }

  tick(nowMs: number): void {
    if (this.status === "finished") {
      if (
        this.config.autoResetSec > 0 &&
        this.finishedAtMs !== null &&
        nowMs - this.finishedAtMs >= this.config.autoResetSec * 1000
      ) {
        this.resetToWaiting();
      }
      return;
    }

    if (this.status === "practice") {
      if (!this.roundActive && this.nextRoundAtMs !== null && nowMs >= this.nextRoundAtMs) {
        this.nextRoundAtMs = null;
        this.startPracticeRound(nowMs);
      }
      return;
    }

    if (this.status === "countdown") {
      if (this.countdownEndsAtMs !== null && nowMs >= this.countdownEndsAtMs) {
        this.enterPlaying(nowMs);
      }
      return;
    }

    if (this.status === "reminder_pause") {
      if (this.reminderPauseDeadlineMs !== null && nowMs >= this.reminderPauseDeadlineMs) {
        this.finishMatch(nowMs, true);
      }
      return;
    }

    if (this.status !== "playing") return;

    if (nowMs >= this.matchEndsAtMs) {
      this.finishMatch(nowMs);
      return;
    }

    if (!this.roundActive) {
      if (this.nextRoundAtMs !== null && nowMs >= this.nextRoundAtMs) {
        this.startNextRound(nowMs);
      }
      return;
    }

    // Change-of-mind: the decoy is shown first; after 0.5 s the real target switches.
    if (
      this.roundKind === "change" &&
      !this.changeSwitched &&
      this.changeSwitchAtMs !== null &&
      nowMs >= this.changeSwitchAtMs
    ) {
      this.changeSwitched = true;
      this.shiftedCount += 1;
      this.activeAnswerShownAtMs = this.changeSwitchAtMs;
    }

    // Stage 3: unlock target #2 once targetSpacingMs has elapsed
    if (
      this.roundStage === 3 &&
      this.completedSteps === 1 &&
      this.secondTargetUnlockAtMs !== null &&
      nowMs >= this.secondTargetUnlockAtMs &&
      this.activeAnswerShownAtMs < this.secondTargetUnlockAtMs
    ) {
      this.activeAnswerShownAtMs = this.secondTargetUnlockAtMs;
    }

    // Round timeout
    if (nowMs >= this.roundTimeoutAtMs) {
      if (this.roundKind === "hold") {
        // HOLD round survived without a shot: reward discipline ONLY after at least one hit in the match (A3).
        // Does NOT count toward and does NOT reset consecutiveNoShotTargetTurns (A2).
        this.holdOk += 1;
        const awarded = this.hits > 0 ? CALLOUT_SCORING.HOLD_BONUS : 0;
        if (awarded > 0) {
          this.streak += 1;
          if (this.streak > this.longestStreak) this.longestStreak = this.streak;
          this.score += awarded;
        }
        this.turns.push({
          roundNumber: this.roundNumber,
          stage: this.roundStage,
          stepIndex: 1,
          shiftedCount: 0,
          callerShownAtMs: this.activeAnswerShownAtMs,
          shooterPressedAtMs: null,
          callerReceivedAtMs: null,
          latencyMs: null,
          transportDelayMs: null,
          outcome: "hold_ok",
          expectedLane: null,
          shotLane: null,
          pointsDelta: awarded,
          kind: "hold",
        });
        this.roundActive = false;
        this.lastFeedback = "HOLD_OK";
        this.nextRoundAtMs = nowMs + this.currentGapMs(nowMs);
        return;
      }
      const expectedLane = this.targetSequence[this.completedSteps] ?? this.targetSequence[0];
      if (expectedLane) {
        this.turns.push({
          roundNumber: this.roundNumber,
          stage: this.roundStage,
          stepIndex: this.completedSteps === 0 ? 1 : 2,
          shiftedCount: this.shiftedCount,
          callerShownAtMs: this.activeAnswerShownAtMs,
          shooterPressedAtMs: null,
          callerReceivedAtMs: null,
          latencyMs: null,
          transportDelayMs: null,
          outcome: "timeout",
          expectedLane,
          shotLane: null,
          pointsDelta: 0,
          kind: this.roundKind,
        });
      }
      this.timeouts += 1;
      this.streak = 0;
      this.roundActive = false;
      this.lastFeedback = "TIMEOUT";
      this.consecutiveNoShotTargetTurns += 1;
      if (this.consecutiveNoShotTargetTurns >= 1) {
        this.noShotLightReminder = true;
      }
      if (this.consecutiveNoShotTargetTurns >= NO_SHOT_REMINDER_THRESHOLD && !this.reminderPauseUsed) {
        this.reminderPauseUsed = true;
        this.status = "reminder_pause";
        this.pausedAtMs = nowMs;
        this.reminderPauseDeadlineMs = nowMs + REMINDER_PAUSE_MS;
        this.targetSequence = [];
        this.nextRoundAtMs = null;
        this.resetLaneVisuals();
        return;
      }
      this.nextRoundAtMs = nowMs + this.currentGapMs(nowMs);
    }
  }

  /**
   * Wakes a match from the 20s no-shot reminder pause.
   * Uses the Shooter's press time against the 20s deadline.
   * The wake key NEVER shoots into the old turn; a fresh turn opens after resuming.
   */
  wakeFromReminderPause(
    pressedAtMs: number,
    receivedAtMs: number,
    shotMatchId?: string
  ): { accepted: boolean; timedOut?: boolean } {
    if (this.status !== "reminder_pause") return { accepted: false };
    if (shotMatchId && shotMatchId !== this.matchId) return { accepted: false };
    if (!Number.isFinite(pressedAtMs)) return { accepted: false };

    if (this.reminderPauseDeadlineMs !== null && pressedAtMs >= this.reminderPauseDeadlineMs) {
      this.finishMatch(receivedAtMs, true);
      return { accepted: false, timedOut: true };
    }

    if (this.pausedAtMs !== null) {
      const pausedDuration = Math.max(0, receivedAtMs - this.pausedAtMs);
      this.matchStartedAtMs += pausedDuration;
      this.matchEndsAtMs += pausedDuration;
    }
    this.pausedAtMs = null;
    this.reminderPauseDeadlineMs = null;
    this.reminderPauseRemainingMs = null;
    this.consecutiveNoShotTargetTurns = 0;
    this.noShotLightReminder = false;
    this.status = "playing";
    this.lastFeedback = "NONE";
    this.roundActive = false;
    this.targetSequence = [];
    this.resetLaneVisuals();
    this.nextRoundAtMs = receivedAtMs + this.currentGapMs(receivedAtMs);
    return { accepted: true };
  }

  handleShooterShot(
    lane: LaneId,
    shooterPressedAtMs: number,
    callerReceivedAtMs: number,
    shotMatchId?: string,
    shotRoundNumber?: number
  ): { accepted: boolean; outcome?: "hit" | "wrong" } {
    if (this.status === "practice") {
      return this.handlePracticeShot(lane, callerReceivedAtMs, shotMatchId, shotRoundNumber);
    }
    if (this.status !== "playing" || !this.roundActive) {
      return { accepted: false };
    }
    if (shotMatchId && shotMatchId !== this.matchId) {
      return { accepted: false };
    }
    if (shotRoundNumber !== undefined && shotRoundNumber !== this.roundNumber) {
      return { accepted: false };
    }

    // Advance any pending shift/timeout up to arrival time before judging
    this.tick(callerReceivedAtMs);
    if (this.status !== "playing" || !this.roundActive) {
      return { accepted: false };
    }
    // Judge the Shooter's own press time, not the arrival time: a press can arrive a few ms late.
    // Drop presses with an invalid time or made before this round started, and never substitute the arrival time.
    if (!Number.isFinite(shooterPressedAtMs) || shooterPressedAtMs < this.roundStartedAtMs) {
      return { accepted: false };
    }
    // Ignore presses in the first 350 ms of each round (late presses from the previous round).
    if (shooterPressedAtMs - this.roundStartedAtMs < ROUND_INPUT_GRACE_MS) {
      return { accepted: false };
    }

    const latencyMs0 = Math.max(0, Math.round(shooterPressedAtMs - this.activeAnswerShownAtMs));
    this.consecutiveNoShotTargetTurns = 0;
    this.noShotLightReminder = false;

    if (this.roundKind === "hold") {
      // HOLD round: there is no real target. Any shot is a heavy penalty.
      const prev = this.score;
      this.score = Math.max(0, this.score - CALLOUT_SCORING.HOLD_PENALTY);
      this.streak = 0;
      this.wrongShots += 1;
      this.holdFails += 1;
      this.laneVisuals[lane] = "wrong";
      this.lastLatencyMs = latencyMs0;
      this.turns.push({
        roundNumber: this.roundNumber,
        stage: this.roundStage,
        stepIndex: 1,
        shiftedCount: 0,
        callerShownAtMs: this.activeAnswerShownAtMs,
        shooterPressedAtMs,
        callerReceivedAtMs,
        latencyMs: latencyMs0,
        transportDelayMs: Math.max(0, Math.round(callerReceivedAtMs - shooterPressedAtMs)),
        outcome: "hold_fail",
        expectedLane: null,
        shotLane: lane,
        pointsDelta: this.score - prev,
        kind: "hold",
      });
      this.roundActive = false;
      this.lastFeedback = "HOLD_FAIL";
      this.nextRoundAtMs = callerReceivedAtMs + this.currentGapMs(callerReceivedAtMs);
      return { accepted: true, outcome: "wrong" };
    }

    const expectedLane = this.targetSequence[this.completedSteps];
    if (!expectedLane) {
      return { accepted: false };
    }

    const stepIndex: 1 | 2 = this.completedSteps === 0 ? 1 : 2;

    // Pair rounds: if Shooter already hit #1 and #2 has not unlocked yet, ignore until unlocked
    if (
      this.roundKind === "pair" &&
      stepIndex === 2 &&
      this.secondTargetUnlockAtMs !== null &&
      callerReceivedAtMs < this.secondTargetUnlockAtMs
    ) {
      return { accepted: false };
    }

    // Measure latency from Caller seeing the active answer to Shooter pressing.
    // The press time was validated above; the arrival time is never substituted for it.
    const latencyMs = Math.max(0, Math.round(shooterPressedAtMs - this.activeAnswerShownAtMs));
    const transportDelayMs = Math.max(0, Math.round(callerReceivedAtMs - shooterPressedAtMs));

    // Before the change-of-mind switch, no lane can score or extend the streak.
    const beforeChange =
        this.roundKind === "change" &&
        this.changeSwitchAtMs !== null &&
        shooterPressedAtMs < this.changeSwitchAtMs;
    if (lane === expectedLane && !beforeChange) {
      this.streak += 1;
      if (this.streak > this.longestStreak) {
        this.longestStreak = this.streak;
      }
      const streakLevel = Math.min(this.streak - 1, CALLOUT_SCORING.MAX_STREAK_BONUS_LEVEL);
      let pointsDelta = CALLOUT_SCORING.HIT_BASE + streakLevel * CALLOUT_SCORING.STREAK_STEP;
      const isFinalStep = this.completedSteps + 1 >= this.targetSequence.length;
      if (this.roundKind === "pair" && isFinalStep) {
        pointsDelta += CALLOUT_SCORING.STAGE3_PAIR_BONUS;
      }

      this.score += pointsDelta;
      this.hits += 1;
      this.lastLatencyMs = latencyMs;
      this.laneVisuals[lane] = "hit";

      this.turns.push({
        roundNumber: this.roundNumber,
        stage: this.roundStage,
        stepIndex,
        shiftedCount: this.shiftedCount,
        callerShownAtMs: this.activeAnswerShownAtMs,
        shooterPressedAtMs,
        callerReceivedAtMs,
        latencyMs,
        transportDelayMs,
        outcome: "hit",
        expectedLane,
        shotLane: lane,
        pointsDelta,
        kind: this.roundKind,
      });

      this.completedSteps += 1;
      if (isFinalStep) {
        this.roundActive = false;
        this.lastFeedback = "HIT";
        this.nextRoundAtMs = callerReceivedAtMs + this.currentGapMs(callerReceivedAtMs);
      } else {
        this.lastFeedback = "STEP_1_OK";
        // For step #2 in Stage 3, start measuring latency from when #2 is active
        const unlockMs = this.secondTargetUnlockAtMs ?? callerReceivedAtMs;
        this.activeAnswerShownAtMs = Math.max(callerReceivedAtMs, unlockMs);
        // Temporary anchor: target #2 gets at least PAIR_SECOND_WINDOW_MS from it; the deadline never shrinks.
        this.roundTimeoutAtMs = Math.max(this.roundTimeoutAtMs, this.activeAnswerShownAtMs + PAIR_SECOND_WINDOW_MS);
        this.pairSecondPaintConfirmed = false;
      }
      return { accepted: true, outcome: "hit" };
    }

    // Wrong lane shot: lose points and reset streak, end round immediately.
    // Change-of-mind: shooting the decoy that was called first costs more.
    const shotDecoy = this.roundKind === "change" && this.roundDecoy !== null && lane === this.roundDecoy;
    const prevScore = this.score;
    this.score = Math.max(
      0,
      this.score - (shotDecoy ? CALLOUT_SCORING.CHANGE_DECOY_PENALTY : CALLOUT_SCORING.WRONG_PENALTY)
    );
    const pointsDelta = this.score - prevScore;
    this.streak = 0;
    this.wrongShots += 1;
    this.laneVisuals[lane] = "wrong";

    this.turns.push({
      roundNumber: this.roundNumber,
      stage: this.roundStage,
      stepIndex,
      shiftedCount: this.shiftedCount,
      callerShownAtMs: this.activeAnswerShownAtMs,
      shooterPressedAtMs,
      callerReceivedAtMs,
      latencyMs,
      transportDelayMs,
      outcome: "wrong",
      expectedLane,
      shotLane: lane,
      pointsDelta,
      kind: this.roundKind,
    });

    this.roundActive = false;
    this.lastFeedback = "WRONG";
    this.nextRoundAtMs = callerReceivedAtMs + this.currentGapMs(callerReceivedAtMs);
    return { accepted: true, outcome: "wrong" };
  }

  private handlePracticeShot(
    lane: LaneId,
    callerReceivedAtMs: number,
    shotMatchId?: string,
    shotRoundNumber?: number
  ): { accepted: boolean; outcome?: "hit" | "wrong" } {
    if (!this.roundActive || this.practiceStep === "roles" || this.practiceStep === "done") {
      return { accepted: false };
    }
    if (shotMatchId && shotMatchId !== this.matchId) return { accepted: false };
    if (shotRoundNumber !== undefined && shotRoundNumber !== this.roundNumber) return { accepted: false };
    this.practiceAttempts += 1;
    if (lane === this.practiceTarget) {
      this.practiceCleared += 1;
      this.laneVisuals[lane] = "hit";
      this.roundActive = false;
      this.lastFeedback = "PRACTICE_OK";
      if (this.practiceCleared >= PRACTICE_ROUNDS) {
        this.practiceStep = "done";
        this.beginScoredMatch(callerReceivedAtMs);
        if (this.status === "playing") {
          const delay = 600;
          // Hold the first scored round briefly so the "PRACTICE DONE" flash is visible.
          this.matchStartedAtMs += delay;
          this.matchEndsAtMs += delay;
          this.roundActive = false;
          this.roundNumber = 0;
          this.nextRoundAtMs = this.matchStartedAtMs;
          this.targetSequence = [];
          this.resetLaneVisuals();
        }
      } else {
        this.practiceStep = "round2";
        this.nextRoundAtMs = callerReceivedAtMs + 500;
      }
      return { accepted: true, outcome: "hit" };
    }
    // Wrong practice shot: unscored, repeat the same practice round.
    this.laneVisuals[lane] = "wrong";
    this.roundActive = false;
    this.lastFeedback = "PRACTICE_RETRY";
    this.nextRoundAtMs = callerReceivedAtMs + 700;
    // keep the same target on retry
    return { accepted: true, outcome: "wrong" };
  }

  getStageForTime(nowMs: number): CalloutStage {
    if (this.status === "waiting") return 1;
    const elapsedSec = Math.max(0, (nowMs - this.matchStartedAtMs) / 1000);
    if (elapsedSec < this.config.stage1EndSec) return 1;
    if (elapsedSec < this.config.stage2EndSec) return 2;
    return 3;
  }

  getTimeLeftMs(nowMs: number): number {
    if (this.status === "waiting" || this.status === "practice" || this.status === "countdown") {
      return this.config.matchDurationSec * 1000;
    }
    if (this.status === "playing" && nowMs < this.matchStartedAtMs) return this.config.matchDurationSec * 1000;
    if (this.status === "finished") return 0;
    if ((this.status === "disconnected" || this.status === "reminder_pause") && this.pausedAtMs !== null) {
      return Math.max(0, this.matchEndsAtMs - this.pausedAtMs);
    }
    return Math.max(0, this.matchEndsAtMs - nowMs);
  }

  private countdownValueFor(nowMs: number): 3 | 2 | 1 | null {
    if (this.status !== "countdown" || this.countdownEndsAtMs === null) return null;
    const remMs = Math.max(1, this.countdownEndsAtMs - nowMs);
    const sec = Math.ceil(remMs / 1000);
    return sec >= 3 ? 3 : sec === 2 ? 2 : 1;
  }

  private reminderPauseRemainingSecFor(nowMs: number): number | null {
    if (this.status !== "reminder_pause" || this.reminderPauseDeadlineMs === null) return null;
    const remMs = Math.max(0, this.reminderPauseDeadlineMs - nowMs);
    return Math.ceil(remMs / 1000);
  }

  /**
   * Returns STRICTLY PUBLIC state for Screen 1 (Shooter).
   * Zero secret target data is ever included.
   */
  getShooterSnapshot(nowMs: number): ShooterPublicState {
    const totalShots = this.hits + this.wrongShots;
    const wrongShotRatePct = totalShots > 0 ? Math.round((this.wrongShots / totalShots) * 1000) / 10 : 0;
    const inPractice = this.status === "practice";
    const stage = this.roundActive && !inPractice ? this.roundStage : this.getStageForTime(nowMs);
    const lanes: ShooterPublicLane[] = this.positionLanes.map((lane) => ({
      lane,
      shape: LANE_SHAPES[lane],
      active: this.roundActive && (this.status === "playing" || inPractice),
      visualState: this.laneVisuals[lane],
      hidden: !inPractice && this.roundActive && this.hiddenLane === lane,
    }));

    let autoResetRemainingSec: number | null = null;
    if (this.status === "finished" && this.config.autoResetSec > 0 && this.finishedAtMs !== null) {
      const remMs = Math.max(0, this.config.autoResetSec * 1000 - (nowMs - this.finishedAtMs));
      autoResetRemainingSec = Math.ceil(remMs / 1000);
    }

    return {
      matchId: this.matchId,
      status: this.status,
      peerConnected: this.peerConnected,
      pairName: this.pairName,
      timeLeftMs: this.getTimeLeftMs(nowMs),
      matchDurationMs: this.config.matchDurationSec * 1000,
      stage,
      stageTitle: stageTitleFor(stage),
      roundNumber: this.roundNumber,
      roundActive: this.roundActive && (this.status === "playing" || inPractice),
      requiredSteps: this.roundKind === "pair" && !inPractice && this.completedSteps >= 1 ? 2 : 1,
      completedSteps: this.completedSteps,
      lanes,
      score: this.score,
      streak: this.streak,
      longestStreak: this.longestStreak,
      hits: this.hits,
      wrongShots: this.wrongShots,
      wrongShotRatePct,
      lastFeedback: this.lastFeedback,
      disconnectReason: this.disconnectReason,
      practice: this.practicePublic(),
      lastCallToShotMs: this.lastLatencyMs,
      finalStretchLabel: this.finalStretchLabel(nowMs),
      paceLevel: this.status === "playing" ? this.paceLevel(nowMs) : 1,
      countdownValue: this.countdownValueFor(nowMs),
      noShotLightReminder: this.status === "playing" && this.noShotLightReminder,
      reminderPauseRemainingSec: this.reminderPauseRemainingSecFor(nowMs),
      summary: this.summary
        ? {
            tier: this.summary.tier,
            finalVariants: this.summary.finalVariants,
            holdOk: this.summary.holdOk,
            holdFails: this.summary.holdFails,
            recordable: this.summary.recordable,
            endedByNoShotTimeout: this.summary.endedByNoShotTimeout,
            pairName: this.summary.pairName,
            score: this.summary.score,
            hits: this.summary.hits,
            wrongShots: this.summary.wrongShots,
            wrongShotRatePct: this.summary.wrongShotRatePct,
            longestStreak: this.summary.longestStreak,
            medianLatencyMs: this.summary.latencyAllHits.medianMs,
            p90LatencyMs: this.summary.latencyAllHits.p90Ms,
            meanLatencyMs: this.summary.latencyAllHits.meanMs,
            autoResetRemainingSec,
          }
        : null,
    };
  }

  /**
   * Returns full Screen 2 (Caller) state with secret target highlights and live latency metrics.
   */
  getCallerSnapshot(nowMs: number): CallerState {
    const totalShots = this.hits + this.wrongShots;
    const wrongShotRatePct = totalShots > 0 ? Math.round((this.wrongShots / totalShots) * 1000) / 10 : 0;
    const stage = this.roundActive ? this.roundStage : this.getStageForTime(nowMs);
    const callerPractice = this.status === "practice";
    const secondVisible =
      this.roundKind === "pair" &&
      !callerPractice &&
      this.targetSequence.length === 2 &&
      (this.secondTargetUnlockAtMs === null || nowMs >= this.secondTargetUnlockAtMs);

    const firstLane = this.targetSequence[0] ?? null;
    const secondLane = this.targetSequence[1] ?? null;
    const currentTargetLane =
      this.roundActive && this.status === "playing"
        ? this.callerShownLane()
        : this.roundActive && callerPractice
          ? this.practiceTarget
          : null;

    const lanes: CallerLaneView[] = this.positionLanes.map((lane) => {
      let orderBadge: 1 | 2 | null = null;
      let isCurrentTarget = false;
      let isUpcomingTarget = false;
      let isCleared = false;

      if (this.roundActive && callerPractice) {
        if (lane === this.practiceTarget) {
          orderBadge = 1;
          isCurrentTarget = true;
        }
      } else if (this.roundActive && this.status === "playing" && this.roundKind !== "hold") {
        if (this.roundKind === "change" && !this.changeSwitched) {
          if (lane === this.roundDecoy) {
            orderBadge = 1;
            isCurrentTarget = true;
          }
        } else if (lane === firstLane) {
          orderBadge = 1;
          isCleared = this.completedSteps >= 1;
          isCurrentTarget = this.completedSteps === 0;
        } else if (this.roundKind === "pair" && lane === secondLane) {
          if (secondVisible) {
            orderBadge = 2;
            isCleared = this.completedSteps >= 2;
            isCurrentTarget = this.completedSteps === 1;
          } else {
            isUpcomingTarget = true;
          }
        }
      }

      return {
        lane,
        shape: LANE_SHAPES[lane],
        orderBadge,
        isCurrentTarget,
        isUpcomingTarget,
        isCleared,
      };
    });

    return {
      matchId: this.matchId,
      status: this.status,
      peerConnected: this.peerConnected,
      pairName: this.pairName,
      timeLeftMs: this.getTimeLeftMs(nowMs),
      matchDurationMs: this.config.matchDurationSec * 1000,
      stage,
      stageTitle: stageTitleFor(stage),
      roundNumber: this.roundNumber,
      roundActive: this.roundActive && this.status === "playing",
      shiftedCount: this.shiftedCount,
      previousLane: this.previousLane,
      currentTargetLane,
      secondTargetLane: secondVisible ? secondLane : null,
      secondTargetVisible: secondVisible,
      lanes,
      score: this.score,
      streak: this.streak,
      longestStreak: this.longestStreak,
      hits: this.hits,
      wrongShots: this.wrongShots,
      timeouts: this.timeouts,
      wrongShotRatePct,
      lastLatencyMs: this.lastLatencyMs,
      liveLatencyStats: computeTurnLatencyStats(this.turns, { outcome: "hit" }),
      lastFeedback: this.lastFeedback,
      disconnectReason: this.disconnectReason,
      summary: this.summary,
      roundKind: callerPractice ? "practice" : this.roundKind,
      holdActive: this.roundActive && this.status === "playing" && this.roundKind === "hold",
      changePending:
        this.roundActive && this.status === "playing" && this.roundKind === "change" && !this.changeSwitched,
      oneWordOnly:
        this.status === "playing" &&
        this.roundStage === 3 &&
        this.plan !== null &&
        this.plan.variants.includes("oneWord"),
      practice: this.practicePublic(),
      seedHex: this.plan && this.status !== "practice" ? this.plan.seedHex : null,
      finalVariants: this.plan ? [...this.plan.variants] : [],
      finalStretchLabel: this.finalStretchLabel(nowMs),
      lastCallToShotMs: this.lastLatencyMs,
      countdownValue: this.countdownValueFor(nowMs),
      noShotLightReminder: this.status === "playing" && this.noShotLightReminder,
      reminderPauseRemainingSec: this.reminderPauseRemainingSecFor(nowMs),
    };
  }

  private practicePublic(): PracticePublicState | null {
    if (this.status !== "practice" && !(this.status === "disconnected" && this.pausedFrom === "practice")) {
      return null;
    }
    const idx = this.practiceStep === "round1" ? 1 : this.practiceStep === "round2" ? 2 : 0;
    return {
      step: this.practiceStep,
      roundIndex: idx as 0 | 1 | 2,
      cleared: this.practiceCleared,
      skipKey: PRACTICE_SKIP_KEY,
      attempts: this.practiceAttempts,
    };
  }

  private finalStretchLabel(nowMs: number): string | null {
    if (!this.plan || this.status !== "playing") return null;
    if (this.getStageForTime(nowMs) !== 3) return null;
    return this.plan.variants.map((v: FinalVariant) => VARIANT_LABELS[v]).join(" + ");
  }

  private phaseForTime(nowMs: number): PlanPhase {
    const stage = this.getStageForTime(nowMs);
    return stage === 1 ? "opening" : stage === 2 ? "middle" : "final";
  }

  private elapsedFraction(nowMs: number): number {
    const dur = this.config.matchDurationSec * 1000;
    return dur > 0 ? Math.max(0, Math.min(1, (nowMs - this.matchStartedAtMs) / dur)) : 0;
  }

  private currentGapMs(nowMs: number): number {
    return lerp(PACE.gapStartMs, PACE.gapEndMs, this.elapsedFraction(nowMs));
  }

  paceLevel(nowMs: number): number {
    return 1 + Math.min(4, Math.floor(this.elapsedFraction(nowMs) * 5));
  }

  private startNextRound(nowMs: number): void {
    this.roundNumber += 1;
    this.roundStage = this.getStageForTime(nowMs);
    this.nextRoundAtMs = null;
    this.roundStartedAtMs = nowMs;
    this.roundActive = true;
    this.completedSteps = 0;
    this.previousLane = null;
    this.shiftedCount = 0;
    this.activeAnswerShownAtMs = nowMs;
    this.pairSecondPaintConfirmed = false;
    this.resetLaneVisuals();
    this.changeSwitched = false;
    this.changeSwitchAtMs = null;

    if (!this.plan) {
      this.plan = buildMatchPlan(this.fixedSeed ?? freshSeed());
    }
    // The first five rounds always come from the opening stream.
    const phase = this.roundNumber <= 5 ? "opening" : this.phaseForTime(nowMs);
    const stream = this.plan.streams[phase];
    const planned: PlannedRound = stream[this.phaseCursor[phase] % stream.length];
    this.phaseCursor[phase] += 1;

    this.roundKind = planned.kind;
    this.roundDecoy = planned.decoyFirst;
    this.positionLanes = [...planned.order];
    this.hiddenLane = planned.hidden;
    const f = this.elapsedFraction(nowMs);

    if (planned.kind === "hold") {
      this.targetSequence = [];
      this.secondTargetUnlockAtMs = null;
      this.roundTimeoutAtMs = nowMs + lerp(PACE.holdTimeoutStartMs, PACE.holdTimeoutEndMs, f);
      return;
    }
    this.roundTimeoutAtMs = nowMs + lerp(PACE.timeoutStartMs, PACE.timeoutEndMs, f);
    if (planned.kind === "pair") {
      this.targetSequence = [...planned.targets];
      this.secondTargetUnlockAtMs = nowMs + Math.min(this.config.targetSpacingMs, 300);
    } else if (planned.kind === "change") {
      this.changeRounds += 1;
      this.targetSequence = [...planned.targets];
      this.previousLane = planned.decoyFirst;
      this.changeSwitchAtMs = nowMs + CHANGE_OF_MIND_SWITCH_MS;
      this.secondTargetUnlockAtMs = null;
    } else {
      this.targetSequence = [...planned.targets];
      this.secondTargetUnlockAtMs = null;
    }
  }

  /** Lane currently shown to the Caller as the real target (decoy before a change-of-mind switch). */
  private callerShownLane(): LaneId | null {
    if (this.roundKind === "hold") return null;
    if (this.roundKind === "change" && !this.changeSwitched) return this.roundDecoy;
    return this.targetSequence[this.completedSteps] ?? null;
  }

  private finishMatch(nowMs: number, endedByNoShotTimeout = false): void {
    this.status = "finished";
    this.roundActive = false;
    this.finishedAtMs = nowMs;
    this.targetSequence = [];
    this.secondTargetUnlockAtMs = null;
    this.nextRoundAtMs = null;
    this.reminderPauseDeadlineMs = null;
    this.reminderPauseRemainingMs = null;
    this.countdownEndsAtMs = null;
    this.countdownRemainingMs = null;
    this.noShotLightReminder = false;
    this.resetLaneVisuals();

    if (this.hits === 0 || endedByNoShotTimeout) {
      this.score = 0;
    }
    const recordable = this.hits > 0 && !endedByNoShotTimeout;

    const totalShots = this.hits + this.wrongShots;
    const wrongShotRatePct = totalShots > 0 ? Math.round((this.wrongShots / totalShots) * 1000) / 10 : 0;
    const accuracyPct = totalShots > 0 ? Math.round((this.hits / totalShots) * 1000) / 10 : 0;

    this.summary = {
      matchId: this.matchId,
      pairName: this.pairName,
      startedAt: this.matchStartedIso,
      finishedAt: new Date(nowMs).toISOString(),
      config: this.getConfig(),
      score: this.score,
      recordable,
      endedByNoShotTimeout,
      hits: this.hits,
      wrongShots: this.wrongShots,
      timeouts: this.timeouts,
      totalShots,
      wrongShotRatePct,
      accuracyPct,
      longestStreak: this.longestStreak,
      roundsPlayed: this.roundNumber,
      latencyAllHits: computeTurnLatencyStats(this.turns, { outcome: "hit" }),
      latencyByStage: {
        1: computeTurnLatencyStats(this.turns, { stage: 1, outcome: "hit" }),
        2: computeTurnLatencyStats(this.turns, { stage: 2, outcome: "hit" }),
        3: computeTurnLatencyStats(this.turns, { stage: 3, outcome: "hit" }),
      },
      turns: [...this.turns],
      seed: this.plan ? this.plan.seedHex : undefined,
      finalVariants: this.plan ? [...this.plan.variants] : undefined,
      tier: tierForScore(this.score),
      holdOk: this.holdOk,
      holdFails: this.holdFails,
      changeRounds: this.changeRounds,
    };
  }

  private pickRandomTargetLane(exclude?: LaneId): LaneId {
    const pool = exclude ? LANES.filter((l) => l !== exclude) : LANES;
    const raw = this.rng();
    const clamped = Number.isFinite(raw) ? Math.max(0, Math.min(0.999999999, raw)) : 0;
    const idx = Math.floor(clamped * pool.length);
    return pool[idx];
  }

  private resetLaneVisuals(): void {
    this.laneVisuals = {
      A: "idle",
      B: "idle",
      C: "idle",
      D: "idle",
    };
  }
}
