import type {
  BoothSettings,
  BoothStats,
  GameMode,
  LeaderboardEntry,
  LiveBoothStatus,
  SessionTelemetry,
} from "./types";

const ENTRIES_KEY = "skyblitz_c9_entries_v1";
const SETTINGS_KEY = "skyblitz_c9_settings_v1";
const STATS_KEY = "skyblitz_c9_stats_v1";
const LIVE_STATUS_KEY = "skyblitz_c9_live_status_v1";
const CHANNEL_NAME = "skyblitz_cloud9_booth_v1";

export type BoothMessage =
  | { type: "entries_updated"; entries: LeaderboardEntry[]; newRecord?: LeaderboardEntry }
  | { type: "live_status"; status: LiveBoothStatus }
  | { type: "stats_updated"; stats: BoothStats };

export function sanitizeCallsign(raw: string): string {
  const cleaned = raw
    .toUpperCase()
    .replace(/[^A-Z0-9 _-]/g, "")
    .trim()
    .slice(0, 14);
  return cleaned.length > 0 ? cleaned : "C9 FAN";
}

export function sortLeaderboard(entries: LeaderboardEntry[]): LeaderboardEntry[] {
  return [...entries].sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    if (a.avgReactionMs !== b.avgReactionMs) {
      if (a.avgReactionMs === 0) return 1;
      if (b.avgReactionMs === 0) return -1;
      return a.avgReactionMs - b.avgReactionMs;
    }
    return b.accuracyPct - a.accuracyPct;
  });
}

export function exportLeaderboardCsv(entries: LeaderboardEntry[]): string {
  const headers = [
    "Rank",
    "Callsign",
    "Mode",
    "Score",
    "AccuracyPct",
    "AvgReactionMs",
    "BestReactionMs",
    "PeakCombo",
    "RankTier",
    "Archetype",
    "Timestamp",
  ];
  const sorted = sortLeaderboard(entries);
  const rows = sorted.map((e, idx) =>
    [
      idx + 1,
      `"${e.callsign.replace(/"/g, '""')}"`,
      e.mode,
      e.score,
      e.accuracyPct,
      e.avgReactionMs,
      e.bestReactionMs,
      e.peakCombo,
      `"${e.rankTier}"`,
      `"${e.archetype}"`,
      e.createdAt,
    ].join(",")
  );
  return [headers.join(","), ...rows].join("\n");
}

export class BoothSyncStore {
  private channel: BroadcastChannel | null = null;
  private listeners = new Set<(msg: BoothMessage) => void>();

  constructor() {
    if (typeof BroadcastChannel !== "undefined") {
      try {
        this.channel = new BroadcastChannel(CHANNEL_NAME);
        this.channel.onmessage = (event: MessageEvent<BoothMessage>) => {
          this.emitLocal(event.data);
        };
      } catch {
        this.channel = null;
      }
    }

    if (typeof window !== "undefined") {
      window.addEventListener("storage", (ev) => {
        if (ev.key === ENTRIES_KEY) {
          this.emitLocal({ type: "entries_updated", entries: this.getEntries() });
        } else if (ev.key === LIVE_STATUS_KEY) {
          const status = this.getLiveStatus();
          if (status) this.emitLocal({ type: "live_status", status });
        } else if (ev.key === STATS_KEY) {
          this.emitLocal({ type: "stats_updated", stats: this.getStats() });
        }
      });
    }
  }

  private emitLocal(msg: BoothMessage): void {
    for (const listener of this.listeners) {
      listener(msg);
    }
  }

  private broadcast(msg: BoothMessage): void {
    this.emitLocal(msg);
    try {
      this.channel?.postMessage(msg);
    } catch {
      // Ignore closed channel errors
    }
  }

  public subscribe(listener: (msg: BoothMessage) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  public getEntries(mode?: GameMode): LeaderboardEntry[] {
    try {
      const raw = localStorage.getItem(ENTRIES_KEY);
      const parsed: LeaderboardEntry[] = raw ? JSON.parse(raw) : [];
      const filtered = mode ? parsed.filter((e) => e.mode === mode) : parsed;
      return sortLeaderboard(filtered);
    } catch {
      return [];
    }
  }

  public saveScore(
    callsignRaw: string,
    telemetry: SessionTelemetry
  ): { entry: LeaderboardEntry; rankPosition: number; isNewRecord: boolean } {
    const existing = this.getEntries();
    const prevModeTop = this.getEntries(telemetry.mode)[0]?.score ?? 0;

    const entry: LeaderboardEntry = {
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      callsign: sanitizeCallsign(callsignRaw),
      mode: telemetry.mode,
      score: telemetry.score,
      accuracyPct: telemetry.accuracyPct,
      avgReactionMs: telemetry.avgReactionMs,
      bestReactionMs: telemetry.bestReactionMs,
      peakCombo: telemetry.peakCombo,
      rankTier: telemetry.rank.tier,
      archetype: telemetry.rank.archetype,
      createdAt: new Date().toISOString(),
    };

    const nextAll = sortLeaderboard([...existing, entry]).slice(0, 100);
    localStorage.setItem(ENTRIES_KEY, JSON.stringify(nextAll));

    const modeBoard = sortLeaderboard(nextAll.filter((e) => e.mode === telemetry.mode));
    const rankPosition = modeBoard.findIndex((e) => e.id === entry.id) + 1;
    const isNewRecord = entry.score > prevModeTop && entry.score > 0;

    this.recordRunCompleted(telemetry);
    this.broadcast({
      type: "entries_updated",
      entries: nextAll,
      newRecord: isNewRecord ? entry : undefined,
    });

    return { entry, rankPosition, isNewRecord };
  }

  public clearLeaderboard(): void {
    localStorage.setItem(ENTRIES_KEY, JSON.stringify([]));
    localStorage.setItem(
      STATS_KEY,
      JSON.stringify({ totalRunsCompleted: 0, fastestReactionMs: null, dailyHighScore: 0 })
    );
    this.broadcast({ type: "entries_updated", entries: [] });
    this.broadcast({
      type: "stats_updated",
      stats: { totalRunsCompleted: 0, fastestReactionMs: null, dailyHighScore: 0 },
    });
  }

  public getStats(): BoothStats {
    try {
      const raw = localStorage.getItem(STATS_KEY);
      if (raw) return JSON.parse(raw) as BoothStats;
    } catch {
      // ignore
    }
    return { totalRunsCompleted: 0, fastestReactionMs: null, dailyHighScore: 0 };
  }

  public recordRunCompleted(telemetry: SessionTelemetry): BoothStats {
    const current = this.getStats();
    const fastest =
      telemetry.bestReactionMs > 0
        ? current.fastestReactionMs === null
          ? telemetry.bestReactionMs
          : Math.min(current.fastestReactionMs, telemetry.bestReactionMs)
        : current.fastestReactionMs;

    const next: BoothStats = {
      totalRunsCompleted: current.totalRunsCompleted + 1,
      fastestReactionMs: fastest,
      dailyHighScore: Math.max(current.dailyHighScore, telemetry.score),
    };
    localStorage.setItem(STATS_KEY, JSON.stringify(next));
    this.broadcast({ type: "stats_updated", stats: next });
    return next;
  }

  public publishLiveStatus(status: LiveBoothStatus): void {
    try {
      localStorage.setItem(LIVE_STATUS_KEY, JSON.stringify(status));
    } catch {
      // ignore
    }
    this.broadcast({ type: "live_status", status });
  }

  public getLiveStatus(): LiveBoothStatus | null {
    try {
      const raw = localStorage.getItem(LIVE_STATUS_KEY);
      return raw ? (JSON.parse(raw) as LiveBoothStatus) : null;
    } catch {
      return null;
    }
  }

  public getSettings(): BoothSettings {
    try {
      const raw = localStorage.getItem(SETTINGS_KEY);
      if (raw) return JSON.parse(raw) as BoothSettings;
    } catch {
      // ignore
    }
    return {
      soundEnabled: true,
      autoResetSec: 30,
      boothName: "CLOUD9 × JETBRAINS · BOOTH #01",
    };
  }

  public saveSettings(settings: BoothSettings): void {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
  }

  public close(): void {
    try {
      this.channel?.close();
    } catch {
      // ignore
    }
  }
}
