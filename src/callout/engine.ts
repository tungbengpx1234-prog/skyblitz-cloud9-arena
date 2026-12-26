import { DEFAULT_CALLOUT_CONFIG, normalizeCalloutConfig } from "./config";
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
  type LaneId,
  type LatencyTurnRecord,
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
} as const;

export interface CalloutEngineOptions {
  config?: Partial<CalloutConfig>;
  rng?: () => number;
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
  if (stage === 1) return "STAGE 1 · CALL THE LANE";
  if (stage === 2) return "STAGE 2 · MID-ROUND LANE SHIFT";
  return "STAGE 3 · TWO TARGETS IN ORDER";
}

function makeMatchId(nowMs: number, rng: () => number): string {
  const rand = Math.floor(rng() * 1e6)
    .toString(36)
    .padStart(4, "0");
  return `callout-${nowMs.toString(36)}-${rand}`;
}

export class CalloutEngine {
  private config: CalloutConfig;
  private rng: () => number;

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
  private roundTimeoutAtMs = 0;
  private nextRoundAtMs: number | null = null;

  // Secret authoritative round state (NEVER exposed in getShooterSnapshot)
  private targetSequence: LaneId[] = [];
  private completedSteps = 0;
  private previousLane: LaneId | null = null;
  private shiftedCount = 0;
  private nextShiftAtMs: number | null = null;
  private secondTargetUnlockAtMs: number | null = null;
  private activeAnswerShownAtMs = 0;

  // Public visual state for Shooter (always safe)
  private shiftPulseSeq = 0;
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

  constructor(options?: CalloutEngineOptions) {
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
    if (this.status === "playing") {
      this.status = "disconnected";
      this.pausedAtMs = nowMs;
      this.roundActive = false;
      this.targetSequence = [];
      this.completedSteps = 0;
      this.nextShiftAtMs = null;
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
      if (this.pausedAtMs !== null) {
        const pausedDuration = Math.max(0, nowMs - this.pausedAtMs);
        this.matchStartedAtMs += pausedDuration;
        this.matchEndsAtMs += pausedDuration;
      }
      this.pausedAtMs = null;
      this.disconnectReason = null;
      this.status = "playing";
      this.lastFeedback = "NONE";
      this.nextRoundAtMs = nowMs + this.config.interRoundGapMs;
    } else {
      this.disconnectReason = null;
    }
  }

  startMatch(nowMs: number, pairName?: string): boolean {
    if (!this.peerConnected) {
      this.disconnectReason = "Connect the Shooter screen before starting a match.";
      return false;
    }

    const cleanedPair = (pairName ?? this.pairName).trim().slice(0, 32) || "DUO #1";
    this.pairName = cleanedPair;
    this.matchId = makeMatchId(nowMs, this.rng);
    this.status = "playing";
    this.disconnectReason = null;

    this.matchStartedAtMs = nowMs;
    this.matchStartedIso = new Date(nowMs).toISOString();
    this.pausedAtMs = null;
    this.matchEndsAtMs = nowMs + this.config.matchDurationSec * 1000;
    this.finishedAtMs = null;

    this.roundNumber = 0;
    this.roundActive = false;
    this.roundStage = 1;
    this.targetSequence = [];
    this.completedSteps = 0;
    this.previousLane = null;
    this.shiftedCount = 0;
    this.shiftPulseSeq = 0;
    this.nextShiftAtMs = null;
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

    this.startNextRound(nowMs);
    return true;
  }

  resetToWaiting(): void {
    this.status = "waiting";
    this.roundActive = false;
    this.roundNumber = 0;
    this.targetSequence = [];
    this.completedSteps = 0;
    this.previousLane = null;
    this.shiftedCount = 0;
    this.nextShiftAtMs = null;
    this.secondTargetUnlockAtMs = null;
    this.nextRoundAtMs = null;
    this.pausedAtMs = null;
    this.finishedAtMs = null;
    this.summary = null;
    this.lastFeedback = "NONE";
    this.resetLaneVisuals();
  }

  /**
   * Called by the Caller UI right after it paints the newly revealed answer
   * so latency measures real visual-presentation-to-click time.
   */
  markCallerAnswerPainted(shownAtMs: number): void {
    if (this.status === "playing" && this.roundActive && shownAtMs >= this.activeAnswerShownAtMs) {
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

    // Stage 2: periodic mid-round lane shift based on laneChangeCadenceMs
    if (this.roundStage === 2 && this.nextShiftAtMs !== null && nowMs >= this.nextShiftAtMs) {
      const current = this.targetSequence[0];
      const nextLane = this.pickRandomTargetLane(current);
      this.previousLane = current;
      this.targetSequence[0] = nextLane;
      this.shiftedCount += 1;
      this.shiftPulseSeq += 1;
      this.activeAnswerShownAtMs = nowMs;
      this.nextShiftAtMs = nowMs + this.config.laneChangeCadenceMs;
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
        });
      }
      this.timeouts += 1;
      this.streak = 0;
      this.roundActive = false;
      this.lastFeedback = "TIMEOUT";
      this.nextRoundAtMs = nowMs + this.config.interRoundGapMs;
    }
  }

  handleShooterShot(
    lane: LaneId,
    shooterPressedAtMs: number,
    callerReceivedAtMs: number,
    shotMatchId?: string,
    shotRoundNumber?: number
  ): { accepted: boolean; outcome?: "hit" | "wrong" } {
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

    const expectedLane = this.targetSequence[this.completedSteps];
    if (!expectedLane) {
      return { accepted: false };
    }

    const stepIndex: 1 | 2 = this.completedSteps === 0 ? 1 : 2;

    // In Stage 3, if Shooter already hit #1 and #2 has not unlocked yet, ignore until unlocked
    if (
      this.roundStage === 3 &&
      stepIndex === 2 &&
      this.secondTargetUnlockAtMs !== null &&
      callerReceivedAtMs < this.secondTargetUnlockAtMs
    ) {
      return { accepted: false };
    }

    // Measure latency from Caller seeing the active answer to Shooter pressing.
    // Fallback to callerReceivedAtMs if clock skew makes shooterPressedAtMs < activeAnswerShownAtMs.
    const effectivePressMs =
      shooterPressedAtMs >= this.activeAnswerShownAtMs ? shooterPressedAtMs : callerReceivedAtMs;
    const latencyMs = Math.max(0, Math.round(effectivePressMs - this.activeAnswerShownAtMs));
    const transportDelayMs = Math.max(0, Math.round(callerReceivedAtMs - shooterPressedAtMs));

    if (lane === expectedLane) {
      this.streak += 1;
      if (this.streak > this.longestStreak) {
        this.longestStreak = this.streak;
      }
      const streakLevel = Math.min(this.streak - 1, CALLOUT_SCORING.MAX_STREAK_BONUS_LEVEL);
      let pointsDelta = CALLOUT_SCORING.HIT_BASE + streakLevel * CALLOUT_SCORING.STREAK_STEP;
      const isFinalStep = this.completedSteps + 1 >= this.targetSequence.length;
      if (this.roundStage === 3 && isFinalStep) {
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
      });

      this.completedSteps += 1;
      if (isFinalStep) {
        this.roundActive = false;
        this.lastFeedback = "HIT";
        this.nextRoundAtMs = callerReceivedAtMs + this.config.interRoundGapMs;
      } else {
        this.lastFeedback = "STEP_1_OK";
        // For step #2 in Stage 3, start measuring latency from when #2 is active
        const unlockMs = this.secondTargetUnlockAtMs ?? callerReceivedAtMs;
        this.activeAnswerShownAtMs = Math.max(callerReceivedAtMs, unlockMs);
      }
      return { accepted: true, outcome: "hit" };
    }

    // Wrong lane shot: lose points and reset streak, end round immediately
    const prevScore = this.score;
    this.score = Math.max(0, this.score - CALLOUT_SCORING.WRONG_PENALTY);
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
    });

    this.roundActive = false;
    this.lastFeedback = "WRONG";
    this.nextRoundAtMs = callerReceivedAtMs + this.config.interRoundGapMs;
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
    if (this.status === "waiting") return this.config.matchDurationSec * 1000;
    if (this.status === "finished") return 0;
    if (this.status === "disconnected" && this.pausedAtMs !== null) {
      return Math.max(0, this.matchEndsAtMs - this.pausedAtMs);
    }
    return Math.max(0, this.matchEndsAtMs - nowMs);
  }

  /**
   * Returns STRICTLY PUBLIC state for Screen 1 (Shooter).
   * Zero secret target data is ever included.
   */
  getShooterSnapshot(nowMs: number): ShooterPublicState {
    const totalShots = this.hits + this.wrongShots;
    const wrongShotRatePct = totalShots > 0 ? Math.round((this.wrongShots / totalShots) * 1000) / 10 : 0;
    const stage = this.roundActive ? this.roundStage : this.getStageForTime(nowMs);
    const lanes: ShooterPublicLane[] = this.positionLanes.map((lane) => ({
      lane,
      shape: LANE_SHAPES[lane],
      active: this.roundActive && this.status === "playing",
      visualState: this.laneVisuals[lane],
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
      roundActive: this.roundActive && this.status === "playing",
      shiftPulseSeq: this.shiftPulseSeq,
      requiredSteps: this.roundStage === 3 ? 2 : 1,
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
      summary: this.summary
        ? {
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
    const secondVisible =
      this.roundStage === 3 &&
      this.targetSequence.length === 2 &&
      (this.secondTargetUnlockAtMs === null || nowMs >= this.secondTargetUnlockAtMs);

    const firstLane = this.targetSequence[0] ?? null;
    const secondLane = this.targetSequence[1] ?? null;
    const currentTargetLane =
      this.roundActive && this.status === "playing"
        ? this.targetSequence[this.completedSteps] ?? null
        : null;

    const lanes: CallerLaneView[] = this.positionLanes.map((lane) => {
      let orderBadge: 1 | 2 | null = null;
      let isCurrentTarget = false;
      let isUpcomingTarget = false;
      let isCleared = false;

      if (this.roundActive && this.status === "playing") {
        if (lane === firstLane) {
          orderBadge = 1;
          isCleared = this.completedSteps >= 1;
          isCurrentTarget = this.completedSteps === 0;
        } else if (this.roundStage === 3 && lane === secondLane) {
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
    };
  }

  private startNextRound(nowMs: number): void {
    this.roundNumber += 1;
    this.roundStage = this.getStageForTime(nowMs);
    this.roundTimeoutAtMs = nowMs + this.config.roundTimeoutMs;
    this.nextRoundAtMs = null;
    this.roundActive = true;
    this.completedSteps = 0;
    this.previousLane = null;
    this.shiftedCount = 0;
    this.activeAnswerShownAtMs = nowMs;
    this.resetLaneVisuals();
    this.positionLanes = this.roundStage === 3 ? this.shuffledLanes() : [...LANES];

    const firstLane = this.pickRandomTargetLane();
    if (this.roundStage === 3) {
      const secondLane = this.pickRandomTargetLane(firstLane);
      this.targetSequence = [firstLane, secondLane];
      this.nextShiftAtMs = null;
      this.secondTargetUnlockAtMs = nowMs + this.config.targetSpacingMs;
    } else if (this.roundStage === 2) {
      this.targetSequence = [firstLane];
      this.nextShiftAtMs = nowMs + this.config.laneChangeCadenceMs;
      this.secondTargetUnlockAtMs = null;
    } else {
      this.targetSequence = [firstLane];
      this.nextShiftAtMs = null;
      this.secondTargetUnlockAtMs = null;
    }
  }

  private finishMatch(nowMs: number): void {
    this.status = "finished";
    this.roundActive = false;
    this.finishedAtMs = nowMs;
    this.targetSequence = [];
    this.nextShiftAtMs = null;
    this.secondTargetUnlockAtMs = null;
    this.nextRoundAtMs = null;
    this.resetLaneVisuals();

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
    };
  }

  private pickRandomTargetLane(exclude?: LaneId): LaneId {
    const pool = exclude ? LANES.filter((l) => l !== exclude) : LANES;
    const raw = this.rng();
    const clamped = Number.isFinite(raw) ? Math.max(0, Math.min(0.999999999, raw)) : 0;
    const idx = Math.floor(clamped * pool.length);
    return pool[idx];
  }

  /** Fisher-Yates shuffle that is guaranteed to differ from the previous round's order. */
  private shuffledLanes(): LaneId[] {
    const prev = this.positionLanes.join("");
    for (let attempt = 0; attempt < 8; attempt++) {
      const arr = [...LANES];
      for (let i = arr.length - 1; i > 0; i--) {
        const raw = this.rng();
        const r = Number.isFinite(raw) ? Math.max(0, Math.min(0.999999999, raw)) : 0;
        const j = Math.floor(r * (i + 1));
        [arr[i], arr[j]] = [arr[j], arr[i]];
      }
      if (arr.join("") !== prev) return arr;
    }
    // rng stuck on a repeat: rotate by one as a deterministic fallback
    return [...this.positionLanes.slice(1), this.positionLanes[0]];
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
