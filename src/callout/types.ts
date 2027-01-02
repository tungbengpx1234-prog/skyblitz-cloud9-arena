export type LaneId = "A" | "B" | "C" | "D";

export const LANES: readonly LaneId[] = ["A", "B", "C", "D"] as const;

/** Visible shape names shown on both screens (internal lane ids A–D stay unchanged). */
export type ShapeName = "MOON" | "BOLT" | "FISH" | "KEY";

/** Default (Stage 1 & 2) mapping of lane id -> shape, identical on Caller and Shooter. */
export const LANE_SHAPES: Readonly<Record<LaneId, ShapeName>> = {
  A: "MOON",
  B: "BOLT",
  C: "FISH",
  D: "KEY",
} as const;

export type CalloutStage = 1 | 2 | 3;

export type CalloutStatus = "waiting" | "practice" | "countdown" | "playing" | "reminder_pause" | "disconnected" | "finished";

export interface CalloutConfig {
  matchDurationSec: number;
  stage1EndSec: number;
  stage2EndSec: number;
  /** Stage 2: how often (ms) the real target shifts to another lane. */
  laneChangeCadenceMs: number;
  /** Stage 3: spacing (ms) between target #1 and target #2 activation/reveal. */
  targetSpacingMs: number;
  /** Maximum time (ms) before an unanswered round times out and advances. */
  roundTimeoutMs: number;
  /** Brief pause (ms) between rounds. */
  interRoundGapMs: number;
  /** Peer heartbeat interval (ms). */
  heartbeatIntervalMs: number;
  /** Peer disconnect threshold (ms) without a heartbeat. */
  connectionTimeoutMs: number;
  /** Auto-reset countdown (seconds) after match end; 0 disables auto-reset. */
  autoResetSec: number;
}

export type TurnOutcome = "hit" | "wrong" | "timeout" | "hold_ok" | "hold_fail";

/** Match, round and step captured by the Caller when a paint confirmation is scheduled. */
export interface CallerPaintRef {
  matchId: string;
  roundNumber: number;
  stepIndex: 1 | 2;
}

export interface LatencyTurnRecord {
  roundNumber: number;
  stage: CalloutStage;
  stepIndex: 1 | 2;
  shiftedCount: number;
  /** Epoch ms when Caller rendered the active answer (or latest shifted answer). */
  callerShownAtMs: number;
  /** Epoch ms when Shooter pressed the lane (null on timeout). */
  shooterPressedAtMs: number | null;
  /** Epoch ms when Caller received the shot (null on timeout). */
  callerReceivedAtMs: number | null;
  /** Reaction latency in ms from Caller seeing answer to Shooter pressing (null on timeout). */
  latencyMs: number | null;
  /** Local sync transport delay in ms (null on timeout). */
  transportDelayMs: number | null;
  outcome: TurnOutcome;
  /** Real target; null on HOLD rounds (no real target). */
  expectedLane: LaneId | null;
  shotLane: LaneId | null;
  pointsDelta: number;
  /** Round kind (added in the discipline rework; absent in older exports). */
  kind?: string;
}

export interface LatencyStats {
  sampleCount: number;
  minMs: number | null;
  meanMs: number | null;
  medianMs: number | null;
  p90Ms: number | null;
  maxMs: number | null;
}

export interface CalloutMatchSummary {
  matchId: string;
  pairName: string;
  startedAt: string;
  finishedAt: string;
  config: CalloutConfig;
  score: number;
  hits: number;
  wrongShots: number;
  timeouts: number;
  totalShots: number;
  wrongShotRatePct: number;
  accuracyPct: number;
  longestStreak: number;
  roundsPlayed: number;
  latencyAllHits: LatencyStats;
  latencyByStage: Record<CalloutStage, LatencyStats>;
  turns: LatencyTurnRecord[];
  /** Match seed (hex) that generated the round order. */
  seed?: string;
  finalVariants?: string[];
  tier?: PairTier;
  holdOk?: number;
  holdFails?: number;
  changeRounds?: number;
  /** False when the match had 0 hits or ended from the 20s no-shot reminder timeout (never saved to leaderboard). */
  recordable?: boolean;
  endedByNoShotTimeout?: boolean;
}

export type PairTier = "ROOKIE" | "BRONZE" | "SILVER" | "GOLD" | "ACE";

export type PracticeStep = "roles" | "round1" | "round2" | "done";

/** Practice state, identical on both screens; never carries an answer. */
export interface PracticePublicState {
  step: PracticeStep;
  /** 1 or 2 while a practice round is shown. */
  roundIndex: 0 | 1 | 2;
  cleared: number;
  skipKey: "S";
  attempts: number;
}

export type ShooterLaneVisualState = "idle" | "hit" | "wrong";

export interface ShooterPublicLane {
  lane: LaneId;
  /** Shape drawn at this position this round (swapped between rounds in Stage 3). */
  shape: ShapeName;
  active: boolean;
  visualState: ShooterLaneVisualState;
  /** Hidden-shape variant: the drawing is covered; the key position still works. */
  hidden?: boolean;
}

/**
 * STRICT PUBLIC SNAPSHOT FOR SCREEN 1 (SHOOTER).
 * Must NEVER contain real target lane IDs, answer sequences, or any field
 * that distinguishes the real target from the 3 decoy targets.
 */
export interface ShooterPublicState {
  matchId: string;
  status: CalloutStatus;
  peerConnected: boolean;
  pairName: string;
  timeLeftMs: number;
  matchDurationMs: number;
  stage: CalloutStage;
  stageTitle: string;
  roundNumber: number;
  roundActive: boolean;
  /** Increments every time Stage 2 shifts so all 4 blocks flash identically. */
  requiredSteps: 1 | 2;
  completedSteps: number;
  lanes: readonly ShooterPublicLane[];
  score: number;
  streak: number;
  longestStreak: number;
  hits: number;
  wrongShots: number;
  wrongShotRatePct: number;
  lastFeedback:
    | "NONE"
    | "HIT"
    | "STEP_1_OK"
    | "WRONG"
    | "TIMEOUT"
    | "PAUSED"
    | "HOLD_OK"
    | "HOLD_FAIL"
    | "PRACTICE_OK"
    | "PRACTICE_RETRY";
  disconnectReason: string | null;
  summary: ShooterPublicSummary | null;
  practice: PracticePublicState | null;
  /** Call-to-shot time of the latest shot, shown on both screens after each shot. */
  lastCallToShotMs: number | null;
  /** Final-stretch banner text (variant names only, never an answer). */
  finalStretchLabel: string | null;
  paceLevel: number;
  countdownValue: 3 | 2 | 1 | null;
  noShotLightReminder: boolean;
  reminderPauseRemainingSec: number | null;
}

export interface ShooterPublicSummary {
  pairName: string;
  score: number;
  hits: number;
  wrongShots: number;
  wrongShotRatePct: number;
  longestStreak: number;
  medianLatencyMs: number | null;
  p90LatencyMs: number | null;
  meanLatencyMs: number | null;
  autoResetRemainingSec: number | null;
  seed?: string;
  tier?: PairTier;
  finalVariants?: string[];
  holdOk?: number;
  holdFails?: number;
  recordable?: boolean;
  endedByNoShotTimeout?: boolean;
}

export interface CallerLaneView {
  lane: LaneId;
  /** Same shape the Shooter sees at this position. */
  shape: ShapeName;
  /** null if decoy, 1 if active/first target, 2 if second target in Stage 3. */
  orderBadge: 1 | 2 | null;
  /** true when this lane is the CURRENT lane Shooter must hit right now. */
  isCurrentTarget: boolean;
  /** true in Stage 3 when target #2 is scheduled but waiting for targetSpacingMs. */
  isUpcomingTarget: boolean;
  /** true if already hit in this round. */
  isCleared: boolean;
}

export interface CallerState {
  matchId: string;
  status: CalloutStatus;
  peerConnected: boolean;
  pairName: string;
  timeLeftMs: number;
  matchDurationMs: number;
  stage: CalloutStage;
  stageTitle: string;
  roundNumber: number;
  roundActive: boolean;
  shiftedCount: number;
  previousLane: LaneId | null;
  currentTargetLane: LaneId | null;
  roundKind: string;
  holdActive: boolean;
  changePending: boolean;
  oneWordOnly: boolean;
  practice: PracticePublicState | null;
  seedHex: string | null;
  finalVariants: string[];
  finalStretchLabel: string | null;
  lastCallToShotMs: number | null;
  secondTargetLane: LaneId | null;
  secondTargetVisible: boolean;
  lanes: readonly CallerLaneView[];
  score: number;
  streak: number;
  longestStreak: number;
  hits: number;
  wrongShots: number;
  timeouts: number;
  wrongShotRatePct: number;
  lastLatencyMs: number | null;
  liveLatencyStats: LatencyStats;
  lastFeedback: ShooterPublicState["lastFeedback"];
  disconnectReason: string | null;
  summary: CalloutMatchSummary | null;
  countdownValue: 3 | 2 | 1 | null;
  noShotLightReminder: boolean;
  reminderPauseRemainingSec: number | null;
}

export interface PairLeaderboardEntry {
  id: string;
  pairName: string;
  score: number;
  medianLatencyMs: number | null;
  p90LatencyMs: number | null;
  wrongShotRatePct: number;
  longestStreak: number;
  laneChangeCadenceMs: number;
  targetSpacingMs: number;
  createdAt: string;
  seed?: string;
  tier?: string;
}

export type SyncRole = "caller" | "shooter";

/** msgId is stamped by the sender; receivers ignore a msgId they already processed. */
interface SyncMessageMeta {
  msgId?: string;
}

export type CalloutSyncMessage = SyncMessageMeta &
  (
    | { type: "HEARTBEAT"; room: string; role: SyncRole; sentAtMs: number }
    | { type: "PEER_CLOSED"; room: string; role: SyncRole; sentAtMs: number }
    | { type: "SHOOTER_STATE"; room: string; state: ShooterPublicState; sentAtMs: number }
    | {
        type: "PRACTICE_SKIP";
        room: string;
        sentAtMs: number;
      }
    | {
        type: "REMINDER_WAKE";
        room: string;
        matchId: string;
        pressedAtMs: number;
        sentAtMs: number;
      }
    | {
        type: "SHOOTER_SHOT";
        room: string;
        matchId: string;
        roundNumber: number;
        lane: LaneId;
        shooterPressedAtMs: number;
      }
  );
