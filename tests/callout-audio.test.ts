import { describe, expect, it } from "vitest";
import { CalloutAudio, soundForTransition } from "../src/callout/audio";

describe("CALLOUT WebAudio transitions (C10)", () => {
  it("never plays a sound when an answer/round first appears", () => {
    const idle = { status: "playing", roundNumber: 1, roundActive: false, completedSteps: 0, lastFeedback: "NONE" };
    const revealed = { status: "playing", roundNumber: 2, roundActive: true, completedSteps: 0, lastFeedback: "NONE" };
    expect(soundForTransition(idle, revealed)).toBeNull();

    const afterHit = { status: "playing", roundNumber: 1, roundActive: false, completedSteps: 1, lastFeedback: "HIT" };
    const nextReveal = { status: "playing", roundNumber: 2, roundActive: true, completedSteps: 0, lastFeedback: "HIT" };
    expect(soundForTransition(afterHit, nextReveal)).toBeNull();
  });

  it("maps hit, wrong, hold_ok, and timeout/finish to the 4 distinct sounds", () => {
    const active = { status: "playing", roundNumber: 1, roundActive: true, completedSteps: 0, lastFeedback: "NONE" };
    expect(soundForTransition(active, { ...active, roundActive: false, lastFeedback: "HIT" })).toBe("hit");
    expect(soundForTransition(active, { ...active, roundActive: true, completedSteps: 1, lastFeedback: "STEP_1_OK" })).toBe("hit");
    expect(soundForTransition(active, { ...active, roundActive: false, lastFeedback: "WRONG" })).toBe("wrong");
    expect(soundForTransition(active, { ...active, roundActive: false, lastFeedback: "HOLD_FAIL" })).toBe("wrong");
    expect(soundForTransition(active, { ...active, roundActive: false, lastFeedback: "HOLD_OK" })).toBe("hold_ok");
    expect(soundForTransition(active, { ...active, roundActive: false, lastFeedback: "TIMEOUT" })).toBe("timeout");
    expect(soundForTransition(active, { ...active, status: "finished", roundActive: false, lastFeedback: "NONE" })).toBe("timeout");
  });

  it("toggles and persists mute state safely", () => {
    const a = new CalloutAudio();
    a.setMuted(false);
    expect(a.isMuted()).toBe(false);
    expect(a.toggleMute()).toBe(true);
    expect(a.isMuted()).toBe(true);
    const b = new CalloutAudio();
    expect(b.isMuted()).toBe(true);
    a.setMuted(false);
  });
});
