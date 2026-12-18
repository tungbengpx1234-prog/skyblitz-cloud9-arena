// Zero-asset procedural Web Audio synthesizer for arcade booth feedback.
// Safe in headless/automated browsers where AudioContext may be unavailable or suspended.

export class SoundEngine {
  private ctx: AudioContext | null = null;
  private enabled = true;

  public setEnabled(enabled: boolean): void {
    this.enabled = enabled;
  }

  public isEnabled(): boolean {
    return this.enabled;
  }

  private ensureContext(): AudioContext | null {
    if (!this.enabled || typeof window === "undefined") return null;
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return null;
    if (!this.ctx) {
      try {
        this.ctx = new AudioCtx();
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

  public playHit(combo: number, isBullseye: boolean, isClutch: boolean): void {
    const pitchBoost = Math.min(18, combo) * 26;
    const base = (isClutch ? 680 : 480) + pitchBoost;
    this.tone(base, base * 1.35, 0.09, "triangle", 0.14);
    if (isBullseye || isClutch) {
      this.tone(base * 1.5, base * 2.0, 0.12, "sine", 0.11, 0.03);
    }
  }

  public playMiss(): void {
    this.tone(175, 95, 0.08, "sine", 0.09);
  }

  public playDecoyHit(): void {
    this.tone(190, 82, 0.22, "sawtooth", 0.15);
    this.tone(140, 68, 0.22, "square", 0.08, 0.04);
  }

  public playPhaseUp(): void {
    this.tone(440, 660, 0.14, "triangle", 0.12, 0);
    this.tone(660, 880, 0.18, "triangle", 0.12, 0.09);
  }

  public playCountdownTick(isFinal: boolean): void {
    this.tone(isFinal ? 980 : 620, isFinal ? 1280 : 620, 0.07, "sine", 0.09);
  }

  public playGameOver(isNewRecord: boolean): void {
    const notes = isNewRecord ? [523.25, 659.25, 783.99, 1046.5] : [523.25, 440, 392];
    notes.forEach((n, idx) => {
      this.tone(n, n * 1.02, 0.18, "triangle", 0.13, idx * 0.09);
    });
  }
}
