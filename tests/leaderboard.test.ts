import { beforeEach, describe, expect, it } from "vitest";
import { BoothSyncStore, exportLeaderboardCsv, sanitizeCallsign } from "../src/game/leaderboard";
import { buildSessionTelemetry } from "../src/game/scoring";

describe("offline booth leaderboard & CSV export", () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it("sanitizes fan callsigns safely", () => {
    expect(sanitizeCallsign("  c9_nova!! ")).toBe("C9_NOVA");
    expect(sanitizeCallsign("   ")).toBe("C9 FAN");
    expect(sanitizeCallsign("SUPERLONGPLAYERNAME12345")).toHaveLength(14);
  });

  it("saves, ranks, persists, and exports booth scores offline", () => {
    const store = new BoothSyncStore();
    const run1 = buildSessionTelemetry({
      mode: "blitz",
      score: 9400,
      hits: 32,
      bullseyes: 10,
      misses: 3,
      decoysAvoided: 4,
      decoysHit: 0,
      reactionSamplesMs: [280, 300],
      peakCombo: 14,
      durationSec: 45,
    });
    const run2 = buildSessionTelemetry({
      mode: "blitz",
      score: 14800,
      hits: 46,
      bullseyes: 15,
      misses: 2,
      decoysAvoided: 5,
      decoysHit: 0,
      reactionSamplesMs: [215, 225],
      peakCombo: 22,
      durationSec: 45,
    });

    const res1 = store.saveScore("ALPHA", run1);
    const res2 = store.saveScore("JET_PRO", run2);

    expect(res1.isNewRecord).toBe(true);
    expect(res2.isNewRecord).toBe(true);
    expect(res2.rankPosition).toBe(1);

    const board = store.getEntries("blitz");
    expect(board).toHaveLength(2);
    expect(board[0].callsign).toBe("JET_PRO");
    expect(board[1].callsign).toBe("ALPHA");

    const stats = store.getStats();
    expect(stats.totalRunsCompleted).toBe(2);
    expect(stats.fastestReactionMs).toBe(215);
    expect(stats.dailyHighScore).toBe(14800);

    const csv = exportLeaderboardCsv(board);
    expect(csv).toContain("Rank,Callsign,Mode,Score");
    expect(csv).toContain('"JET_PRO",blitz,14800');

    store.clearLeaderboard();
    expect(store.getEntries()).toHaveLength(0);
    store.close();
  });
});
