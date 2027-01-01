import { describe, expect, it } from "vitest";
import { isPracticeSkipKey, isTypingTarget, resolveShotKeyPosition } from "../src/callout/input";

describe("Shooter shot key resolution (A1)", () => {
  it("reads ev.code Digit1-4 and Numpad1-4 first", () => {
    expect(resolveShotKeyPosition({ code: "Digit1", key: "1" })).toBe(0);
    expect(resolveShotKeyPosition({ code: "Digit2", key: "2" })).toBe(1);
    expect(resolveShotKeyPosition({ code: "Digit3", key: "3" })).toBe(2);
    expect(resolveShotKeyPosition({ code: "Digit4", key: "4" })).toBe(3);
    expect(resolveShotKeyPosition({ code: "Numpad1", key: "1" })).toBe(0);
    expect(resolveShotKeyPosition({ code: "Numpad4", key: "4" })).toBe(3);
  });

  it("handles IME key=Process and Vietnamese layout characters", () => {
    expect(resolveShotKeyPosition({ code: "Digit1", key: "Process" })).toBe(0);
    expect(resolveShotKeyPosition({ code: "Digit3", key: "Process" })).toBe(2);
    expect(resolveShotKeyPosition({ code: "Digit1", key: "ă" })).toBe(0);
    expect(resolveShotKeyPosition({ code: "Digit2", key: "â" })).toBe(1);
    expect(resolveShotKeyPosition({ code: "Digit3", key: "ê" })).toBe(2);
    expect(resolveShotKeyPosition({ code: "Digit4", key: "ô" })).toBe(3);
    expect(resolveShotKeyPosition({ code: "", key: "ă" })).toBe(0);
    expect(resolveShotKeyPosition({ code: "", key: "ô" })).toBe(3);
    expect(resolveShotKeyPosition({ code: "", key: "2" })).toBe(1);
  });

  it("ignores key repeat and modifier chords", () => {
    expect(resolveShotKeyPosition({ code: "Digit1", key: "1", repeat: true })).toBeNull();
    expect(resolveShotKeyPosition({ code: "Digit1", key: "1", ctrlKey: true })).toBeNull();
    expect(resolveShotKeyPosition({ code: "Digit1", key: "1", metaKey: true })).toBeNull();
    expect(resolveShotKeyPosition({ code: "Digit1", key: "1", altKey: true })).toBeNull();
  });

  it("ignores keys when typing inside input, textarea, select, or contentEditable", () => {
    const input = document.createElement("input");
    const textarea = document.createElement("textarea");
    const select = document.createElement("select");
    const editable = document.createElement("div");
    Object.defineProperty(editable, "isContentEditable", { value: true });
    const btn = document.createElement("button");

    expect(isTypingTarget(input)).toBe(true);
    expect(isTypingTarget(textarea)).toBe(true);
    expect(isTypingTarget(select)).toBe(true);
    expect(isTypingTarget(editable)).toBe(true);
    expect(isTypingTarget(btn)).toBe(false);

    expect(resolveShotKeyPosition({ code: "Digit1", key: "1", target: input })).toBeNull();
    expect(resolveShotKeyPosition({ code: "Digit2", key: "2", target: textarea })).toBeNull();
    expect(resolveShotKeyPosition({ code: "Digit3", key: "3", target: editable })).toBeNull();
    expect(resolveShotKeyPosition({ code: "Digit4", key: "4", target: btn })).toBe(3);
    expect(isPracticeSkipKey({ code: "KeyS", key: "s", target: input })).toBe(false);
    expect(isPracticeSkipKey({ code: "KeyS", key: "s", target: btn })).toBe(true);
  });
});
