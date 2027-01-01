export type CalloutSoundKind = "hit" | "wrong" | "hold_ok" | "timeout";

export interface SoundTransitionSnapshot {
  status: string;
  roundNumber: number;
  roundActive: boolean;
  completedSteps: number;
  lastFeedback: string;
}

const MUTE_KEY = "skyblitz_callout_muted_v1";

/**
 * Pure transition detector for the 4 CALLOUT sounds (C10).
 * Sounds fire ONLY after a player action or after a turn/match ends — NEVER when an answer first appears.
 */
export function soundForTransition(
  prev: SoundTransitionSnapshot | null,
  next: SoundTransitionSnapshot
): CalloutSoundKind | null {
  if (!prev) return null;

  // Never play on target reveal (new round becoming active with no new shot)
  if (next.roundActive && next.lastFeedback !== "STEP_1_OK") {
    return null;
  }

  // Match just finished
  if (prev.status !== "finished" && next.status === "finished") {
    return "timeout";
  }

  // New feedback produced on a round end or step completion
  const feedbackChanged =
    next.lastFeedback !== prev.lastFeedback ||
    next.roundNumber !== prev.roundNumber ||
    next.completedSteps !== prev.completedSteps ||
    (prev.roundActive && !next.roundActive);

  if (!feedbackChanged) return null;

  switch (next.lastFeedback) {
    case "HIT":
    case "STEP_1_OK":
    case "PRACTICE_OK":
      return "hit";
    case "WRONG":
    case "HOLD_FAIL":
    case "PRACTICE_RETRY":
      return "wrong";
    case "HOLD_OK":
      return "hold_ok";
    case "TIMEOUT":
      return "timeout";
    default:
      return null;
  }
}

export class CalloutAudio {
  private ctx: AudioContext | null = null;
  private muted: boolean;

  constructor() {
    this.muted = this.readStoredMute();
  }

  private readStoredMute(): boolean {
    try {
      return typeof localStorage !== "undefined" && localStorage.getItem(MUTE_KEY) === "1";
    } catch {
      return false;
    }
  }

  private writeStoredMute(val: boolean): void {
    try {
      if (typeof localStorage !== "undefined") {
        localStorage.setItem(MUTE_KEY, val ? "1" : "0");
      }
    } catch {
      // ignore storage errors
    }
  }

  isMuted(): boolean {
    return this.muted;
  }

  setMuted(muted: boolean): void {
    this.muted = muted;
    this.writeStoredMute(muted);
  }

  toggleMute(): boolean {
    this.setMuted(!this.muted);
    return this.muted;
  }

  private ensureContext(): AudioContext | null {
    if (this.muted) return null;
    if (typeof window === "undefined") return null;
    if (!this.ctx) {
      const Ctx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!Ctx) return null;
      try {
        this.ctx = new Ctx();
      } catch {
        return null;
      }
    }
    if (this.ctx.state === "suspended") {
      this.ctx.resume().catch(() => {});
    }
    return this.ctx;
  }

  private tone(
    freqStart: number,
    freqEnd: number,
    durationSec: number,
    type: OscillatorType,
    gainPeak: number,
    delaySec = 0
  ): void {
    const ctx = this.ensureContext();
    if (!ctx) return;

    const now = ctx.currentTime + delaySec;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();

    osc.type = type;
    osc.frequency.setValueAtTime(freqStart, now);
    osc.frequency.exponentialRampToValueAtTime(Math.max(40, freqEnd), now + durationSec);

    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(gainPeak, now + 0.01);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + durationSec);

    osc.connect(gain);
    gain.connect(ctx.destination);

    osc.start(now);
    osc.stop(now + durationSec + 0.02);
  }

  play(kind: CalloutSoundKind): void {
    if (this.muted) return;
    switch (kind) {
      case "hit":
        this.tone(540, 810, 0.09, "triangle", 0.14);
        break;
      case "wrong":
        this.tone(185, 88, 0.16, "sawtooth", 0.13);
        break;
      case "hold_ok":
        this.tone(440, 520, 0.08, "sine", 0.1, 0);
        this.tone(660, 740, 0.1, "sine", 0.1, 0.07);
        break;
      case "timeout":
        this.tone(330, 220, 0.14, "triangle", 0.11, 0);
        this.tone(220, 165, 0.16, "triangle", 0.1, 0.12);
        break;
    }
  }
}
