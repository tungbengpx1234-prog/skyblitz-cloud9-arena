import { parseCalloutConfigFromSearch } from "./config";
import { CalloutSyncChannel } from "./sync";
import { renderShapeSlots, shapeName } from "./shapes";
import { LANES, type LaneId, type ShooterPublicState } from "./types";

const params = new URLSearchParams(window.location.search);
const room = (params.get("room") ?? "skyblitz-callout").trim() || "skyblitz-callout";
const cfg = parseCalloutConfigFromSearch(window.location.search);

const roomPill = document.getElementById("shooter-room-pill") as HTMLSpanElement;
const connPill = document.getElementById("shooter-conn-pill") as HTMLSpanElement;
const openCallerLink = document.getElementById("open-caller-link") as HTMLAnchorElement;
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
let lastShiftPulseSeq = 0;
let peerConnected = false;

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
      currentState = msg.state;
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

function triggerShiftFlash(): void {
  for (const lane of LANES) {
    laneButtons[lane].classList.add("shift-flash");
  }
  window.setTimeout(() => {
    for (const lane of LANES) {
      laneButtons[lane].classList.remove("shift-flash");
    }
  }, 240);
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
    if (tag) tag.textContent = `KEY ${i + 1}`;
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

  if (st.status === "waiting") {
    stageEl.textContent = `READY (${st.pairName}) · WAITING FOR CALLER TO START`;
  } else if (st.status === "disconnected") {
    stageEl.textContent = "PAUSED — CONNECTION LOST";
  } else if (st.status === "finished") {
    stageEl.textContent = "MATCH FINISHED";
  } else {
    const stepSuffix = st.requiredSteps === 2 ? ` · TARGET ${Math.min(st.completedSteps + 1, 2)}/2` : "";
    stageEl.textContent = `${st.stageTitle} · ROUND #${st.roundNumber}${stepSuffix}`;
  }

  feedbackEl.className = "feedback-badge";
  if (st.lastFeedback === "HIT" || st.lastFeedback === "STEP_1_OK") {
    feedbackEl.classList.add("hit");
    feedbackEl.textContent = st.lastFeedback === "STEP_1_OK" ? "TARGET #1 HIT! NEXT!" : "HIT!";
  } else if (st.lastFeedback === "WRONG") {
    feedbackEl.classList.add("wrong");
    feedbackEl.textContent = "WRONG SHAPE (-150, STREAK RESET)";
  } else if (st.lastFeedback === "TIMEOUT") {
    feedbackEl.classList.add("warn");
    feedbackEl.textContent = "ROUND TIMEOUT";
  } else if (st.lastFeedback === "PAUSED") {
    feedbackEl.classList.add("wrong");
    feedbackEl.textContent = "PAUSED";
  } else {
    feedbackEl.textContent = st.status === "playing" ? "LISTEN & SHOOT" : "READY";
  }

  if (st.status === "disconnected" || !peerConnected) {
    alertBanner.textContent =
      st.disconnectReason || "Connection lost between Caller and Shooter. Round paused, no points awarded.";
    alertBanner.classList.add("visible");
  } else {
    alertBanner.classList.remove("visible");
  }

  if (st.shiftPulseSeq > lastShiftPulseSeq) {
    lastShiftPulseSeq = st.shiftPulseSeq;
    triggerShiftFlash();
  }

  for (const laneInfo of st.lanes) {
    const btn = laneButtons[laneInfo.lane];
    const canShoot = peerConnected && st.status === "playing" && laneInfo.active;
    btn.disabled = !canShoot;
    btn.classList.remove("inactive", "state-hit", "state-wrong");
    if (!canShoot && laneInfo.visualState === "idle") {
      btn.classList.add("inactive");
    } else if (laneInfo.visualState === "hit") {
      btn.classList.add("state-hit");
    } else if (laneInfo.visualState === "wrong") {
      btn.classList.add("state-wrong");
    }
  }

  if (st.status === "finished" && st.summary) {
    const s = st.summary;
    summaryCard.style.display = "block";
    summaryGrid.innerHTML = `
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

function sendShot(lane: LaneId): void {
  if (!peerConnected || !currentState || currentState.status !== "playing" || !currentState.roundActive) {
    return;
  }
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
  if (ev.repeat) return;
  // Keys select by screen position (1 = leftmost), whatever shape sits there.
  const idx = ["1", "2", "3", "4"].indexOf(ev.key);
  if (idx >= 0 && positionLanes[idx]) sendShot(positionLanes[idx]);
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
