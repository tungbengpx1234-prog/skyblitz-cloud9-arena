import {
  DEFAULT_CALLOUT_CONFIG,
  parseCalloutConfigFromSearch,
  serializeCalloutConfigToQuery,
} from "./config";
import { CALLER_ROLE_LINE, CalloutEngine, PACE } from "./engine";
import { buildMatchExportPayload, buildSessionExportPayload } from "./latency";
import {
  appendSessionMatch,
  clearSessionMatches,
  loadPairLeaderboard,
  loadSessionMatches,
  savePairResult,
} from "./pair-leaderboard";
import { renderShapeSlots, shapeName, shapeSvg } from "./shapes";
import { CalloutSyncChannel, publishActiveCallerRoom } from "./sync";
import { CalloutAudio } from "./audio";
import { resolveShotKeyPosition } from "./input";
import { callerCommand, isPlaytestMode, isShooterWindowLocation, startButtonLabel, wasPageReloaded } from "./ui-helpers";
import { LANES, LANE_SHAPES, type CalloutMatchSummary, type LaneId } from "./types";


const params = new URLSearchParams(window.location.search);
const room = (params.get("room") ?? "skyblitz-callout").trim() || "skyblitz-callout";
const initialConfig = parseCalloutConfigFromSearch(window.location.search);
const playtestMode = isPlaytestMode(window.location.search);
const callerReloaded = wasPageReloaded();

// Config panel, call-to-shot panels and export controls only exist in playtest mode.
for (const el of Array.from(document.querySelectorAll<HTMLElement>(".playtest-only"))) {
  el.hidden = !playtestMode;
}
renderShapeSlots();

const engine = new CalloutEngine({ config: initialConfig });

const roomPill = document.getElementById("caller-room-pill") as HTMLSpanElement;
const connPill = document.getElementById("caller-conn-pill") as HTMLSpanElement;
const openShooterBtn = document.getElementById("open-shooter-btn") as HTMLButtonElement;
const startBtn = document.getElementById("start-match-btn") as HTMLButtonElement;
const resetBtn = document.getElementById("reset-match-btn") as HTMLButtonElement;
const callerMuteBtn = document.getElementById("caller-mute-btn") as HTMLButtonElement | null;
const callerAudio = new CalloutAudio();
function syncCallerMuteButton(): void {
  if (!callerMuteBtn) return;
  const m = callerAudio.isMuted();
  callerMuteBtn.textContent = m ? "Sound: OFF" : "Sound: ON";
  callerMuteBtn.setAttribute("aria-pressed", String(m));
}
if (callerMuteBtn) {
  syncCallerMuteButton();
  callerMuteBtn.addEventListener("click", () => {
    callerAudio.toggleMute();
    syncCallerMuteButton();
  });
}
const alertBanner = document.getElementById("caller-alert") as HTMLDivElement;
const wrongWindowBanner = document.getElementById("caller-wrong-window-banner") as HTMLDivElement | null;
const duplicateCallerEl = document.getElementById("duplicate-caller-only") as HTMLDivElement | null;
const callerShellEl = document.getElementById("caller-shell") as HTMLDivElement | null;
const callerHeroEl = document.getElementById("caller-hero") as HTMLElement | null;
const callerHeroStatusEl = document.getElementById("caller-hero-status") as HTMLParagraphElement | null;
const callerHeroBtn = document.getElementById("caller-hero-btn") as HTMLButtonElement | null;
const callerPositionHintEl = document.getElementById("caller-position-hint") as HTMLParagraphElement | null;
const callerPopupFallbackEl = document.getElementById("caller-popup-fallback") as HTMLDivElement | null;
const callerManualShooterLink = document.getElementById("caller-manual-shooter-link") as HTMLAnchorElement | null;
const callerCountdownPanel = document.getElementById("caller-countdown-panel") as HTMLElement | null;
const callerCountdownNum = document.getElementById("caller-countdown-num") as HTMLDivElement | null;
const callerReminderPanel = document.getElementById("caller-reminder-panel") as HTMLElement | null;
const callerReminderTimer = document.getElementById("caller-reminder-timer") as HTMLDivElement | null;

const timeEl = document.getElementById("caller-time") as HTMLDivElement;
const scoreEl = document.getElementById("caller-score") as HTMLDivElement;
const lastMsEl = document.getElementById("caller-last-ms") as HTMLDivElement;
const medP90El = document.getElementById("caller-med-p90") as HTMLDivElement;
const wrongRateEl = document.getElementById("caller-wrong-rate") as HTMLDivElement;
const streakEl = document.getElementById("caller-streak") as HTMLDivElement;
const stageEl = document.getElementById("caller-stage") as HTMLDivElement;
const cueEl = document.getElementById("caller-callout-cue") as HTMLDivElement;

const pairNameInput = document.getElementById("cfg-pair-name") as HTMLInputElement;
const cadenceInput = document.getElementById("cfg-cadence") as HTMLInputElement;
const spacingInput = document.getElementById("cfg-spacing") as HTMLInputElement;
const timeoutInput = document.getElementById("cfg-timeout") as HTMLInputElement;
const durationInput = document.getElementById("cfg-duration") as HTMLInputElement;
const autoResetInput = document.getElementById("cfg-autoreset") as HTMLInputElement;
const applyConfigBtn = document.getElementById("apply-config-btn") as HTMLButtonElement;
const defaultConfigBtn = document.getElementById("default-config-btn") as HTMLButtonElement;
const copyUrlBtn = document.getElementById("copy-url-btn") as HTMLButtonElement;
const configStatusEl = document.getElementById("config-status") as HTMLSpanElement;

const exportMatchBtn = document.getElementById("export-match-btn") as HTMLButtonElement;
const exportSessionBtn = document.getElementById("export-session-btn") as HTMLButtonElement;
const clearSessionBtn = document.getElementById("clear-session-btn") as HTMLButtonElement;
const turnLogContainer = document.getElementById("caller-turn-log-container") as HTMLDivElement;
const leaderboardContainer = document.getElementById("pair-leaderboard-container") as HTMLDivElement;

const laneCards: Record<LaneId, { card: HTMLDivElement; tag: HTMLSpanElement; slot: HTMLElement }> = {
  A: {
    card: document.getElementById("caller-lane-A") as HTMLDivElement,
    tag: document.getElementById("caller-tag-A") as HTMLSpanElement,
    slot: document.querySelector("#caller-lane-A .shape-slot") as HTMLElement,
  },
  B: {
    card: document.getElementById("caller-lane-B") as HTMLDivElement,
    tag: document.getElementById("caller-tag-B") as HTMLSpanElement,
    slot: document.querySelector("#caller-lane-B .shape-slot") as HTMLElement,
  },
  C: {
    card: document.getElementById("caller-lane-C") as HTMLDivElement,
    tag: document.getElementById("caller-tag-C") as HTMLSpanElement,
    slot: document.querySelector("#caller-lane-C .shape-slot") as HTMLElement,
  },
  D: {
    card: document.getElementById("caller-lane-D") as HTMLDivElement,
    tag: document.getElementById("caller-tag-D") as HTMLSpanElement,
    slot: document.querySelector("#caller-lane-D .shape-slot") as HTMLElement,
  },
};

roomPill.textContent = `ROOM: ${room}`;

let lastSavedMatchId: string | null = null;
let lastCompletedSummary: CalloutMatchSummary | null = null;
let lastPaintedCueKey = "";
let callerLaneOrder = "";
let reloadNoticePending = callerReloaded;

function populateConfigInputs(): void {
  const c = engine.getConfig();
  cadenceInput.value = String(c.laneChangeCadenceMs);
  spacingInput.value = String(c.targetSpacingMs);
  timeoutInput.value = `${PACE.timeoutStartMs}→${PACE.timeoutEndMs} / H ${PACE.holdTimeoutStartMs}→${PACE.holdTimeoutEndMs}`;
  durationInput.value = String(c.matchDurationSec);
  autoResetInput.value = String(c.autoResetSec);
}

const sync = new CalloutSyncChannel({
  room,
  role: "caller",
  heartbeatIntervalMs: initialConfig.heartbeatIntervalMs,
  connectionTimeoutMs: initialConfig.connectionTimeoutMs,
  onMessage: (msg) => {
    if (msg.type === "PRACTICE_SKIP") {
      const at = Date.now();
      engine.skipPractice(at);
      broadcastAndRender(at);
      return;
    }
    if (msg.type === "REMINDER_WAKE") {
      const at = Date.now();
      engine.wakeFromReminderPause(msg.pressedAtMs, at, msg.matchId);
      broadcastAndRender(at);
      return;
    }
    if (msg.type === "SHOOTER_SHOT") {
      const receivedAt = Date.now();
      engine.handleShooterShot(
        msg.lane,
        msg.shooterPressedAtMs,
        receivedAt,
        msg.matchId,
        msg.roundNumber
      );
      broadcastAndRender(receivedAt);
    }
  },
  onPeerStatusChange: (connected, reason) => {
    const now = Date.now();
    engine.setPeerConnected(connected, now, reason);
    broadcastAndRender(now);
  },
  onCallerOwnershipChange: (ownership) => {
    if (ownership === "secondary") {
      showSecondCallerNotice();
      return;
    }
    if (ownership === "owner" && started) {
      // Took over a room whose previous Caller left without releasing it (reload/crash).
      broadcastAndRender(Date.now());
    }
  },
});

let started = false;
let secondCallerBlocked = false;
let shooterWindowRef: Window | null = null;
let shooterOpenedOnLeft = false;
let callerScreenWidth = 0;
let wrongWindowTimer: ReturnType<typeof setTimeout> | null = null;

function focusShooterWindow(): void {
  if (shooterWindowRef && !shooterWindowRef.closed) {
    try {
      shooterWindowRef.focus();
    } catch {
      // Browser may block cross-window focus without user gesture
    }
  }
}

function showWrongWindowNotice(): void {
  if (!wrongWindowBanner) return;
  wrongWindowBanner.textContent = "Click the Shooter window to shoot";
  wrongWindowBanner.hidden = false;
  if (wrongWindowTimer !== null) clearTimeout(wrongWindowTimer);
  wrongWindowTimer = setTimeout(() => {
    wrongWindowBanner.hidden = true;
    wrongWindowTimer = null;
  }, 3500);
}

/** Second Caller window in the same room: show ONLY the single close notice and never send state (A4). */
function showSecondCallerNotice(): void {
  secondCallerBlocked = true;
  if (callerShellEl) callerShellEl.hidden = true;
  if (duplicateCallerEl) {
    duplicateCallerEl.textContent = "Your Caller window is already open. Close this one.";
    duplicateCallerEl.hidden = false;
  }
  for (const btn of [startBtn, resetBtn, applyConfigBtn, defaultConfigBtn, openShooterBtn, callerHeroBtn].filter(Boolean) as HTMLButtonElement[]) {
    btn.disabled = true;
  }
}

function isActiveCaller(): boolean {
  return !secondCallerBlocked && sync.getCallerOwnership() === "owner";
}

/** Keeps Caller blocks in the same position order (and shapes) as the Shooter screen. */
function applyCallerLayout(order: readonly LaneId[]): void {
  const key = order.join("");
  if (key === callerLaneOrder) return;
  callerLaneOrder = key;
  const grid = document.getElementById("caller-lanes");
  for (const lane of order) {
    const { card, slot } = laneCards[lane];
    slot.dataset.shapeLane = lane;
    slot.innerHTML = `${shapeSvg(lane)}<span class="shape-word">${LANE_SHAPES[lane]}</span>`;
    grid?.appendChild(card);
  }
}

function broadcastAndRender(nowMs: number): void {
  if (!isActiveCaller()) {
    if (secondCallerBlocked || sync.getCallerOwnership() === "secondary") showSecondCallerNotice();
    return;
  }
  publishActiveCallerRoom(room, nowMs);
  const callerState = engine.getCallerSnapshot(nowMs);
  const shooterState = engine.getShooterSnapshot(nowMs);

  document.body.classList.toggle("state-waiting", callerState.status === "waiting");
  document.body.classList.toggle("state-practice", callerState.status === "practice");
  document.body.classList.toggle("state-countdown", callerState.status === "countdown");
  document.body.classList.toggle("state-playing", callerState.status === "playing");
  document.body.classList.toggle("state-reminder", callerState.status === "reminder_pause");
  document.body.classList.toggle("state-finished", callerState.status === "finished");
  document.body.classList.toggle("state-disconnected", callerState.status === "disconnected");

  // Hero card on waiting screen (B6, A4)
  if (callerHeroEl && callerHeroBtn && callerHeroStatusEl) {
    callerHeroEl.hidden = callerState.status !== "waiting";
    if (callerState.status === "waiting") {
      if (callerManualShooterLink) {
        callerManualShooterLink.href = `./callout-shooter.html?${serializeCalloutConfigToQuery(engine.getConfig(), room)}`;
      }
      if (!callerState.peerConnected) {
        callerHeroBtn.textContent = "Open the Shooter window";
        callerHeroStatusEl.textContent = reloadNoticePending
          ? "Caller reloaded. Open or reconnect the Shooter window to start."
          : document.body.classList.contains("caller-right-half")
            ? "Open the Shooter window to start."
            : "Open the Shooter window on the left half so both screens sit side by side.";
      } else {
        callerHeroBtn.textContent = "Start practice";
        callerHeroStatusEl.textContent = reloadNoticePending
          ? "Caller reloaded and reconnected. Press Start practice to begin."
          : document.body.classList.contains("caller-right-half")
            ? "Shooter connected! Press Start practice."
            : "Shooter connected! Put both windows side by side, then press Start practice.";
        if (callerPopupFallbackEl) callerPopupFallbackEl.hidden = true;
      }
    }
  }

  // Countdown panel (C9)
  if (callerCountdownPanel && callerCountdownNum) {
    const showCd = callerState.status === "countdown" && callerState.countdownValue !== null;
    callerCountdownPanel.hidden = !showCd;
    if (showCd) callerCountdownNum.textContent = String(callerState.countdownValue);
  }

  // Reminder pause panel (A2)
  if (callerReminderPanel && callerReminderTimer) {
    const showRem = callerState.status === "reminder_pause";
    callerReminderPanel.hidden = !showRem;
    if (showRem) {
      callerReminderTimer.textContent = `${callerState.reminderPauseRemainingSec ?? 20}s left — clock paused`;
    }
  }

  // Send strictly public Shooter state (zero secret answers)
  sync.send({
    type: "SHOOTER_STATE",
    room,
    state: shooterState,
    sentAtMs: nowMs,
  });

  // Persist completed match once; matches with 0 hits or 20s timeout are NOT recorded on the leaderboard (A2/A3).
  if (callerState.status === "finished" && callerState.summary && callerState.summary.matchId !== lastSavedMatchId) {
    lastSavedMatchId = callerState.summary.matchId;
    lastCompletedSummary = callerState.summary;
    if (callerState.summary.recordable !== false && callerState.summary.hits > 0) {
      savePairResult(callerState.summary);
    }
    appendSessionMatch(callerState.summary);
    renderPairLeaderboard();
    renderTurnLog(callerState.summary);
    updateExportButtons();
  }

  // Connection pill & alert
  connPill.textContent = callerState.peerConnected ? "SHOOTER: CONNECTED" : "SHOOTER: DISCONNECTED";
  connPill.classList.toggle("connected", callerState.peerConnected);
  connPill.classList.toggle("disconnected", !callerState.peerConnected);
  startBtn.disabled =
    !callerState.peerConnected ||
    callerState.status === "playing" ||
    callerState.status === "practice" ||
    callerState.status === "countdown" ||
    callerState.status === "reminder_pause";
  renderCallerPractice(callerState);
  document.body.classList.toggle(
    "session-compact",
    callerState.status === "practice" ||
      callerState.status === "playing" ||
      callerState.status === "countdown" ||
      callerState.status === "reminder_pause" ||
      callerState.status === "finished"
  );
  const callshotEl = document.getElementById("caller-callshot");
  if (callshotEl) {
    callshotEl.textContent =
      callerState.lastCallToShotMs !== null && callerState.status !== "waiting"
        ? `Call-to-shot: ${callerState.lastCallToShotMs} ms`
        : "Call-to-shot: -- ms";
  }
  document
    .getElementById("caller-role-sentence")
    ?.classList.toggle("hero", callerState.status === "waiting");
  startBtn.textContent = startButtonLabel(Math.round(callerState.matchDurationMs / 1000));
  applyCallerLayout(callerState.lanes.map((l) => l.lane));

  if (callerState.status === "disconnected") {
    alertBanner.textContent =
      callerState.disconnectReason ||
      "Shooter screen disconnected. Reopen or refocus the Shooter window to resume.";
    alertBanner.classList.add("visible");
  } else {
    if (callerState.status !== "waiting") reloadNoticePending = false;
    alertBanner.classList.remove("visible");
  }

  // HUD
  timeEl.textContent = `${(callerState.timeLeftMs / 1000).toFixed(1)}s`;
  scoreEl.textContent = String(callerState.score);
  lastMsEl.textContent = fmtMs(callerState.lastLatencyMs);
  medP90El.textContent = `${fmtMs(callerState.liveLatencyStats.medianMs)} / ${fmtMs(callerState.liveLatencyStats.p90Ms)}`;
  wrongRateEl.textContent = `${callerState.wrongShotRatePct.toFixed(1)}%`;
  streakEl.textContent = `${callerState.streak} (${callerState.longestStreak})`;

  if (callerState.status === "practice") {
    stageEl.textContent =
      callerState.practice?.step === "roles"
        ? "PRACTICE · READ YOUR ROLE"
        : `PRACTICE · ROUND ${callerState.practice?.roundIndex ?? 1}/2 · NOT SCORED`;
  } else if (callerState.status === "waiting") {
    stageEl.textContent = callerState.peerConnected
      ? `READY · CLICK ${startButtonLabel(Math.round(callerState.matchDurationMs / 1000)).toUpperCase()}`
      : "CONNECT SHOOTER SCREEN TO BEGIN";
  } else if (callerState.status === "disconnected") {
    stageEl.textContent = "PAUSED — CONNECTION LOST";
  } else if (callerState.status === "finished") {
    stageEl.textContent = playtestMode
      ? "MATCH FINISHED — CHECK CALL-TO-SHOT TIME & LEADERBOARD"
      : "MATCH FINISHED";
  } else {
    stageEl.textContent = `${callerState.stageTitle} · ROUND #${callerState.roundNumber}`;
  }

  // Callout cue banner
  cueEl.className = "feedback-badge";
  if (callerState.status === "finished") {
    cueEl.textContent = `TIER: ${callerState.summary?.tier ?? "ROOKIE"}`;
  } else
  if (callerState.status === "practice" && callerState.practice?.step === "roles") {
    cueEl.textContent = "PRACTICE";
  } else if (callerState.status === "playing" && callerState.roundActive && callerState.holdActive) {
    cueEl.classList.add("hold");
    cueEl.textContent = callerState.oneWordOnly ? "HOLD" : "NO TARGET — SAY: HOLD!";
  } else if (
    (callerState.status === "playing" || callerState.status === "practice") &&
    callerState.roundActive &&
    callerState.currentTargetLane
  ) {
    const one = callerState.oneWordOnly;
    if (callerState.roundKind === "change" && callerState.shiftedCount > 0 && callerState.previousLane) {
      cueEl.classList.add("warn");
      cueEl.textContent = one
        ? shapeName(callerState.currentTargetLane)
        : `CHANGED! NOT ${shapeName(callerState.previousLane)} → CALL ${shapeName(callerState.currentTargetLane)}`;
    } else if (callerState.roundKind === "change") {
      cueEl.classList.add("hit");
      cueEl.textContent = one ? shapeName(callerState.currentTargetLane) : `CALL: ${shapeName(callerState.currentTargetLane)}`;
    } else if (callerState.roundKind === "pair") {
      cueEl.classList.add("hit");
      const secondPart = callerState.secondTargetVisible && callerState.secondTargetLane
        ? ` THEN ${shapeName(callerState.secondTargetLane)}`
        : " (WAIT #2...)";
      cueEl.textContent = one
        ? shapeName(callerState.currentTargetLane)
        : callerState.lanes.some((l) => l.isCleared)
          ? `NOW CALL #2: ${shapeName(callerState.currentTargetLane)}`
          : `CALL #1: ${shapeName(callerState.currentTargetLane)}${secondPart}`;
    } else if (callerState.status === "practice") {
      cueEl.classList.add("hit");
      cueEl.textContent = `PRACTICE — CALL: ${shapeName(callerState.currentTargetLane)}`;
    } else {
      cueEl.classList.add("hit");
      cueEl.textContent = one ? shapeName(callerState.currentTargetLane) : `CALL: ${shapeName(callerState.currentTargetLane)}`;
    }
  } else if (callerState.lastFeedback === "HOLD_OK") {
    cueEl.classList.add("hold");
    cueEl.textContent = "HOLD KEPT (+50)";
  } else if (callerState.lastFeedback === "HOLD_FAIL") {
    cueEl.classList.add("wrong");
    cueEl.textContent = "SHOT ON HOLD (-300)";
  } else if (callerState.lastFeedback === "PRACTICE_OK") {
    cueEl.classList.add("hit");
    cueEl.textContent = "PRACTICE: CORRECT";
  } else if (callerState.lastFeedback === "PRACTICE_RETRY") {
    cueEl.classList.add("wrong");
    cueEl.textContent = "PRACTICE: NOT THAT ONE — TRY AGAIN";
  } else if (callerState.lastFeedback === "WRONG") {
    cueEl.classList.add("wrong");
    cueEl.textContent = "SHOOTER MISSED (-150)";
  } else if (callerState.lastFeedback === "TIMEOUT") {
    cueEl.classList.add("warn");
    cueEl.textContent = "TIMEOUT — NEXT ROUND";
  } else {
    cueEl.textContent = callerState.status.toUpperCase();
  }

  const resultEl = document.getElementById("caller-result");
  if (resultEl) {
    const sum = callerState.summary;
    if (callerState.status === "finished" && sum) {
      resultEl.hidden = false;
      const unrecordedNote =
        sum.recordable === false || sum.hits === 0
          ? '<p class="unrecorded-note">0 hits — scored 0 and not recorded on the leaderboard.</p>'
          : "";
      resultEl.innerHTML = `<div class="tier-badge">TIER: ${escapeHtml(sum.tier ?? "ROOKIE")}</div>
        ${unrecordedNote}
        <div class="summary-grid">
          <div class="hud-box"><div class="hud-label">Pair Score</div><div class="hud-val">${sum.score}</div></div>
          <div class="hud-box"><div class="hud-label">Hits / Wrong</div><div class="hud-val">${sum.hits} / ${sum.wrongShots}</div></div>
          <div class="hud-box"><div class="hud-label">HOLD kept / shot</div><div class="hud-val">${sum.holdOk ?? 0} / ${sum.holdFails ?? 0}</div></div>
          <div class="hud-box"><div class="hud-label">Median call-to-shot</div><div class="hud-val">${fmtMs(sum.latencyAllHits.medianMs)}</div></div>
        </div>
        <div class="controls-row" style="justify-content:center; margin-top: 10px;">
          <button type="button" class="btn btn-primary" id="caller-play-again-btn">Play Again</button>
        </div>`;
      const playAgainBtn = document.getElementById("caller-play-again-btn") as HTMLButtonElement | null;
      if (playAgainBtn) {
        playAgainBtn.onclick = () => {
          const at = Date.now();
          engine.startMatch(at, pairNameInput.value, { practice: false, countdown: true });
          broadcastAndRender(at);
          focusShooterWindow();
        };
      }
    } else {
      resultEl.hidden = true;
    }
  }

  // Big Caller command line directly above the four shapes (practice and play only).
  const commandEl = document.getElementById("caller-command");
  if (commandEl) {
    const inSession = callerState.status === "practice" || callerState.status === "playing";
    commandEl.hidden = !inSession;
    if (inSession) {
      const cmd = callerCommand({
        status: callerState.status,
        roundActive: callerState.roundActive,
        roundKind: callerState.roundKind,
        holdActive: callerState.holdActive,
        shiftedCount: callerState.shiftedCount,
        previousLane: callerState.previousLane,
        currentTargetLane: callerState.currentTargetLane,
        secondTargetLane: callerState.secondTargetLane,
        secondTargetVisible: callerState.secondTargetVisible,
        oneWordOnly: callerState.oneWordOnly,
        lanes: callerState.lanes,
        practiceStep: callerState.practice?.step ?? null,
        lastFeedback: callerState.lastFeedback,
      });
      commandEl.className = `caller-command ${cmd.kind}`;
      commandEl.textContent = cmd.text;
    }
  }
  // The small cue badge repeats the command; hide it while the big command line is shown.
  cueEl.style.visibility =
    callerState.status === "practice" || callerState.status === "playing" ? "hidden" : "";

  // Lanes view
  for (const laneInfo of callerState.lanes) {
    const { card, tag } = laneCards[laneInfo.lane];
    card.className = "lane-block";
    if (laneInfo.isCleared) {
      card.classList.add("caller-cleared");
      tag.textContent = "CLEARED ✓";
    } else if (laneInfo.isCurrentTarget) {
      card.classList.add(laneInfo.orderBadge === 2 ? "caller-target-2" : "caller-target-1");
      tag.textContent = laneInfo.orderBadge === 2 ? "#2 CALL NOW!" : "CALL THIS!";
    } else if (laneInfo.orderBadge === 2) {
      card.classList.add("caller-target-2");
      tag.textContent = "#2 SECOND";
    } else {
      card.classList.add("caller-decoy");
      tag.textContent = "DECOY";
    }
  }

  // Mark exact visual paint time when a new target cue appears on Caller screen
  const cueKey = `${callerState.matchId}:${callerState.roundNumber}:${callerState.shiftedCount}:${callerState.currentTargetLane}:${callerState.secondTargetVisible}`;
  if (callerState.status === "playing" && callerState.roundActive && cueKey !== lastPaintedCueKey) {
    lastPaintedCueKey = cueKey;
    // Capture match, round and step now, when the paint is scheduled, not when the frame callback runs.
    const paintedRef = {
      matchId: callerState.matchId,
      roundNumber: callerState.roundNumber,
      stepIndex: (callerState.roundKind === "pair" && callerState.lanes.some((lane) => lane.isCleared) ? 2 : 1) as 1 | 2,
    };
    requestAnimationFrame(() => {
      engine.markCallerAnswerPainted(Date.now(), paintedRef);
    });
  }
}

function renderTurnLog(summary: CalloutMatchSummary | null): void {
  if (!summary || summary.turns.length === 0) {
    turnLogContainer.innerHTML =
      '<div style="color: var(--muted); font-size: 13px;">Play a match to inspect per-turn Caller → Shooter call-to-shot time (ms).</div>';
    return;
  }

  const rows = summary.turns
    .map(
      (t) => `
      <tr>
        <td>#${t.roundNumber}</td>
        <td>S${t.stage} (${t.stepIndex})</td>
        <td>${t.expectedLane ? shapeName(t.expectedLane) : "HOLD"}</td>
        <td>${t.shotLane ? shapeName(t.shotLane) : "--"}</td>
        <td>${t.outcome.toUpperCase()}</td>
        <td>${fmtMs(t.latencyMs)}</td>
      </tr>`
    )
    .join("");

  turnLogContainer.innerHTML = `
    <div style="font-size: 12px; color: var(--muted); margin-bottom: 8px;">
      Hits: ${summary.hits} · Median: <strong>${fmtMs(summary.latencyAllHits.medianMs)}</strong> ·
      P90: <strong>${fmtMs(summary.latencyAllHits.p90Ms)}</strong> ·
      Mean: ${fmtMs(summary.latencyAllHits.meanMs)}
    </div>
    <table class="data-table">
      <thead>
        <tr><th>Rnd</th><th>Stg</th><th>Real</th><th>Shot</th><th>Result</th><th>Call-to-shot</th></tr>
      </thead>
      <tbody>${rows}</tbody>
    </table>
  `;
}

function renderPairLeaderboard(): void {
  const entries = loadPairLeaderboard();
  if (entries.length === 0) {
    leaderboardContainer.innerHTML =
      '<div style="color: var(--muted); font-size: 13px;">No pair runs recorded yet.</div>';
    return;
  }
  const rows = entries
    .map(
      (e, idx) => `
      <tr>
        <td>#${idx + 1}</td>
        <td>${escapeHtml(e.pairName)}</td>
        <td>${e.score}</td>
        <td>${fmtMs(e.medianLatencyMs)} / ${fmtMs(e.p90LatencyMs)}</td>
        <td>${e.wrongShotRatePct.toFixed(1)}%</td>
        <td>${e.longestStreak}</td>
        <td>${escapeHtml(e.tier ?? "--")}</td>
        <td>${escapeHtml(e.seed ?? "--")}</td>
      </tr>`
    )
    .join("");

  leaderboardContainer.innerHTML = `
    <table class="data-table">
      <thead>
        <tr><th>#</th><th>Pair</th><th>Score</th><th>Call-to-shot Med/P90</th><th>Wrong%</th><th>Streak</th><th>Tier</th><th>Seed</th></tr>
      </thead>
      <tbody>${rows}</tbody>
    </table>
  `;
}

function updateExportButtons(): void {
  const sessionMatches = loadSessionMatches();
  exportMatchBtn.disabled = !lastCompletedSummary && sessionMatches.length === 0;
  exportSessionBtn.disabled = sessionMatches.length === 0;
  exportSessionBtn.textContent = `Export Session JSON (${sessionMatches.length})`;
}

function downloadJson(filename: string, contents: string): void {
  const blob = new Blob([contents], { type: "application/json;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

function openShooterWindow(): void {
  const qs = serializeCalloutConfigToQuery(engine.getConfig(), room);
  const url = `./callout-shooter.html?${qs}`;
  if (callerManualShooterLink) callerManualShooterLink.href = url;
  const availW = typeof window.screen?.availWidth === "number" && window.screen.availWidth > 0 ? window.screen.availWidth : 1366;
  const availH = typeof window.screen?.availHeight === "number" && window.screen.availHeight > 0 ? window.screen.availHeight : 768;
  const scr = window.screen as (Screen & { availLeft?: number; availTop?: number }) | undefined;
  const left = typeof scr?.availLeft === "number" ? scr.availLeft : 0;
  const top = typeof scr?.availTop === "number" ? scr.availTop : 0;
  const halfW = Math.max(640, Math.min(683, Math.floor(availW / 2)));
  const winH = Math.max(640, Math.min(680, availH - 40));
  const win = window.open(
    url,
    "skyblitz_callout_shooter",
    `left=${left},top=${top},width=${halfW},height=${winH}`
  );
  shooterWindowRef = win;
  if (!win) {
    if (callerPopupFallbackEl) callerPopupFallbackEl.hidden = false;
    return;
  }
  if (callerPopupFallbackEl) callerPopupFallbackEl.hidden = true;
  try {
    win.moveTo(left, top);
  } catch {
    // Browser may block moveTo
  }
  // Round 2: wide Caller + Shooter on this screen's left half -> move Caller content to the right half.
  let shooterLeft = left;
  try {
    shooterLeft = win.screenX;
  } catch {
    shooterLeft = left;
  }
  const shooterOnLeftHere = shooterLeft >= left - 8 && shooterLeft < left + availW * 0.25;
  shooterOpenedOnLeft = shooterOnLeftHere;
  callerScreenWidth = availW;
  updateCallerRightHalf();
  focusShooterWindow();
}

/**
 * Round 4 (Claude 8291465292): reloading the Caller loses shooterWindowRef and shooterOpenedOnLeft.
 * While the Shooter is still connected, get the open Shooter window back by its name, without
 * opening a new window or reloading it. A blank window means no Shooter window was found: close it
 * and keep the current "side by side" hint.
 */
function recoverShooterWindowAfterReload(): void {
  if (shooterWindowRef && !shooterWindowRef.closed) return;
  shooterWindowRef = null;
  if (!engine.getCallerSnapshot(Date.now()).peerConnected) return;
  let win: Window | null = null;
  try {
    win = window.open("", "skyblitz_callout_shooter");
  } catch {
    win = null;
  }
  if (!win) return;
  let isShooter = false;
  try {
    isShooter = !win.closed && isShooterWindowLocation(win.location.href, win.location.pathname);
  } catch {
    isShooter = false;
  }
  if (!isShooter) {
    try {
      win.close();
    } catch {
      // Ignore
    }
    return;
  }
  shooterWindowRef = win;
  const availW = typeof window.screen?.availWidth === "number" && window.screen.availWidth > 0 ? window.screen.availWidth : 1366;
  const scr = window.screen as (Screen & { availLeft?: number }) | undefined;
  const left = typeof scr?.availLeft === "number" ? scr.availLeft : 0;
  let shooterLeft = left;
  try {
    shooterLeft = win.screenX;
  } catch {
    shooterLeft = left;
  }
  shooterOpenedOnLeft = shooterLeft >= left - 8 && shooterLeft < left + availW * 0.25;
  callerScreenWidth = availW;
  updateCallerRightHalf();
}

function updateCallerRightHalf(): void {
  const availW = typeof window.screen?.availWidth === "number" && window.screen.availWidth > 0 ? window.screen.availWidth : 1366;
  const screenW = Math.max(callerScreenWidth, availW);
  const wideCaller = window.innerWidth > screenW * 0.6;
  const shifted = shooterOpenedOnLeft && wideCaller;
  document.body.classList.toggle("caller-right-half", shifted);
  if (callerPositionHintEl) callerPositionHintEl.hidden = shifted || shooterOpenedOnLeft;
}

window.addEventListener("resize", () => {
  updateCallerRightHalf();
  broadcastAndRender(Date.now());
});

openShooterBtn.addEventListener("click", openShooterWindow);

if (callerHeroBtn) {
  callerHeroBtn.addEventListener("click", () => {
    const st = engine.getCallerSnapshot(Date.now());
    if (!st.peerConnected) {
      openShooterWindow();
      return;
    }
    recoverShooterWindowAfterReload();
    const now = Date.now();
    reloadNoticePending = false;
    engine.startMatch(now, pairNameInput.value, { practice: true, countdown: true });
    engine.continuePractice(now);
    broadcastAndRender(now);
    focusShooterWindow();
  });
}

startBtn.addEventListener("click", () => {
  recoverShooterWindowAfterReload();
  const now = Date.now();
  reloadNoticePending = false;
  engine.startMatch(now, pairNameInput.value, { practice: true, countdown: true });
  engine.continuePractice(now);
  broadcastAndRender(now);
  focusShooterWindow();
});

resetBtn.addEventListener("click", () => {
  engine.resetToWaiting();
  broadcastAndRender(Date.now());
});

applyConfigBtn.addEventListener("click", () => {
  const updated = engine.updateConfig({
    laneChangeCadenceMs: Number(cadenceInput.value),
    targetSpacingMs: Number(spacingInput.value),
    matchDurationSec: Number(durationInput.value),
    autoResetSec: Number(autoResetInput.value),
  });
  populateConfigInputs();
  const qs = serializeCalloutConfigToQuery(updated, room);
  window.history.replaceState(null, "", `?${qs}${playtestMode ? "&playtest=1" : ""}`);
  configStatusEl.textContent = `Applied! Cadence=${updated.laneChangeCadenceMs}ms, Spacing=${updated.targetSpacingMs}ms`;
  broadcastAndRender(Date.now());
});

defaultConfigBtn.addEventListener("click", () => {
  engine.updateConfig({ ...DEFAULT_CALLOUT_CONFIG });
  populateConfigInputs();
  const qs = serializeCalloutConfigToQuery(engine.getConfig(), room);
  window.history.replaceState(null, "", `?${qs}`);
  configStatusEl.textContent = "Reset to callout.config.json defaults.";
  broadcastAndRender(Date.now());
});

copyUrlBtn.addEventListener("click", async () => {
  const qs = serializeCalloutConfigToQuery(engine.getConfig(), room);
  const fullUrl = `${window.location.origin}${window.location.pathname}?${qs}`;
  try {
    await navigator.clipboard.writeText(fullUrl);
    configStatusEl.textContent = "Copied shareable config URL!";
  } catch {
    configStatusEl.textContent = fullUrl;
  }
});

exportMatchBtn.addEventListener("click", () => {
  const sessionMatches = loadSessionMatches();
  const target = lastCompletedSummary ?? sessionMatches[sessionMatches.length - 1];
  if (!target) return;
  downloadJson(`skyblitz-callout-${target.matchId}.json`, buildMatchExportPayload(target));
});

exportSessionBtn.addEventListener("click", () => {
  const sessionMatches = loadSessionMatches();
  if (sessionMatches.length === 0) return;
  downloadJson(
    `skyblitz-callout-session-${sessionMatches.length}matches.json`,
    buildSessionExportPayload(sessionMatches)
  );
});

clearSessionBtn.addEventListener("click", () => {
  clearSessionMatches();
  lastCompletedSummary = null;
  renderTurnLog(null);
  updateExportButtons();
});

function fmtMs(val: number | null): string {
  return val === null ? "--" : `${val} ms`;
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

populateConfigInputs();
renderPairLeaderboard();
const existing = loadSessionMatches();
renderTurnLog(existing.length > 0 ? existing[existing.length - 1] : null);
updateExportButtons();

sync.start();
started = true;
if (sync.getCallerOwnership() === "secondary") {
  showSecondCallerNotice();
} else {
  broadcastAndRender(Date.now());
}

// 20Hz authoritative tick loop for timer, Stage 2 shifts, Stage 3 spacing, timeouts, and auto-reset
window.setInterval(() => {
  const now = Date.now();
  engine.tick(now);
  updateCallerRightHalf();
  broadcastAndRender(now);
}, 50);

// Ensure LANES is referenced cleanly
void LANES;

function renderCallerPractice(st: ReturnType<CalloutEngine["getCallerSnapshot"]>): void {
  const panel = document.getElementById("caller-practice");
  if (!panel) return;
  const pr = st.practice;
  const show = st.status === "practice" && pr !== null;
  panel.hidden = !show;
  if (!show || !pr) return;
  const role = document.getElementById("caller-role-line");
  if (role) role.textContent = CALLER_ROLE_LINE;
  const kicker = document.getElementById("caller-practice-kicker");
  const progress = document.getElementById("caller-practice-progress");
  const btn = document.getElementById("practice-continue-btn") as HTMLButtonElement | null;
  if (pr.step === "roles") {
    if (kicker) kicker.textContent = "PRACTICE · ABOUT 15 SECONDS";
    if (progress) progress.textContent = "Then 2 practice rounds that are not scored. The match starts after 2 correct shots.";
    if (btn) btn.hidden = false;
  } else {
    if (kicker) kicker.textContent = `PRACTICE ROUND ${pr.roundIndex}/2 · NOT SCORED`;
    if (progress) {
      progress.textContent =
        st.lastFeedback === "PRACTICE_RETRY"
          ? "Not that one. Call the highlighted shape again."
          : `Cleared ${pr.cleared}/2. Call the highlighted shape out loud.`;
    }
    if (btn) btn.hidden = true;
  }
}

document.getElementById("practice-continue-btn")?.addEventListener("click", () => {
  const now = Date.now();
  engine.continuePractice(now);
  broadcastAndRender(now);
});

window.addEventListener("keydown", (ev) => {
  if (ev.repeat) return;
  if (!isActiveCaller()) return;
  const st = engine.getCallerSnapshot(Date.now());
  if (st.status !== "practice") return;
  const now = Date.now();
  if (ev.key.toUpperCase() === "S") {
    engine.skipPractice(now);
  } else if (st.practice?.step === "roles") {
    engine.continuePractice(now);
  }
  broadcastAndRender(now);
});

window.addEventListener("keydown", (ev) => {
  const pos = resolveShotKeyPosition(ev);
  if (pos === null) return;
  const st = engine.getCallerSnapshot(Date.now());
  if (st.status === "playing" || st.status === "practice") {
    ev.preventDefault();
    showWrongWindowNotice();
    focusShooterWindow();
  }
});

window.addEventListener("blur", () => {
  if (wrongWindowBanner) wrongWindowBanner.hidden = true;
});
