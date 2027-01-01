export interface ShotKeyEventLike {
  code?: string;
  key?: string;
  repeat?: boolean;
  ctrlKey?: boolean;
  metaKey?: boolean;
  altKey?: boolean;
  target?: EventTarget | null;
}

const CODE_TO_POS: Readonly<Record<string, 0 | 1 | 2 | 3>> = {
  Digit1: 0,
  Digit2: 1,
  Digit3: 2,
  Digit4: 3,
  Numpad1: 0,
  Numpad2: 1,
  Numpad3: 2,
  Numpad4: 3,
};

const KEY_TO_POS: Readonly<Record<string, 0 | 1 | 2 | 3>> = {
  "1": 0,
  "2": 1,
  "3": 2,
  "4": 3,
  "ă": 0,
  "Ă": 0,
  "â": 1,
  "Â": 1,
  "ê": 2,
  "Ê": 2,
  "ô": 3,
  "Ô": 3,
};

/** Returns true when keyboard input is aimed at a text-entry control. */
export function isTypingTarget(target: EventTarget | null | undefined): boolean {
  if (!target || typeof target !== "object") return false;
  const el = target as { tagName?: string; isContentEditable?: boolean; closest?: (sel: string) => unknown };
  const tag = typeof el.tagName === "string" ? el.tagName.toUpperCase() : "";
  if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return true;
  if (el.isContentEditable === true) return true;
  if (typeof el.closest === "function" && el.closest("[contenteditable='true']")) return true;
  return false;
}

/**
 * Resolves a Shooter key event to a screen position (0..3).
 * Checks ev.code (Digit1-4, Numpad1-4) FIRST so Vietnamese keyboard layouts (ă â ê ô)
 * and IME composition (key === "Process") still register reliably, then falls back to ev.key.
 * Ignores key repeat, modifier shortcuts, and typing inside input fields.
 */
export function resolveShotKeyPosition(ev: ShotKeyEventLike): 0 | 1 | 2 | 3 | null {
  if (ev.repeat) return null;
  if (ev.ctrlKey || ev.metaKey || ev.altKey) return null;
  if (isTypingTarget(ev.target)) return null;

  if (typeof ev.code === "string" && ev.code in CODE_TO_POS) {
    return CODE_TO_POS[ev.code];
  }
  if (typeof ev.key === "string" && ev.key in KEY_TO_POS) {
    return KEY_TO_POS[ev.key];
  }
  return null;
}

export function isPracticeSkipKey(ev: ShotKeyEventLike): boolean {
  if (ev.repeat) return false;
  if (ev.ctrlKey || ev.metaKey || ev.altKey) return false;
  if (isTypingTarget(ev.target)) return false;
  return ev.code === "KeyS" || (typeof ev.key === "string" && ev.key.toUpperCase() === "S");
}
