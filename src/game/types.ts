export type GameMode = "blitz" | "reaction";

export type GameState = "idle" | "playing" | "gameover";

export type TargetKind = "sky_orb" | "clutch_core" | "tracker_drone" | "decoy_trap" | "reaction_node";

export interface PhaseInfo {
  index: 1 | 2 | 3;
  name: string;
  subtitle: string;
  accentColor: string;
}

export interface Target {
  id: number;
  kind: TargetKind;
  x: number;
  y: number;
  vx: number;
  vy: number;
  baseRadius: number;
  radius: number;
  spawnTime: number;
  lifetimeMs: number;
  points: number;
  pulseOffset: number;
}

export interface Particle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  radius: number;
  color: string;
  alpha: number;
  decay: number;
}

export interface FloatingText {
  x: number;
  y: number;
  vy: number;
  text: string;
  subtext?: string;
  color: string;
  alpha: number;
  scale: number;
}

export interface HitRing {
  x: number;
  y: number;
  radius: number;
  maxRadius: number;
  color: string;
  alpha: number;
}

export type RankTier = "IRON" | "PLATINUM" | "DIAMOND" | "IMMORTAL" | "RADIANT SKY";

export interface RankBadge {
  tier: RankTier;
  color: string;
  archetype: string;
  summary: string;
}

export interface SessionTelemetry {
  mode: GameMode;
  score: number;
  hits: number;
  bullseyes: number;
  misses: number;
  decoysAvoided: number;
  decoysHit: number;
  totalShots: number;
  accuracyPct: number;
  triggerDisciplinePct: number;
  avgReactionMs: number;
  bestReactionMs: number;
  reactionSamplesMs: number[];
  peakCombo: number;
  targetsPerSecond: number;
  durationSec: number;
  rank: RankBadge;
}

export interface LeaderboardEntry {
  id: string;
  callsign: string;
  mode: GameMode;
  score: number;
  accuracyPct: number;
  avgReactionMs: number;
  bestReactionMs: number;
  peakCombo: number;
  rankTier: RankTier;
  archetype: string;
  createdAt: string;
}

export interface LiveBoothStatus {
  state: GameState;
  mode: GameMode;
  callsign: string;
  score: number;
  combo: number;
  multiplier: number;
  timeLeftSec: number;
  phaseName: string;
  roundInfo?: string;
  updatedAt: number;
}

export interface BoothSettings {
  soundEnabled: boolean;
  autoResetSec: 0 | 15 | 30;
  boothName: string;
}

export interface BoothStats {
  totalRunsCompleted: number;
  fastestReactionMs: number | null;
  dailyHighScore: number;
}
