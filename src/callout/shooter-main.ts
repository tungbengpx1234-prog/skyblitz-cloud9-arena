import { parseCalloutConfigFromSearch } from "./config";
import { CalloutSyncChannel } from "./sync";
import { renderShapeSlots, shapeName } from "./shapes";
import { SHOOTER_ROLE_LINE } from "./engine";
import { LANES, type LaneId, type ShooterPublicState } from "./types";
import { CalloutAudio, soundForTransition, type SoundTransitionSnapshot } from "./audio";
import { isPracticeSkipKey, resolveShotKeyPosition } from "./input";
import { shooterBadge } from "./ui-helpers";

const params = new URLSearchParams(window.location.search);
const room = (params.get("room") ?? "skyblitz-callout").trim() || "skyblitz-callout";
const cfg = parseCalloutConfigFromSearch(window.location.search);

const roomPill = document.getElementById("shooter-room-pill") as HTMLSpanElement;
const connPill = document.getElementById("shooter-conn-pill") as HTMLSpanElement;
const openCallerLink = document.getElementById("open-caller-link") as HTMLAnchorElement;
const muteBtn = document.getElementById("shooter-mute-btn") as HTMLButtonElement | null;
const audio = new CalloutAudio();
let prevAudioSnap: SoundTransitionSnapshot | null = null;

function syncMuteButton(): void {
  if (!muteBtn) return;
  const m = audio.isMuted();
  muteBtn.textContent = m ? "Sound: OFF" : "Sound: ON";
  muteBtn.setAttribute("aria-pressed", String(m));
}
if (muteBtn) {
  syncMuteButton();
  muteBtn.addEventListener("click", () => {
    audio.toggleMute();
    syncMuteButton();
  });
}
const alertBanner = document.getElementById("shooter-alert") as HTMLDivElement;
const timeEl = document.getElementById("shooter-time") as HTMLDivElement;
const scoreEl = document.getElementById("shooter-score") as HTMLDivElement;
const streakEl = document.getElementById("shooter-streak") as HTMLDivElement;
const wrongRateEl = document.getElementById("shooter-wrong-rate") as HTMLDivElement;
const stageEl = document.getElementById("shooter-stage") as HTMLDivElement;
const feedbackEl = document.getElementById("shooter-feedback") as HTMLDivElement;
const summaryCard = document.getElementById("shooter-summary-card") as HTMLElement;
const summaryGrid = document.getElementById("shooter-summary-grid") as HTMLDivElement;

const laneButtons: Record<LaneId, HTMLButtonElement> = {
  A: document.getElementById("lane-btn-A") as HTMLButtonElement,
  B: document.getElementById("lane-btn-B") as HTMLButtonElement,
  C: document.getElementById("lane-btn-C") as HTMLButtonElement,
  D: document.getElementById("lane-btn-D") as HTMLButtonElement,
};

roomPill.textContent = `ROOM: ${room}`;
renderShapeSlots();

/** Lane id currently drawn at each screen position (index 0 = key 1). Stage 3 swaps these. */
let positionLanes: LaneId[] = [...LANES];
openCallerLink.href = `./callout-caller.html${window.location.search}`;

let currentState: ShooterPublicState | null = null;
let peerConnected = false;
let lastShotStepKey = "";

const sync = new CalloutSyncChannel({
  room,
  role: "shooter",
  heartbeatIntervalMs: cfg.heartbeatIntervalMs,
  connectionTimeoutMs: cfg.connectionTimeoutMs,
  onMessage: (msg) => {
    if (msg.type === "SHOOTER_STATE") {
      // Defense in depth: a fresh Caller window starts in "waiting" with an empty matchId.
      // While this Shooter is mid-match, such a startup snapshot cannot come from the Caller
      // that owns the match, so it must not reset the Shooter to waiting.
      if (
        currentState &&
        currentState.status === "playing" &&
        msg.state.status === "waiting" &&
        msg.state.matchId === ""
      ) {
        return;
      }
      const nextSnap: SoundTransitionSnapshot = {
        status: msg.state.status,
        roundNumber: msg.state.roundNumber,
        roundActive: msg.state.roundActive,
        completedSteps: msg.state.completedSteps,
        lastFeedback: msg.state.lastFeedback,
      };
      const sound = soundForTransition(prevAudioSnap, nextSnap);
      if (sound) audio.play(sound);
      prevAudioSnap = nextSnap;
      currentState = msg.state;
      if (!msg.state.roundActive || currentStepKey(msg.state) !== lastShotStepKey) {
        if (!msg.state.roundActive) lastShotStepKey = "";
      }
      applyShapeLayout(msg.state.lanes.map((l) => l.lane));
      renderState();
    }
  },
  onPeerStatusChange: (connected, reason) => {
    peerConnected = connected;
    if (!connected && currentState && currentState.status === "playing") {
      currentState = {
        ...currentState,
        status: "disconnected",
        peerConnected: false,
        roundActive: false,
        disconnectReason: reason,
        lastFeedback: "PAUSED",
      };
    }
    renderConnection(connected, reason);
    renderState();
  },
});

function renderConnection(connected: boolean, reason?: string): void {
  connPill.textContent = connected ? "CALLER: CONNECTED" : "CALLER: DISCONNECTED";
  connPill.classList.toggle("connected", connected);
  connPill.classList.toggle("disconnected", !connected);
  if (!connected) {
    alertBanner.textContent =
      reason || "Connection to Caller screen lost. Round paused — no points awarded.";
    alertBanner.classList.add("visible");
  } else if (!currentState || currentState.status !== "disconnected") {
    alertBanner.classList.remove("visible");
  }
}

/** Moves each shape (drawing + word) to the position given by the Caller snapshot. */
function applyShapeLayout(order: readonly LaneId[]): void {
  if (order.length !== LANES.length || order.join("") === positionLanes.join("")) return;
  positionLanes = [...order];
  for (const lane of LANES) {
    const slot = laneButtons[lane].querySelector<HTMLElement>(".shape-slot");
    if (slot) slot.dataset.shapeLane = lane;
  }
  for (let i = 0; i < positionLanes.length; i++) {
    const lane = positionLanes[i];
    const btn = laneButtons[lane];
    btn.dataset.lane = lane;
    btn.setAttribute("aria-label", `${shapeName(lane)} (key ${i + 1})`);
    // The tag travels with the button, so relabel it to match its new key position.
    const tag = btn.querySelector<HTMLElement>(".lane-tag");
    if (tag) tag.textContent = String(i + 1);
    const grid = btn.parentElement;
    if (grid) grid.appendChild(btn);
  }
  renderShapeSlots();
}

function renderState(): void {
  if (!currentState) {
    for (const lane of LANES) {
      laneButtons[lane].disabled = true;
      laneButtons[lane].className = "lane-block inactive";
    }
    return;
  }

  const st = currentState;
  timeEl.textContent = `${(st.timeLeftMs / 1000).toFixed(1)}s`;
  scoreEl.textContent = String(st.score);
  streakEl.textContent = `${st.streak} (${st.longestStreak})`;
  wrongRateEl.textContent = `${st.wrongShotRatePct.toFixed(1)}%`;

  renderShooterPractice(st);
  document.body.classList.toggle("session-compact", st.status === "practice" || st.status === "playing");
  const cs = document.getElementById("shooter-callshot");
  if (cs) {
    cs.textContent =
      st.lastCallToShotMs !== null && st.status !== "waiting"
        ? `Call-to-shot: ${st.lastCallToShotMs} ms`
        : "Call-to-shot: -- ms";
  }

  if (st.status === "practice") {
    stageEl.textContent =
      st.practice?.step === "roles"
        ? "PRACTICE · READ YOUR ROLE"
        : `PRACTICE · ROUND ${st.practice?.roundIndex ?? 1}/2 · NOT SCORED`;
  } else if (st.status === "waiting") {
    stageEl.textContent = `READY (${st.pairName}) · WAITING FOR CALLER TO START`;
  } else if (st.status === "disconnected") {
    stageEl.textContent = "PAUSED — CONNECTION LOST";
  } else if (st.status === "finished") {
    stageEl.textContent = "MATCH FINISHED";
  } else {
    const stepSuffix = st.requiredSteps === 2 ? ` · TARGET ${Math.min(st.completedSteps + 1, 2)}/2` : "";
    const fin = st.finalStretchLabel ? ` · ${st.finalStretchLabel}` : "";
    stageEl.textContent = `${st.stageTitle} · ROUND #${st.roundNumber}${stepSuffix} · PACE ${st.paceLevel}/5${fin}`;
  }

  const badge = shooterBadge({
    status: st.status,
    roundActive: st.roundActive,
    lastFeedback: st.lastFeedback,
    tier: st.summary?.tier ?? null,
  });
  feedbackEl.className = badge.tone ? `feedback-badge ${badge.tone}` : "feedback-badge";
  feedbackEl.textContent = badge.text;

  if (st.status === "disconnected" || !peerConnected) {
    alertBanner.textContent =
      st.disconnectReason || "Connection lost between Caller and Shooter. Round paused, no points awarded.";
    alertBanner.classList.add("visible");
  } else {
    alertBanner.classList.remove("visible");
  }

  for (const laneInfo of st.lanes) {
    const btn = laneButtons[laneInfo.lane];
    const canShoot =
      peerConnected &&
      (((st.status === "playing" || st.status === "practice") && laneInfo.active) || st.status === "reminder_pause");
    btn.disabled = !canShoot;
    btn.classList.remove("inactive", "state-hit", "state-wrong");
    if (!canShoot && laneInfo.visualState === "idle") {
      btn.classList.add("inactive");
    } else if (laneInfo.visualState === "hit") {
      btn.classList.add("state-hit");
    } else if (laneInfo.visualState === "wrong") {
      btn.classList.add("state-wrong");
    }
    btn.classList.toggle("shape-hidden", laneInfo.hidden === true);
    const keyNumber = positionLanes.indexOf(laneInfo.lane) + 1;
    btn.setAttribute(
        "aria-label",
        laneInfo.hidden === true ? `Hidden shape, key ${keyNumber}` : `${shapeName(laneInfo.lane)} (key ${keyNumber})`
    );
  }

  if (st.status === "finished" && st.summary) {
    const s = st.summary;
    summaryCard.style.display = "block";
    summaryGrid.innerHTML = `
      <div class="tier-badge" id="shooter-tier" style="grid-column: 1 / -1">TIER: ${s.tier ?? "ROOKIE"}</div>
      <div class="hud-box"><div class="hud-label">Final stretch</div><div class="hud-val" style="font-size:16px">${escapeHtml((s.finalVariants ?? []).join(" + ") || "--")}</div></div>
      <div class="hud-box"><div class="hud-label">HOLD kept / shot</div><div class="hud-val">${s.holdOk ?? 0} / ${s.holdFails ?? 0}</div></div>
      <div class="hud-box"><div class="hud-label">Pair</div><div class="hud-val" style="font-size:20px">${escapeHtml(s.pairName)}</div></div>
      <div class="hud-box"><div class="hud-label">Final Score</div><div class="hud-val">${s.score}</div></div>
      <div class="hud-box"><div class="hud-label">Median call-to-shot time</div><div class="hud-val">${fmtMs(s.medianLatencyMs)}</div></div>
      <div class="hud-box"><div class="hud-label">P90 call-to-shot time</div><div class="hud-val">${fmtMs(s.p90LatencyMs)}</div></div>
      <div class="hud-box"><div class="hud-label">Wrong Shot Rate</div><div class="hud-val">${s.wrongShotRatePct.toFixed(1)}%</div></div>
      <div class="hud-box"><div class="hud-label">Longest Streak</div><div class="hud-val">${s.longestStreak}</div></div>
      <div class="hud-box"><div class="hud-label">Auto-Reset</div><div class="hud-val">${s.autoResetRemainingSec !== null ? s.autoResetRemainingSec + "s" : "Manual"}</div></div>
    `;
  } else {
    summaryCard.style.display = "none";
  }
}

function currentStepKey(st: ShooterPublicState): string {
  return `${st.matchId}:${st.status}:${st.roundNumber}:${st.completedSteps}`;
}

function sendReminderWake(): void {
  if (!peerConnected || !currentState || currentState.status !== "reminder_pause") return;
  const now = Date.now();
  sync.send({
    type: "REMINDER_WAKE",
    room,
    matchId: currentState.matchId,
    pressedAtMs: now,
    sentAtMs: now,
  });
}

function sendShot(lane: LaneId): void {
  if (!peerConnected || !currentState) return;
  if (currentState.status === "reminder_pause") {
    sendReminderWake();
    return;
  }
  if ((currentState.status !== "playing" && currentState.status !== "practice") || !currentState.roundActive) {
    return;
  }
  const stepKey = currentStepKey(currentState);
  if (stepKey === lastShotStepKey) return;
  lastShotStepKey = stepKey;
  sync.send({
    type: "SHOOTER_SHOT",
    room,
    matchId: currentState.matchId,
    roundNumber: currentState.roundNumber,
    lane,
    shooterPressedAtMs: Date.now(),
  });
}

for (const lane of LANES) {
  laneButtons[lane].addEventListener("click", () => sendShot(lane));
}

window.addEventListener("keydown", (ev) => {
  if (isPracticeSkipKey(ev) && currentState?.status === "practice") {
    sync.send({ type: "PRACTICE_SKIP", room, sentAtMs: Date.now() });
    return;
  }
  const idx = resolveShotKeyPosition(ev);
  if (idx !== null && positionLanes[idx]) {
    ev.preventDefault();
    sendShot(positionLanes[idx]);
  }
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

renderConnection(false, "Open the Caller screen in a second window to connect.");
sync.start();

function renderShooterPractice(st: ShooterPublicState): void {
  const panel = document.getElementById("shooter-practice");
  if (!panel) return;
  const pr = st.practice;
  const show = st.status === "practice" && pr !== null;
  panel.hidden = !show;
  if (!show || !pr) return;
  const role = document.getElementById("shooter-role-line");
  if (role) role.textContent = SHOOTER_ROLE_LINE;
  const kicker = document.getElementById("shooter-practice-kicker");
  const progress = document.getElementById("shooter-practice-progress");
  if (pr.step === "roles") {
    if (kicker) kicker.textContent = "PRACTICE · ABOUT 15 SECONDS";
    if (progress) progress.textContent = "Then 2 practice rounds that are not scored. The match starts after 2 correct shots.";
  } else {
    if (kicker) kicker.textContent = `PRACTICE ROUND ${pr.roundIndex}/2 · NOT SCORED`;
    if (progress) {
      progress.textContent =
        st.lastFeedback === "PRACTICE_RETRY"
          ? "Not that one. Listen again and press 1–4."
          : `Cleared ${pr.cleared}/2. Listen, then press 1–4.`;
    }
  }
}
