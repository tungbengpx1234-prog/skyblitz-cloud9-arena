import { SoundEngine } from "./game/audio";
import { SkyblitzEngine, type HudSnapshot } from "./game/engine";
import { BoothSyncStore, exportLeaderboardCsv, sanitizeCallsign } from "./game/leaderboard";
import type { GameMode, SessionTelemetry } from "./game/types";

const canvas = document.getElementById("game-canvas") as HTMLCanvasElement;
const arenaWrapper = document.getElementById("arena-wrapper") as HTMLElement;

const hudScore = document.getElementById("hud-score") as HTMLElement;
const hudCombo = document.getElementById("hud-combo") as HTMLElement;
const hudTimer = document.getElementById("hud-timer") as HTMLElement;
const hudTimerLabel = document.getElementById("hud-timer-label") as HTMLElement;
const hudTimerPill = document.getElementById("hud-timer-pill") as HTMLElement;
const hudAccuracy = document.getElementById("hud-accuracy") as HTMLElement;
const hudReaction = document.getElementById("hud-reaction") as HTMLElement;

const startOverlay = document.getElementById("start-overlay") as HTMLElement;
const gameoverOverlay = document.getElementById("gameover-overlay") as HTMLElement;
const staffOverlay = document.getElementById("staff-overlay") as HTMLElement;

const modeBlitzBtn = document.getElementById("mode-blitz-btn") as HTMLButtonElement;
const modeReactionBtn = document.getElementById("mode-reaction-btn") as HTMLButtonElement;
const callsignInput = document.getElementById("callsign-input") as HTMLInputElement;
const startPlayBtn = document.getElementById("start-play-btn") as HTMLButtonElement;
const dailyRecordBanner = document.getElementById("daily-record-banner") as HTMLElement;
const boothRunsBadge = document.getElementById("booth-runs-badge") as HTMLElement;

const resultModeBadge = document.getElementById("result-mode-badge") as HTMLElement;
const resultScore = document.getElementById("result-score") as HTMLElement;
const resultRankPill = document.getElementById("result-rank-pill") as HTMLElement;
const resultBoardPos = document.getElementById("result-board-pos") as HTMLElement;
const statAvgMs = document.getElementById("stat-avg-ms") as HTMLElement;
const statBestMs = document.getElementById("stat-best-ms") as HTMLElement;
const statAccuracy = document.getElementById("stat-accuracy") as HTMLElement;
const statCombo = document.getElementById("stat-combo") as HTMLElement;
const resultArchetype = document.getElementById("result-archetype") as HTMLElement;
const resultSummary = document.getElementById("result-summary") as HTMLElement;
const statDiscipline = document.getElementById("stat-discipline") as HTMLElement;
const statTps = document.getElementById("stat-tps") as HTMLElement;
const autoresetLabel = document.getElementById("autoreset-label") as HTMLElement;
const backLobbyBtn = document.getElementById("back-lobby-btn") as HTMLButtonElement;
const playAgainBtn = document.getElementById("play-again-btn") as HTMLButtonElement;

const soundToggleBtn = document.getElementById("sound-toggle-btn") as HTMLButtonElement;
const staffOpenBtn = document.getElementById("staff-open-btn") as HTMLButtonElement;
const staffCloseBtn = document.getElementById("staff-close-btn") as HTMLButtonElement;
const staffAutoResetSelect = document.getElementById("staff-autoreset-select") as HTMLSelectElement;
const staffStabilityText = document.getElementById("staff-stability-text") as HTMLElement;
const staffExportCsvBtn = document.getElementById("staff-export-csv-btn") as HTMLButtonElement;
const staffClearBoardBtn = document.getElementById("staff-clear-board-btn") as HTMLButtonElement;

const store = new BoothSyncStore();
const sound = new SoundEngine();
let settings = store.getSettings();
sound.setEnabled(settings.soundEnabled);

let selectedMode: GameMode = "blitz";
let autoResetTimerId: number | null = null;
let autoResetRemainingSec = 0;

function clearAutoReset(): void {
  if (autoResetTimerId !== null) {
    window.clearInterval(autoResetTimerId);
    autoResetTimerId = null;
  }
}

function updateLobbyStats(): void {
  const top = store.getEntries(selectedMode)[0];
  const stats = store.getStats();
  if (top) {
    dailyRecordBanner.innerHTML = `🏆 Today's #1 (${selectedMode === "blitz" ? "Blitz" : "Reaction"}): <strong>${top.callsign} · ${top.score.toLocaleString()} pts</strong>`;
  } else {
    dailyRecordBanner.innerHTML = `🏆 Today's #1: <strong>No scores yet — claim the crown!</strong>`;
  }
  boothRunsBadge.textContent = `Offline Local Sync Ready · ${stats.totalRunsCompleted} runs today`;
  staffStabilityText.textContent = `${stats.totalRunsCompleted} sessions completed · High Score: ${stats.dailyHighScore.toLocaleString()} · 100% offline storage`;
}

function updateSoundButton(): void {
  soundToggleBtn.textContent = sound.isEnabled() ? "🔊 SFX On" : "🔇 SFX Off";
}

function selectMode(mode: GameMode): void {
  selectedMode = mode;
  modeBlitzBtn.classList.toggle("active", mode === "blitz");
  modeReactionBtn.classList.toggle("active", mode === "reaction");
  hudTimerLabel.textContent = mode === "blitz" ? "Time" : "Round";
  hudTimer.textContent = mode === "blitz" ? "45.0s" : "0 / 10";
  updateLobbyStats();
}

function onHudUpdate(snap: HudSnapshot): void {
  hudScore.textContent = snap.score.toLocaleString();
  hudCombo.textContent = `${snap.combo} (${snap.multiplier}x)`;
  hudAccuracy.textContent = `${snap.accuracyPct}%`;
  hudReaction.textContent = snap.lastReactionMs !== null ? `${snap.lastReactionMs} ms` : "-- ms";

  if (snap.mode === "blitz") {
    hudTimerLabel.textContent = "Time";
    hudTimer.textContent = `${snap.timeLeftSec.toFixed(1)}s`;
    hudTimerPill.classList.toggle("timer-urgent", snap.state === "playing" && snap.timeLeftSec <= 5);
  } else {
    hudTimerLabel.textContent = "Round";
    hudTimer.textContent = `${snap.reactionRound} / ${snap.reactionTotalRounds}`;
    hudTimerPill.classList.remove("timer-urgent");
  }

  store.publishLiveStatus({
    state: snap.state,
    mode: snap.mode,
    callsign: sanitizeCallsign(callsignInput.value),
    score: snap.score,
    combo: snap.combo,
    multiplier: snap.multiplier,
    timeLeftSec: Number(snap.timeLeftSec.toFixed(1)),
    phaseName: snap.mode === "blitz" ? snap.phase.name : `REACTION DUEL · R${snap.reactionRound}/${snap.reactionTotalRounds}`,
    updatedAt: Date.now(),
  });
}

function onGameOver(telemetry: SessionTelemetry): void {
  arenaWrapper.classList.remove("playing");
  const callsign = sanitizeCallsign(callsignInput.value);
  const { rankPosition, isNewRecord } = store.saveScore(callsign, telemetry);
  sound.playGameOver(isNewRecord);

  resultModeBadge.textContent = isNewRecord
    ? `🔥 NEW BOOTH RECORD · ${telemetry.mode === "blitz" ? "BOOTH BLITZ" : "REACTION DUEL"}`
    : `${telemetry.mode === "blitz" ? "BOOTH BLITZ" : "REACTION DUEL"} COMPLETE · ${callsign}`;

  resultScore.textContent = telemetry.score.toLocaleString();
  resultRankPill.textContent = telemetry.rank.tier;
  resultRankPill.style.color = telemetry.rank.color;
  resultBoardPos.textContent = `Ranked #${rankPosition} on Daily Booth Leaderboard`;

  statAvgMs.textContent = telemetry.avgReactionMs > 0 ? `${telemetry.avgReactionMs} ms` : "-- ms";
  statBestMs.textContent = telemetry.bestReactionMs > 0 ? `${telemetry.bestReactionMs} ms` : "-- ms";
  statAccuracy.textContent = `${telemetry.accuracyPct}%`;
  statCombo.textContent = `${telemetry.peakCombo} streak`;

  resultArchetype.textContent = telemetry.rank.archetype;
  resultSummary.textContent = telemetry.rank.summary;
  statDiscipline.textContent = `Trigger Discipline: ${telemetry.triggerDisciplinePct}%`;
  statTps.textContent = `${telemetry.targetsPerSecond.toFixed(2)} targets/s`;

  gameoverOverlay.classList.remove("hidden");
  updateLobbyStats();
  startAutoResetCountdown();
}

function startAutoResetCountdown(): void {
  clearAutoReset();
  if (settings.autoResetSec <= 0) {
    autoresetLabel.textContent = "Auto-reset disabled (Staff setting)";
    return;
  }
  autoResetRemainingSec = settings.autoResetSec;
  autoresetLabel.textContent = `Auto-reset for next fan in ${autoResetRemainingSec}s`;
  autoResetTimerId = window.setInterval(() => {
    autoResetRemainingSec -= 1;
    if (autoResetRemainingSec <= 0) {
      clearAutoReset();
      returnToLobby();
    } else {
      autoresetLabel.textContent = `Auto-reset for next fan in ${autoResetRemainingSec}s`;
    }
  }, 1000);
}

const engine = new SkyblitzEngine(canvas, sound, {
  onHudUpdate,
  onGameOver,
});

// 1P practice: role line + two unscored practice targets before the match. S skips.
const practiceOverlay1p = document.getElementById("practice-overlay-1p");
let practiceHits1p = 0;
let practiceActive1p = false;

function showPractice1p(): void {
  if (!practiceOverlay1p) {
    beginGame();
    return;
  }
  clearAutoReset();
  practiceHits1p = 0;
  practiceActive1p = true;
  startOverlay.classList.add("hidden");
  gameoverOverlay.classList.add("hidden");
  practiceOverlay1p.classList.remove("hidden");
  const buttons = Array.from(practiceOverlay1p.querySelectorAll<HTMLButtonElement>(".practice-target-1p"));
  buttons.forEach((b, i) => {
    b.disabled = i !== 0;
  });
  const prog = document.getElementById("practice-1p-progress");
  if (prog) prog.textContent = "Two practice targets, not scored. Click TARGET 1.";
}

function finishPractice1p(): void {
  practiceActive1p = false;
  practiceOverlay1p?.classList.add("hidden");
  beginGame();
}

practiceOverlay1p?.addEventListener("click", (ev) => {
  const btn = (ev.target as HTMLElement).closest<HTMLButtonElement>(".practice-target-1p");
  if (!btn || btn.disabled || !practiceActive1p) return;
  practiceHits1p += 1;
  const buttons = Array.from(practiceOverlay1p.querySelectorAll<HTMLButtonElement>(".practice-target-1p"));
  const prog = document.getElementById("practice-1p-progress");
  if (practiceHits1p >= 2) {
    if (prog) prog.textContent = "Practice done. Starting the match.";
    finishPractice1p();
    return;
  }
  buttons[0].disabled = true;
  buttons[1].disabled = false;
  if (prog) prog.textContent = "Good. Now click TARGET 2.";
});

function beginGame(): void {
  clearAutoReset();
  startOverlay.classList.add("hidden");
  gameoverOverlay.classList.add("hidden");
  staffOverlay.classList.add("hidden");
  arenaWrapper.classList.add("playing");
  engine.start(selectedMode);
}

function returnToLobby(): void {
  clearAutoReset();
  engine.resetToIdle();
  arenaWrapper.classList.remove("playing");
  gameoverOverlay.classList.add("hidden");
  startOverlay.classList.remove("hidden");
  updateLobbyStats();
}

// Event bindings
modeBlitzBtn.addEventListener("click", () => selectMode("blitz"));
modeReactionBtn.addEventListener("click", () => selectMode("reaction"));
startPlayBtn.addEventListener("click", showPractice1p);
playAgainBtn.addEventListener("click", showPractice1p);
backLobbyBtn.addEventListener("click", returnToLobby);

callsignInput.addEventListener("keydown", (e) => {
  if (e.key === "Enter") showPractice1p();
});

soundToggleBtn.addEventListener("click", () => {
  const next = !sound.isEnabled();
  sound.setEnabled(next);
  settings = { ...settings, soundEnabled: next };
  store.saveSettings(settings);
  updateSoundButton();
});

function toggleStaffModal(open: boolean): void {
  staffOverlay.classList.toggle("hidden", !open);
  if (open) {
    staffAutoResetSelect.value = String(settings.autoResetSec);
    updateLobbyStats();
  }
}

staffOpenBtn.addEventListener("click", () => toggleStaffModal(true));
staffCloseBtn.addEventListener("click", () => toggleStaffModal(false));

staffAutoResetSelect.addEventListener("change", () => {
  const val = Number(staffAutoResetSelect.value) as 0 | 15 | 30;
  settings = { ...settings, autoResetSec: val };
  store.saveSettings(settings);
});

staffExportCsvBtn.addEventListener("click", () => {
  const csv = exportLeaderboardCsv(store.getEntries());
  const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `skyblitz-booth-leaderboard-${new Date().toISOString().slice(0, 10)}.csv`;
  a.click();
  URL.revokeObjectURL(url);
});

staffClearBoardBtn.addEventListener("click", () => {
  store.clearLeaderboard();
  updateLobbyStats();
});

window.addEventListener("keydown", (e) => {
  if (practiceActive1p && e.key.toUpperCase() === "S") {
    finishPractice1p();
    return;
  }
  if (e.shiftKey && e.key.toUpperCase() === "K") {
    const isHidden = staffOverlay.classList.contains("hidden");
    toggleStaffModal(isHidden);
  }
});

// Sync lobby record if cleared/updated from another tab
store.subscribe((msg) => {
  if (msg.type === "entries_updated" || msg.type === "stats_updated") {
    updateLobbyStats();
  }
});

// Expose safe test/inspection handle for automated E2E booth soak testing
(window as unknown as Record<string, unknown>).__SKYBLITZ__ = {
  getTargets: () => engine.getTargetsForTesting(),
  getState: () => engine.getState(),
  getEntries: () => store.getEntries(),
};

updateSoundButton();
selectMode("blitz");
