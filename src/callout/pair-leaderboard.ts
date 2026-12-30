import type { CalloutMatchSummary, PairLeaderboardEntry } from "./types";

const PAIR_BOARD_KEY = "skyblitz_callout_pair_leaderboard_v1";
const SESSION_LOG_KEY = "skyblitz_callout_session_matches_v1";

export function loadPairLeaderboard(): PairLeaderboardEntry[] {
  try {
    const raw = localStorage.getItem(PAIR_BOARD_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as PairLeaderboardEntry[]) : [];
  } catch {
    return [];
  }
}

export function savePairResult(summary: CalloutMatchSummary): PairLeaderboardEntry[] {
  const entries = loadPairLeaderboard();
  const next: PairLeaderboardEntry = {
    id: summary.matchId,
    pairName: summary.pairName,
    score: summary.score,
    medianLatencyMs: summary.latencyAllHits.medianMs,
    p90LatencyMs: summary.latencyAllHits.p90Ms,
    wrongShotRatePct: summary.wrongShotRatePct,
    longestStreak: summary.longestStreak,
    laneChangeCadenceMs: summary.config.laneChangeCadenceMs,
    targetSpacingMs: summary.config.targetSpacingMs,
    createdAt: summary.finishedAt,
    seed: summary.seed,
    tier: summary.tier,
  };

  entries.push(next);
  entries.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    const aMed = a.medianLatencyMs ?? Number.MAX_SAFE_INTEGER;
    const bMed = b.medianLatencyMs ?? Number.MAX_SAFE_INTEGER;
    return aMed - bMed;
  });

  const top = entries.slice(0, 20);
  try {
    localStorage.setItem(PAIR_BOARD_KEY, JSON.stringify(top));
  } catch {
    // ignore storage errors
  }
  return top;
}

export function loadSessionMatches(): CalloutMatchSummary[] {
  try {
    const raw = localStorage.getItem(SESSION_LOG_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as CalloutMatchSummary[]) : [];
  } catch {
    return [];
  }
}

export function appendSessionMatch(summary: CalloutMatchSummary): CalloutMatchSummary[] {
  const list = loadSessionMatches();
  list.push(summary);
  const capped = list.slice(-50);
  try {
    localStorage.setItem(SESSION_LOG_KEY, JSON.stringify(capped));
  } catch {
    // ignore storage errors
  }
  return capped;
}

export function clearSessionMatches(): void {
  try {
    localStorage.removeItem(SESSION_LOG_KEY);
  } catch {
    // ignore
  }
}
