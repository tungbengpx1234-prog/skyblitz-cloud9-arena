import { BoothSyncStore, exportLeaderboardCsv } from "./game/leaderboard";
import type { GameMode, LeaderboardEntry, LiveBoothStatus } from "./game/types";

const store = new BoothSyncStore();

const liveTitle = document.getElementById("live-status-title") as HTMLElement;
const liveSub = document.getElementById("live-status-sub") as HTMLElement;
const liveScore = document.getElementById("live-status-score") as HTMLElement;

const kpiHighScore = document.getElementById("kpi-high-score") as HTMLElement;
const kpiFastestMs = document.getElementById("kpi-fastest-ms") as HTMLElement;
const kpiTotalRuns = document.getElementById("kpi-total-runs") as HTMLElement;

const blitzContainer = document.getElementById("blitz-table-container") as HTMLElement;
const reactionContainer = document.getElementById("reaction-table-container") as HTMLElement;
const exportBtn = document.getElementById("board-export-btn") as HTMLButtonElement;

function renderTable(container: HTMLElement, entries: LeaderboardEntry[], mode: GameMode): void {
  const top10 = entries.filter((e) => e.mode === mode).slice(0, 10);
  if (top10.length === 0) {
    container.innerHTML = `<div class="empty-state">No ${mode === "blitz" ? "Booth Blitz" : "Reaction Duel"} scores recorded yet.<br/>Play on Monitor 1 and watch scores appear here instantly!</div>`;
    return;
  }

  const rows = top10
    .map((e, idx) => {
      const rank = idx + 1;
      const cls = rank <= 3 ? `rank-${rank}` : "";
      const medal = rank === 1 ? "🥇" : rank === 2 ? "🥈" : rank === 3 ? "🥉" : `#${rank}`;
      return `<tr class="${cls}">
        <td>${medal}</td>
        <td>${e.callsign}</td>
        <td>${e.score.toLocaleString()}</td>
        <td>${e.avgReactionMs > 0 ? `${e.avgReactionMs}ms` : "--"}</td>
        <td>${e.accuracyPct}%</td>
        <td>${e.rankTier}</td>
      </tr>`;
    })
    .join("");

  container.innerHTML = `<table class="board-table">
    <thead>
      <tr>
        <th>#</th>
        <th>Callsign</th>
        <th>Score</th>
        <th>Avg ms</th>
        <th>Acc</th>
        <th>Tier</th>
      </tr>
    </thead>
    <tbody>${rows}</tbody>
  </table>`;
}

function renderAll(): void {
  const entries = store.getEntries();
  const stats = store.getStats();
  renderTable(blitzContainer, entries, "blitz");
  renderTable(reactionContainer, entries, "reaction");

  kpiHighScore.textContent = stats.dailyHighScore.toLocaleString();
  kpiFastestMs.textContent = stats.fastestReactionMs !== null ? `${stats.fastestReactionMs} ms` : "-- ms";
  kpiTotalRuns.textContent = String(stats.totalRunsCompleted);
}

function renderLiveStatus(status: LiveBoothStatus | null): void {
  if (!status || status.state === "idle") {
    liveTitle.textContent = "BOOTH READY · WAITING FOR NEXT CHALLENGER";
    liveSub.textContent = "Step up to Monitor 1 to play a 45-second SKYBLITZ run!";
    liveScore.textContent = "SYNC ACTIVE";
    return;
  }
  if (status.state === "playing") {
    liveTitle.textContent = `NOW PLAYING: ${status.callsign}`;
    liveSub.textContent = `${status.phaseName} · Combo ${status.combo} (${status.multiplier}x)${status.mode === "blitz" ? ` · ${status.timeLeftSec.toFixed(1)}s left` : ""}`;
    liveScore.textContent = `${status.score.toLocaleString()} PTS`;
    return;
  }
  liveTitle.textContent = `RUN COMPLETE: ${status.callsign}`;
  liveSub.textContent = "Final score synced to Daily Booth Board!";
  liveScore.textContent = `${status.score.toLocaleString()} PTS`;
}

store.subscribe((msg) => {
  if (msg.type === "entries_updated") {
    renderAll();
    if (msg.newRecord) {
      liveTitle.textContent = `🔥 NEW #1 BOOTH RECORD: ${msg.newRecord.callsign}!`;
      liveSub.textContent = `Claimed the crown with ${msg.newRecord.rankTier} tier (${msg.newRecord.avgReactionMs}ms avg)`;
      liveScore.textContent = `${msg.newRecord.score.toLocaleString()} PTS`;
    }
  } else if (msg.type === "stats_updated") {
    renderAll();
  } else if (msg.type === "live_status") {
    renderLiveStatus(msg.status);
  }
});

exportBtn.addEventListener("click", () => {
  const csv = exportLeaderboardCsv(store.getEntries());
  const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `skyblitz-booth-leaderboard-${new Date().toISOString().slice(0, 10)}.csv`;
  a.click();
  URL.revokeObjectURL(url);
});

renderAll();
renderLiveStatus(store.getLiveStatus());
