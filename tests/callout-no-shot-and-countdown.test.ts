import { describe, expect, it } from "vitest";
import {
  CALLOUT_SCORING,
  COUNTDOWN_MS,
  CalloutEngine,
  NO_SHOT_REMINDER_THRESHOLD,
  REMINDER_PAUSE_MS,
} from "../src/callout/engine";
import { buildMatchPlan } from "../src/callout/seed";

function started(seed: number, options?: { countdown?: boolean; matchDurationSec?: number }) {
  const e = new CalloutEngine({
    seed,
    config: options?.matchDurationSec ? { matchDurationSec: options.matchDurationSec } : undefined,
  });
  e.setPeerConnected(true, 0);
  e.startMatch(1000, "PAIR", { countdown: options?.countdown });
  return e;
}

describe("0-hit scoring guard and HOLD gate (A3)", () => {
  it("awards 0 points for HOLD rounds before the first hit and scores 0 overall with recordable=false", () => {
    // Pick a seed that has a HOLD round in the opening stream
    let seed = 1;
    while (!buildMatchPlan(seed).streams.opening.slice(0, 5).some((r) => r.kind === "hold")) seed++;
    const e = started(seed, { matchDurationSec: 20 });
    // Let the match run without any shots until timeout/reminder ends it
    let now = 1000;
    for (; now <= 45_000; now += 50) {
      e.tick(now);
      if (e.getCallerSnapshot(now).status === "finished") break;
    }
    const snap = e.getCallerSnapshot(now);
    expect(snap.status).toBe("finished");
    expect(snap.hits).toBe(0);
    expect(snap.score).toBe(0);
    expect(snap.summary?.score).toBe(0);
    expect(snap.summary?.recordable).toBe(false);
  });

  it("awards HOLD bonus (+50) once the match has at least one hit", () => {
    let seed = 1;
    while (
      buildMatchPlan(seed).streams.opening[0].kind !== "normal" ||
      buildMatchPlan(seed).streams.opening[1].kind !== "hold"
    ) {
      seed++;
    }
    const e = started(seed);
    const r1 = e.getCallerSnapshot(1000);
    expect(e.handleShooterShot(r1.currentTargetLane!, 1600, 1600)).toEqual({ accepted: true, outcome: "hit" });
    const scoreAfterHit = e.getCallerSnapshot(1600).score;
    expect(scoreAfterHit).toBeGreaterThan(0);

    // Let round 2 (HOLD) pass without shooting
    let holdEndedAt = 1600;
    for (let t = 1650; t < 8000; t += 50) {
      e.tick(t);
      if (e.getCallerSnapshot(t).lastFeedback === "HOLD_OK") {
        holdEndedAt = t;
        break;
      }
    }
    expect(e.getCallerSnapshot(holdEndedAt).score).toBe(scoreAfterHit + CALLOUT_SCORING.HOLD_BONUS);
  });
});

describe("no-shot reminder and 20s pause (A2)", () => {
  it("shows light reminder after 1st target timeout, pauses after 3rd even with HOLD interleaved, once per match", () => {
    // Find a seed with HOLD interleaved inside the first 4 rounds
    let seed = 1;
    while (
      buildMatchPlan(seed).streams.opening[0].kind !== "normal" ||
      buildMatchPlan(seed).streams.opening[1].kind !== "hold" ||
      buildMatchPlan(seed).streams.opening[2].kind === "hold" ||
      buildMatchPlan(seed).streams.opening[3].kind === "hold"
    ) {
      seed++;
    }
    const e = started(seed);
    let sawLightReminder = false;
    let pausedAt: number | null = null;
    let targetTimeouts = 0;

    for (let t = 1000; t < 25_000; t += 20) {
      e.tick(t);
      const s = e.getShooterSnapshot(t);
      const c = e.getCallerSnapshot(t);
      if (s.noShotLightReminder) sawLightReminder = true;
      targetTimeouts = c.timeouts;
      if (s.status === "reminder_pause") {
        pausedAt = t;
        break;
      }
    }

    expect(sawLightReminder).toBe(true);
    expect(targetTimeouts).toBe(NO_SHOT_REMINDER_THRESHOLD);
    expect(pausedAt).not.toBeNull();
    const frozenTimeLeft = e.getShooterSnapshot(pausedAt!).timeLeftMs;

    // Clock stays frozen during reminder_pause
    e.tick(pausedAt! + 5000);
    expect(e.getShooterSnapshot(pausedAt! + 5000).timeLeftMs).toBe(frozenTimeLeft);
    expect(e.getShooterSnapshot(pausedAt! + 5000).reminderPauseRemainingSec).toBe(15);

    // Wake right before 20s limit (at 19.95s): does NOT shoot old turn, opens new turn
    const wakeAt = pausedAt! + REMINDER_PAUSE_MS - 50;
    const wake = e.wakeFromReminderPause(wakeAt, wakeAt);
    expect(wake).toEqual({ accepted: true });
    const afterWake = e.getCallerSnapshot(wakeAt);
    expect(afterWake.status).toBe("playing");
    expect(afterWake.hits).toBe(0);
    expect(afterWake.wrongShots).toBe(0);
    expect(afterWake.roundActive).toBe(false);

    // Advance into new turn
    e.tick(wakeAt + 500);
    expect(e.getCallerSnapshot(wakeAt + 500).roundActive).toBe(true);
    expect(e.getCallerSnapshot(wakeAt + 500).roundNumber).toBeGreaterThan(4);

    // Pause happens at most ONCE per match: 3 more timeouts do NOT pause again
    let pausedAgain = false;
    for (let t = wakeAt + 550; t < wakeAt + 18_000; t += 50) {
      e.tick(t);
      if (e.getCallerSnapshot(t).status === "reminder_pause") {
        pausedAgain = true;
        break;
      }
    }
    expect(pausedAgain).toBe(false);
  });

  it("ends with 0 points and recordable=false if pressed at or after the 20s limit", () => {
    const e = started(1);
    let pausedAt = 0;
    for (let t = 1000; t < 25_000; t += 20) {
      e.tick(t);
      if (e.getCallerSnapshot(t).status === "reminder_pause") {
        pausedAt = t;
        break;
      }
    }
    expect(pausedAt).toBeGreaterThan(0);
    const atLimit = pausedAt + REMINDER_PAUSE_MS;
    const res = e.wakeFromReminderPause(atLimit, atLimit);
    expect(res).toEqual({ accepted: false, timedOut: true });
    const fin = e.getCallerSnapshot(atLimit);
    expect(fin.status).toBe("finished");
    expect(fin.score).toBe(0);
    expect(fin.summary?.recordable).toBe(false);
    expect(fin.summary?.endedByNoShotTimeout).toBe(true);
  });

  it("preserves reminder_pause across disconnect and reconnect", () => {
    const e = started(1);
    let pausedAt = 0;
    for (let t = 1000; t < 25_000; t += 20) {
      e.tick(t);
      if (e.getCallerSnapshot(t).status === "reminder_pause") {
        pausedAt = t;
        break;
      }
    }
    e.handleDisconnect("Lost", pausedAt + 5000);
    expect(e.getCallerSnapshot(pausedAt + 5000).status).toBe("disconnected");
    e.handleReconnect(pausedAt + 10_000);
    const rec = e.getCallerSnapshot(pausedAt + 10_000);
    expect(rec.status).toBe("reminder_pause");
    expect(rec.reminderPauseRemainingSec).toBe(15);
  });
});

describe("3-2-1 countdown (C9)", () => {
  it("counts 3 -> 2 -> 1 -> playing and ignores shots during countdown", () => {
    const e = started(1, { countdown: true });
    expect(e.getShooterSnapshot(1000).status).toBe("countdown");
    expect(e.getShooterSnapshot(1000).countdownValue).toBe(3);
    expect(e.handleShooterShot("A", 1200, 1200)).toEqual({ accepted: false });

    e.tick(2100);
    expect(e.getShooterSnapshot(2100).countdownValue).toBe(2);

    e.tick(3100);
    expect(e.getShooterSnapshot(3100).countdownValue).toBe(1);

    e.tick(1000 + COUNTDOWN_MS);
    const playing = e.getShooterSnapshot(1000 + COUNTDOWN_MS);
    expect(playing.status).toBe("playing");
    expect(playing.countdownValue).toBeNull();
    expect(playing.roundActive).toBe(true);
  });
});
