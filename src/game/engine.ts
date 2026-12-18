import { SoundEngine } from "./audio";
import {
  BLITZ_DURATION_SEC,
  REACTION_TOTAL_ROUNDS,
  buildSessionTelemetry,
  calculateHitScore,
  getComboMultiplier,
  getPhaseForElapsed,
} from "./scoring";
import type {
  FloatingText,
  GameMode,
  GameState,
  HitRing,
  Particle,
  PhaseInfo,
  SessionTelemetry,
  Target,
  TargetKind,
} from "./types";

export interface HudSnapshot {
  state: GameState;
  mode: GameMode;
  score: number;
  combo: number;
  multiplier: number;
  timeLeftSec: number;
  phase: PhaseInfo;
  accuracyPct: number;
  lastReactionMs: number | null;
  reactionRound: number;
  reactionTotalRounds: number;
  reactionStatus: "waiting" | "ready" | "idle";
}

export interface EngineCallbacks {
  onHudUpdate: (snapshot: HudSnapshot) => void;
  onGameOver: (telemetry: SessionTelemetry) => void;
}

export class SkyblitzEngine {
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private sound: SoundEngine;
  private callbacks: EngineCallbacks;

  private width = 960;
  private height = 560;
  private dpr = 1;

  private state: GameState = "idle";
  private mode: GameMode = "blitz";

  private rafId: number | null = null;
  private lastFrameMs = 0;
  private startTimeMs = 0;
  private lastHudBroadcastMs = 0;
  private lastCountdownWholeSec = -1;

  private score = 0;
  private combo = 0;
  private peakCombo = 0;
  private hits = 0;
  private bullseyes = 0;
  private misses = 0;
  private decoysAvoided = 0;
  private decoysHit = 0;
  private reactionSamplesMs: number[] = [];
  private lastReactionMs: number | null = null;

  private currentPhaseIndex: 1 | 2 | 3 = 1;
  private nextTargetId = 1;
  private spawnAccumulatorMs = 0;

  // Reaction Duel state
  private reactionRound = 0;
  private reactionStatus: "idle" | "waiting" | "ready" = "idle";
  private reactionWaitUntilMs = 0;

  private targets: Target[] = [];
  private particles: Particle[] = [];
  private floatingTexts: FloatingText[] = [];
  private hitRings: HitRing[] = [];

  private mouseX = -100;
  private mouseY = -100;
  private mouseInside = false;
  private crosshairRecoil = 0;
  private shakeIntensity = 0;
  private phaseBannerText = "";
  private phaseBannerAlpha = 0;
  private gridOffset = 0;

  private resizeObserver: ResizeObserver | null = null;

  constructor(canvas: HTMLCanvasElement, sound: SoundEngine, callbacks: EngineCallbacks) {
    this.canvas = canvas;
    const context = canvas.getContext("2d");
    if (!context) {
      throw new Error("Could not initialize 2D canvas context");
    }
    this.ctx = context;
    this.sound = sound;
    this.callbacks = callbacks;

    this.handleResize();
    this.bindEvents();
    this.startLoop();
  }

  private bindEvents(): void {
    this.canvas.addEventListener("pointermove", this.onPointerMove);
    this.canvas.addEventListener("pointerleave", this.onPointerLeave);
    this.canvas.addEventListener("pointerdown", this.onPointerDown);

    if (typeof ResizeObserver !== "undefined" && this.canvas.parentElement) {
      this.resizeObserver = new ResizeObserver(() => this.handleResize());
      this.resizeObserver.observe(this.canvas.parentElement);
    }
    window.addEventListener("resize", this.handleResize);
  }

  public destroy(): void {
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    this.canvas.removeEventListener("pointermove", this.onPointerMove);
    this.canvas.removeEventListener("pointerleave", this.onPointerLeave);
    this.canvas.removeEventListener("pointerdown", this.onPointerDown);
    window.removeEventListener("resize", this.handleResize);
    this.resizeObserver?.disconnect();
  }

  private handleResize = (): void => {
    const parent = this.canvas.parentElement;
    const rect = parent ? parent.getBoundingClientRect() : { width: 960, height: 560 };
    this.width = Math.max(320, Math.floor(rect.width));
    this.height = Math.max(320, Math.floor(rect.height));
    this.dpr = Math.min(2, window.devicePixelRatio || 1);

    this.canvas.width = Math.floor(this.width * this.dpr);
    this.canvas.height = Math.floor(this.height * this.dpr);
    this.canvas.style.width = `${this.width}px`;
    this.canvas.style.height = `${this.height}px`;
  };

  public start(mode: GameMode): void {
    this.mode = mode;
    this.state = "playing";
    const now = performance.now();
    this.startTimeMs = now;
    this.lastFrameMs = now;
    this.lastCountdownWholeSec = -1;

    this.score = 0;
    this.combo = 0;
    this.peakCombo = 0;
    this.hits = 0;
    this.bullseyes = 0;
    this.misses = 0;
    this.decoysAvoided = 0;
    this.decoysHit = 0;
    this.reactionSamplesMs = [];
    this.lastReactionMs = null;

    this.currentPhaseIndex = 1;
    this.spawnAccumulatorMs = 0;
    this.targets = [];
    this.particles = [];
    this.floatingTexts = [];
    this.hitRings = [];
    this.shakeIntensity = 0;

    if (mode === "blitz") {
      this.showPhaseBanner("PHASE 1 · WARM-UP SNAP");
      // Spawn two initial targets immediately for instant booth action
      this.spawnBlitzTarget(now, 1);
      this.spawnBlitzTarget(now, 1);
    } else {
      this.reactionRound = 0;
      this.scheduleNextReactionRound(now);
      this.showPhaseBanner("REACTION DUEL · 10 ROUNDS");
    }

    this.emitHud(now, true);
  }

  public resetToIdle(): void {
    this.state = "idle";
    this.targets = [];
    this.particles = [];
    this.floatingTexts = [];
    this.hitRings = [];
    this.reactionStatus = "idle";
    this.phaseBannerAlpha = 0;
    this.emitHud(performance.now(), true);
  }

  public getTargetsForTesting(): ReadonlyArray<{ id: number; kind: TargetKind; x: number; y: number; radius: number }> {
    return this.targets.map((t) => ({ id: t.id, kind: t.kind, x: t.x, y: t.y, radius: t.radius }));
  }

  public getState(): GameState {
    return this.state;
  }

  private scheduleNextReactionRound(now: number): void {
    this.reactionRound += 1;
    if (this.reactionRound > REACTION_TOTAL_ROUNDS) {
      this.finishSession(now);
      return;
    }
    this.targets = [];
    this.reactionStatus = "waiting";
    const delayMs = 750 + Math.random() * 1450;
    this.reactionWaitUntilMs = now + delayMs;
  }

  private spawnReactionTarget(now: number): void {
    this.reactionStatus = "ready";
    const margin = 72;
    const x = margin + Math.random() * Math.max(40, this.width - margin * 2);
    const y = margin + 24 + Math.random() * Math.max(40, this.height - margin * 2 - 24);
    this.targets.push({
      id: this.nextTargetId++,
      kind: "reaction_node",
      x,
      y,
      vx: 0,
      vy: 0,
      baseRadius: 36,
      radius: 36,
      spawnTime: now,
      lifetimeMs: 2400,
      points: 200,
      pulseOffset: Math.random() * Math.PI * 2,
    });
    this.sound.playCountdownTick(true);
  }

  private spawnBlitzTarget(now: number, phase: 1 | 2 | 3): void {
    const maxTargets = phase === 1 ? 3 : phase === 2 ? 4 : 5;
    if (this.targets.length >= maxTargets) return;

    const roll = Math.random();
    let kind: TargetKind = "sky_orb";
    if (phase === 1) {
      kind = roll < 0.22 ? "clutch_core" : "sky_orb";
    } else if (phase === 2) {
      if (roll < 0.22) kind = "decoy_trap";
      else if (roll < 0.5) kind = "tracker_drone";
      else if (roll < 0.68) kind = "clutch_core";
      else kind = "sky_orb";
    } else {
      if (roll < 0.2) kind = "decoy_trap";
      else if (roll < 0.48) kind = "tracker_drone";
      else if (roll < 0.72) kind = "clutch_core";
      else kind = "sky_orb";
    }

    // Never allow more than 1 decoy trap on screen at once
    if (kind === "decoy_trap" && this.targets.some((t) => t.kind === "decoy_trap")) {
      kind = "sky_orb";
    }

    const baseRadius =
      kind === "clutch_core" ? 26 : kind === "tracker_drone" ? 31 : kind === "decoy_trap" ? 30 : 35;
    const lifetimeMs =
      kind === "clutch_core"
        ? 1550
        : kind === "decoy_trap"
          ? 2000
          : phase === 3
            ? 1750
            : 2350;

    const marginX = baseRadius + 44;
    const marginTop = baseRadius + 78;
    const marginBottom = baseRadius + 44;

    let x = marginX + Math.random() * Math.max(40, this.width - marginX * 2);
    let y = marginTop + Math.random() * Math.max(40, this.height - marginTop - marginBottom);

    // Avoid overlapping existing targets
    for (let attempt = 0; attempt < 12; attempt++) {
      const overlaps = this.targets.some((t) => Math.hypot(t.x - x, t.y - y) < t.baseRadius + baseRadius + 28);
      if (!overlaps) break;
      x = marginX + Math.random() * Math.max(40, this.width - marginX * 2);
      y = marginTop + Math.random() * Math.max(40, this.height - marginTop - marginBottom);
    }

    let vx = 0;
    let vy = 0;
    if (kind === "tracker_drone") {
      const speed = phase === 3 ? 175 : 130;
      const angle = Math.random() * Math.PI * 2;
      vx = Math.cos(angle) * speed;
      vy = Math.sin(angle) * speed;
    }

    this.targets.push({
      id: this.nextTargetId++,
      kind,
      x,
      y,
      vx,
      vy,
      baseRadius,
      radius: baseRadius,
      spawnTime: now,
      lifetimeMs,
      points: kind === "clutch_core" ? 220 : kind === "tracker_drone" ? 180 : 100,
      pulseOffset: Math.random() * Math.PI * 2,
    });
  }

  private onPointerMove = (e: PointerEvent): void => {
    const rect = this.canvas.getBoundingClientRect();
    this.mouseX = e.clientX - rect.left;
    this.mouseY = e.clientY - rect.top;
    this.mouseInside = true;
  };

  private onPointerLeave = (): void => {
    this.mouseInside = false;
  };

  private onPointerDown = (e: PointerEvent): void => {
    if (this.state !== "playing") return;
    const rect = this.canvas.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;
    this.mouseX = x;
    this.mouseY = y;
    this.crosshairRecoil = 8;

    const now = performance.now();

    if (this.mode === "reaction" && this.reactionStatus === "waiting") {
      this.misses += 1;
      this.combo = 0;
      this.score = Math.max(0, this.score - 100);
      this.shakeIntensity = 7;
      this.sound.playDecoyHit();
      this.spawnFloatingText(x, y, "TOO EARLY!", "-100 · WAIT FOR FLASH", "#EF4444", 1.1);
      // Reset wait timer slightly so player learns discipline
      this.reactionWaitUntilMs = now + 800 + Math.random() * 900;
      this.emitHud(now, true);
      return;
    }

    // Find topmost hit target
    let hitIndex = -1;
    let hitDist = Infinity;
    for (let i = this.targets.length - 1; i >= 0; i--) {
      const t = this.targets[i];
      const d = Math.hypot(t.x - x, t.y - y);
      if (d <= t.radius + 5) {
        hitIndex = i;
        hitDist = d;
        break;
      }
    }

    if (hitIndex >= 0) {
      const target = this.targets[hitIndex];
      this.targets.splice(hitIndex, 1);
      const reactionMs = Math.max(60, Math.round(now - target.spawnTime));

      if (target.kind === "decoy_trap") {
        this.decoysHit += 1;
        this.combo = 0;
        this.score = Math.max(0, this.score - 250);
        this.shakeIntensity = 11;
        this.sound.playDecoyHit();
        this.spawnBurst(target.x, target.y, "#EF4444", 22);
        this.spawnRing(target.x, target.y, "#EF4444", target.radius * 2.4);
        this.spawnFloatingText(target.x, target.y, "-250", "DECOY TRAP!", "#EF4444", 1.15);
      } else {
        this.hits += 1;
        this.combo += 1;
        this.peakCombo = Math.max(this.peakCombo, this.combo);
        this.reactionSamplesMs.push(reactionMs);
        this.lastReactionMs = reactionMs;

        const calc = calculateHitScore({
          kind: target.kind,
          reactionMs,
          distanceFromCenter: hitDist,
          radius: target.radius,
          comboAfterHit: this.combo,
        });

        if (calc.isBullseye) this.bullseyes += 1;
        this.score += calc.pointsAwarded;

        const color =
          target.kind === "clutch_core"
            ? "#FACC15"
            : target.kind === "tracker_drone"
              ? "#A78BFA"
              : target.kind === "reaction_node"
                ? "#10B981"
                : "#00E5FF";

        this.sound.playHit(this.combo, calc.isBullseye, target.kind === "clutch_core");
        this.spawnBurst(target.x, target.y, color, calc.isBullseye ? 24 : 16);
        this.spawnRing(target.x, target.y, color, target.radius * (calc.isBullseye ? 2.5 : 1.9));

        const subtext = `${reactionMs}ms${calc.isBullseye ? " · BULLSEYE" : ""}`;
        this.spawnFloatingText(
          target.x,
          target.y - 6,
          `+${calc.pointsAwarded}`,
          subtext,
          calc.isBullseye ? "#FACC15" : color,
          calc.isBullseye ? 1.18 : 1.0
        );

        if (this.combo > 0 && this.combo % 10 === 0) {
          this.shakeIntensity = 6;
        }

        if (this.mode === "reaction") {
          this.scheduleNextReactionRound(now);
        } else {
          // Immediately keep arena lively
          if (this.targets.length === 0) {
            this.spawnBlitzTarget(now, this.currentPhaseIndex);
          }
        }
      }
    } else {
      // Missed shot
      this.misses += 1;
      this.combo = 0;
      this.sound.playMiss();
      this.spawnRing(x, y, "rgba(148, 163, 184, 0.55)", 22);
      this.spawnFloatingText(x, y, "MISS", undefined, "#94A3B8", 0.85);
    }

    this.emitHud(now, true);
  };

  private showPhaseBanner(text: string): void {
    this.phaseBannerText = text;
    this.phaseBannerAlpha = 1.4;
  }

  private spawnBurst(x: number, y: number, color: string, count: number): void {
    for (let i = 0; i < count; i++) {
      const angle = (Math.PI * 2 * i) / count + (Math.random() - 0.5) * 0.4;
      const speed = 90 + Math.random() * 240;
      this.particles.push({
        x,
        y,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed,
        radius: 2 + Math.random() * 3.5,
        color,
        alpha: 1,
        decay: 1.6 + Math.random() * 1.1,
      });
    }
  }

  private spawnRing(x: number, y: number, color: string, maxRadius: number): void {
    this.hitRings.push({ x, y, radius: 8, maxRadius, color, alpha: 0.9 });
  }

  private spawnFloatingText(
    x: number,
    y: number,
    text: string,
    subtext: string | undefined,
    color: string,
    scale: number
  ): void {
    this.floatingTexts.push({ x, y, vy: -52, text, subtext, color, alpha: 1, scale });
  }

  private finishSession(now: number): void {
    this.state = "gameover";
    this.targets = [];
    this.reactionStatus = "idle";
    const durationSec = (now - this.startTimeMs) / 1000;
    const telemetry = buildSessionTelemetry({
      mode: this.mode,
      score: this.score,
      hits: this.hits,
      bullseyes: this.bullseyes,
      misses: this.misses,
      decoysAvoided: this.decoysAvoided,
      decoysHit: this.decoysHit,
      reactionSamplesMs: this.reactionSamplesMs,
      peakCombo: this.peakCombo,
      durationSec,
    });
    this.emitHud(now, true);
    this.callbacks.onGameOver(telemetry);
  }

  private emitHud(now: number, force = false): void {
    if (!force && now - this.lastHudBroadcastMs < 85) return;
    this.lastHudBroadcastMs = now;

    const elapsedSec = this.state === "playing" ? (now - this.startTimeMs) / 1000 : 0;
    const timeLeftSec =
      this.mode === "blitz" ? Math.max(0, BLITZ_DURATION_SEC - elapsedSec) : 0;
    const phase = getPhaseForElapsed(elapsedSec);
    const totalShots = this.hits + this.misses + this.decoysHit;
    const accuracyPct = totalShots > 0 ? Math.round((this.hits / totalShots) * 100) : 100;

    this.callbacks.onHudUpdate({
      state: this.state,
      mode: this.mode,
      score: this.score,
      combo: this.combo,
      multiplier: getComboMultiplier(this.combo),
      timeLeftSec,
      phase,
      accuracyPct,
      lastReactionMs: this.lastReactionMs,
      reactionRound: Math.min(this.reactionRound, REACTION_TOTAL_ROUNDS),
      reactionTotalRounds: REACTION_TOTAL_ROUNDS,
      reactionStatus: this.reactionStatus,
    });
  }

  private startLoop(): void {
    const tick = (now: number) => {
      const dt = Math.min(0.05, Math.max(0.001, (now - (this.lastFrameMs || now)) / 1000));
      this.lastFrameMs = now;

      this.update(now, dt);
      this.render(now);

      this.rafId = requestAnimationFrame(tick);
    };
    this.rafId = requestAnimationFrame(tick);
  }

  private update(now: number, dt: number): void {
    this.gridOffset = (this.gridOffset + dt * 18) % 48;
    this.crosshairRecoil = Math.max(0, this.crosshairRecoil - dt * 38);
    this.shakeIntensity = Math.max(0, this.shakeIntensity - dt * 34);
    this.phaseBannerAlpha = Math.max(0, this.phaseBannerAlpha - dt * 0.72);

    // Update FX
    for (let i = this.particles.length - 1; i >= 0; i--) {
      const p = this.particles[i];
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.vx *= 0.94;
      p.vy *= 0.94;
      p.alpha -= p.decay * dt;
      if (p.alpha <= 0) this.particles.splice(i, 1);
    }

    for (let i = this.hitRings.length - 1; i >= 0; i--) {
      const r = this.hitRings[i];
      r.radius += (r.maxRadius - r.radius) * Math.min(1, dt * 13);
      r.alpha -= dt * 2.5;
      if (r.alpha <= 0) this.hitRings.splice(i, 1);
    }

    for (let i = this.floatingTexts.length - 1; i >= 0; i--) {
      const ft = this.floatingTexts[i];
      ft.y += ft.vy * dt;
      ft.alpha -= dt * 1.35;
      if (ft.alpha <= 0) this.floatingTexts.splice(i, 1);
    }

    if (this.state !== "playing") return;

    const elapsedSec = (now - this.startTimeMs) / 1000;

    if (this.mode === "blitz") {
      const timeLeft = BLITZ_DURATION_SEC - elapsedSec;
      if (timeLeft <= 0) {
        this.finishSession(now);
        return;
      }

      // Final 5-second booth buzzer ticks
      const wholeSec = Math.ceil(timeLeft);
      if (wholeSec <= 5 && wholeSec !== this.lastCountdownWholeSec) {
        this.lastCountdownWholeSec = wholeSec;
        this.sound.playCountdownTick(wholeSec === 1);
      }

      const phase = getPhaseForElapsed(elapsedSec);
      if (phase.index !== this.currentPhaseIndex) {
        this.currentPhaseIndex = phase.index;
        this.sound.playPhaseUp();
        this.showPhaseBanner(phase.name);
      }

      const spawnIntervalMs = phase.index === 1 ? 660 : phase.index === 2 ? 520 : 410;
      this.spawnAccumulatorMs += dt * 1000;
      if (this.spawnAccumulatorMs >= spawnIntervalMs) {
        this.spawnAccumulatorMs = 0;
        this.spawnBlitzTarget(now, phase.index);
      }
    } else {
      // Reaction Duel
      if (this.reactionStatus === "waiting" && now >= this.reactionWaitUntilMs) {
        this.spawnReactionTarget(now);
      }
    }

    // Update targets & expire old ones
    for (let i = this.targets.length - 1; i >= 0; i--) {
      const t = this.targets[i];
      const age = now - t.spawnTime;
      if (age >= t.lifetimeMs) {
        this.targets.splice(i, 1);
        if (t.kind === "decoy_trap") {
          this.decoysAvoided += 1;
        } else if (t.kind === "reaction_node") {
          this.misses += 1;
          this.combo = 0;
          this.scheduleNextReactionRound(now);
        } else {
          // Missed expiring target breaks combo gently
          this.combo = 0;
        }
        continue;
      }

      // Move tracking drones & bounce softly off arena walls
      if (t.vx !== 0 || t.vy !== 0) {
        t.x += t.vx * dt;
        t.y += t.vy * dt;
        const pad = t.baseRadius + 24;
        if (t.x < pad || t.x > this.width - pad) {
          t.vx *= -1;
          t.x = Math.max(pad, Math.min(this.width - pad, t.x));
        }
        if (t.y < pad + 54 || t.y > this.height - pad) {
          t.vy *= -1;
          t.y = Math.max(pad + 54, Math.min(this.height - pad, t.y));
        }
      }

      // Gentle breathing / shrinking radius for clutch cores
      const lifeRatio = 1 - age / t.lifetimeMs;
      if (t.kind === "clutch_core") {
        t.radius = t.baseRadius * (0.68 + 0.36 * lifeRatio);
      } else {
        t.radius = t.baseRadius * (0.95 + 0.05 * Math.sin(now * 0.008 + t.pulseOffset));
      }
    }

    this.emitHud(now);
  }

  private render(now: number): void {
    const ctx = this.ctx;
    ctx.save();
    ctx.scale(this.dpr, this.dpr);

    // Subtle screen shake
    if (this.shakeIntensity > 0.2) {
      const sx = (Math.random() - 0.5) * this.shakeIntensity;
      const sy = (Math.random() - 0.5) * this.shakeIntensity;
      ctx.translate(sx, sy);
    }

    // Arena background gradient
    const bgGrad = ctx.createRadialGradient(
      this.width * 0.5,
      this.height * 0.45,
      40,
      this.width * 0.5,
      this.height * 0.5,
      Math.max(this.width, this.height) * 0.78
    );
    bgGrad.addColorStop(0, "#0D1B36");
    bgGrad.addColorStop(0.6, "#071022");
    bgGrad.addColorStop(1, "#040812");
    ctx.fillStyle = bgGrad;
    ctx.fillRect(0, 0, this.width, this.height);

    // Tactical esports grid
    ctx.strokeStyle = "rgba(0, 174, 239, 0.07)";
    ctx.lineWidth = 1;
    const step = 48;
    ctx.beginPath();
    for (let x = this.gridOffset; x < this.width; x += step) {
      ctx.moveTo(x, 0);
      ctx.lineTo(x, this.height);
    }
    for (let y = this.gridOffset; y < this.height; y += step) {
      ctx.moveTo(0, y);
      ctx.lineTo(this.width, y);
    }
    ctx.stroke();

    // Subtle center arena emblem watermark
    ctx.save();
    ctx.strokeStyle = "rgba(0, 174, 239, 0.08)";
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(this.width / 2, this.height / 2, 110, 0, Math.PI * 2);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(this.width / 2, this.height / 2, 160, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();

    // Reaction Duel waiting indicator
    if (this.state === "playing" && this.mode === "reaction" && this.reactionStatus === "waiting") {
      ctx.save();
      const pulse = 0.5 + 0.5 * Math.sin(now * 0.009);
      ctx.fillStyle = `rgba(250, 204, 21, ${0.16 + pulse * 0.12})`;
      ctx.beginPath();
      ctx.arc(this.width / 2, this.height / 2, 68 + pulse * 10, 0, Math.PI * 2);
      ctx.fill();

      ctx.strokeStyle = "#FACC15";
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.arc(this.width / 2, this.height / 2, 68, 0, Math.PI * 2);
      ctx.stroke();

      ctx.fillStyle = "#FEF08A";
      ctx.font = "800 18px Inter, system-ui, sans-serif";
      ctx.textAlign = "center";
      ctx.fillText("HOLD FIRE...", this.width / 2, this.height / 2 + 6);
      ctx.restore();
    }

    // Hit rings
    for (const r of this.hitRings) {
      ctx.save();
      ctx.globalAlpha = Math.max(0, r.alpha);
      ctx.strokeStyle = r.color;
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.arc(r.x, r.y, r.radius, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }

    // Targets
    for (const t of this.targets) {
      this.renderTarget(ctx, t, now);
    }

    // Particles
    for (const p of this.particles) {
      ctx.save();
      ctx.globalAlpha = Math.max(0, p.alpha);
      ctx.fillStyle = p.color;
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.radius, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    // Floating score / ms popups
    for (const ft of this.floatingTexts) {
      ctx.save();
      ctx.globalAlpha = Math.max(0, ft.alpha);
      ctx.textAlign = "center";
      ctx.font = `800 ${Math.round(20 * ft.scale)}px Inter, system-ui, sans-serif`;
      ctx.fillStyle = ft.color;
      ctx.fillText(ft.text, ft.x, ft.y);
      if (ft.subtext) {
        ctx.font = "700 11px Inter, system-ui, sans-serif";
        ctx.fillStyle = "#E2E8F0";
        ctx.fillText(ft.subtext, ft.x, ft.y + 15);
      }
      ctx.restore();
    }

    // Phase banner callout
    if (this.phaseBannerAlpha > 0.02 && this.phaseBannerText) {
      ctx.save();
      ctx.globalAlpha = Math.min(1, this.phaseBannerAlpha);
      ctx.fillStyle = "rgba(6, 13, 26, 0.78)";
      const bw = 380;
      const bh = 44;
      const bx = (this.width - bw) / 2;
      const by = 78;
      ctx.fillRect(bx, by, bw, bh);
      ctx.strokeStyle = "#00AEEF";
      ctx.lineWidth = 1.5;
      ctx.strokeRect(bx, by, bw, bh);
      ctx.fillStyle = "#F8FAFC";
      ctx.font = "800 15px Inter, system-ui, sans-serif";
      ctx.textAlign = "center";
      ctx.fillText(this.phaseBannerText, this.width / 2, by + 27);
      ctx.restore();
    }

    // Custom esports crosshair while playing
    if (this.state === "playing" && this.mouseInside) {
      this.renderCrosshair(ctx, this.mouseX, this.mouseY);
    }

    ctx.restore();
  }

  private renderTarget(ctx: CanvasRenderingContext2D, t: Target, now: number): void {
    const lifeRatio = Math.max(0, 1 - (now - t.spawnTime) / t.lifetimeMs);

    ctx.save();
    ctx.translate(t.x, t.y);

    if (t.kind === "decoy_trap") {
      // Crimson warning trap with X symbol
      ctx.shadowColor = "rgba(239, 68, 68, 0.65)";
      ctx.shadowBlur = 18;
      ctx.fillStyle = "rgba(127, 29, 29, 0.85)";
      ctx.beginPath();
      ctx.arc(0, 0, t.radius, 0, Math.PI * 2);
      ctx.fill();

      ctx.strokeStyle = "#EF4444";
      ctx.lineWidth = 3;
      ctx.stroke();

      // Draw X
      ctx.shadowBlur = 0;
      ctx.strokeStyle = "#FECACA";
      ctx.lineWidth = 3.5;
      ctx.lineCap = "round";
      const s = t.radius * 0.42;
      ctx.beginPath();
      ctx.moveTo(-s, -s);
      ctx.lineTo(s, s);
      ctx.moveTo(s, -s);
      ctx.lineTo(-s, s);
      ctx.stroke();
    } else {
      const palette =
        t.kind === "clutch_core"
          ? { main: "#FACC15", inner: "#FEF9C3", glow: "rgba(250, 204, 21, 0.7)" }
          : t.kind === "tracker_drone"
            ? { main: "#8B5CF6", inner: "#EDE9FE", glow: "rgba(139, 92, 246, 0.7)" }
            : t.kind === "reaction_node"
              ? { main: "#10B981", inner: "#D1FAE5", glow: "rgba(16, 185, 129, 0.75)" }
              : { main: "#00AEEF", inner: "#E0F7FF", glow: "rgba(0, 174, 239, 0.75)" };

      // Outer lifetime arc
      ctx.strokeStyle = palette.main;
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.arc(0, 0, t.radius + 7, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * lifeRatio);
      ctx.stroke();

      // Main orb
      ctx.shadowColor = palette.glow;
      ctx.shadowBlur = 20;
      const grad = ctx.createRadialGradient(-t.radius * 0.25, -t.radius * 0.25, 2, 0, 0, t.radius);
      grad.addColorStop(0, palette.inner);
      grad.addColorStop(0.45, palette.main);
      grad.addColorStop(1, "rgba(6, 13, 26, 0.92)");
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.arc(0, 0, t.radius, 0, Math.PI * 2);
      ctx.fill();

      ctx.strokeStyle = "#FFFFFF";
      ctx.lineWidth = 1.6;
      ctx.stroke();

      // Bullseye core pip
      ctx.shadowBlur = 0;
      ctx.fillStyle = "#FFFFFF";
      ctx.beginPath();
      ctx.arc(0, 0, Math.max(4, t.radius * 0.18), 0, Math.PI * 2);
      ctx.fill();
    }

    ctx.restore();
  }

  private renderCrosshair(ctx: CanvasRenderingContext2D, x: number, y: number): void {
    const gap = 6 + this.crosshairRecoil;
    const len = 10;
    ctx.save();
    ctx.strokeStyle = "#00E5FF";
    ctx.lineWidth = 2;
    ctx.shadowColor = "rgba(0, 229, 255, 0.8)";
    ctx.shadowBlur = 6;

    ctx.beginPath();
    ctx.moveTo(x - gap - len, y);
    ctx.lineTo(x - gap, y);
    ctx.moveTo(x + gap, y);
    ctx.lineTo(x + gap + len, y);
    ctx.moveTo(x, y - gap - len);
    ctx.lineTo(x, y - gap);
    ctx.moveTo(x, y + gap);
    ctx.lineTo(x, y + gap + len);
    ctx.stroke();

    ctx.fillStyle = "#FFFFFF";
    ctx.beginPath();
    ctx.arc(x, y, 2, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }
}
