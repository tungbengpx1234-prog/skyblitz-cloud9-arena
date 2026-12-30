import type { LaneId } from "./types";

/** Final-stretch variants (Claude spec 8204587511, item 3). Two are drawn per match. */
export type FinalVariant = "swapped" | "pair" | "denseHold" | "hidden" | "oneWord";

export const FINAL_VARIANTS: readonly FinalVariant[] = ["swapped", "pair", "denseHold", "hidden", "oneWord"];

export const VARIANT_LABELS: Readonly<Record<FinalVariant, string>> = {
  swapped: "SWAPPED SHAPES",
  pair: "TWO TARGETS IN ORDER",
  denseHold: "DENSE HOLD",
  hidden: "ONE SHAPE HIDDEN",
  oneWord: "CALLER: ONE WORD ONLY",
};

export type RoundKind = "normal" | "hold" | "change" | "pair";

export interface PlannedRound {
  kind: RoundKind;
  /** Real target(s) in shooting order. Empty for HOLD. */
  targets: LaneId[];
  /** Change-of-mind: the decoy shown as real for the first 0.5 s. */
  decoyFirst: LaneId | null;
  /** Shape order on screen, index = key position 0..3. */
  order: LaneId[];
  /** Hidden-shape variant: lane whose shape is covered on the Shooter side (never sent as an answer). */
  hidden: LaneId | null;
}

export interface MatchPlan {
  seed: number;
  seedHex: string;
  variants: FinalVariant[];
  streams: Record<PlanPhase, PlannedRound[]>;
}

const LANES: readonly LaneId[] = ["A", "B", "C", "D"];
const PLAN_LENGTH = 240;

/** Fresh 32-bit seed from the platform CSPRNG (falls back to Math.random). */
export function freshSeed(): number {
  if (typeof crypto !== "undefined" && typeof crypto.getRandomValues === "function") {
    const arr = new Uint32Array(1);
    crypto.getRandomValues(arr);
    return arr[0] >>> 0;
  }
  return Math.floor(Math.random() * 4294967296) >>> 0;
}

export function seedToHex(seed: number): string {
  return (seed >>> 0).toString(16).toUpperCase().padStart(8, "0");
}

/** mulberry32: small deterministic PRNG seeded per match. */
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function pick<T>(rng: () => number, arr: readonly T[]): T {
  const raw = rng();
  const r = Number.isFinite(raw) ? Math.max(0, Math.min(0.999999999, raw)) : 0;
  return arr[Math.floor(r * arr.length)];
}

function shuffle<T>(rng: () => number, input: readonly T[]): T[] {
  const arr = [...input];
  for (let i = arr.length - 1; i > 0; i--) {
    const raw = rng();
    const r = Number.isFinite(raw) ? Math.max(0, Math.min(0.999999999, raw)) : 0;
    const j = Math.floor(r * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

function pickLane(rng: () => number, exclude: readonly LaneId[] = []): LaneId {
  return pick(rng, LANES.filter((l) => !exclude.includes(l)));
}

export function drawVariants(rng: () => number): FinalVariant[] {
  return shuffle(rng, FINAL_VARIANTS).slice(0, 2).sort();
}

/**
 * Round 1 is always normal. Rounds 2–5 contain at least one HOLD and one change-of-mind round,
 * at positions chosen by the seed.
 */
function openingKind(index: number, rng: () => number, early: readonly RoundKind[]): RoundKind {
  if (index === 0) return "normal";
  if (index <= 4) return early[index - 1];
  const r = rng();
  if (r < 0.2) return "hold";
  if (r < 0.45) return "change";
  return "normal";
}

function middleKind(rng: () => number): RoundKind {
  const r = rng();
  if (r < 0.12) return "hold";
  if (r < 0.33999999999999997) return "change";
  return "normal";
}

function finalKind(rng: () => number, variants: readonly FinalVariant[]): RoundKind {
  const dense = variants.includes("denseHold");
  const pair = variants.includes("pair");
  const r = rng();
  const holdP = dense ? 0.5 : 0.10;
  const pairP = pair ? 0.4 : 0;
  const changeP = 0.22;
  if (r < holdP) return "hold";
  if (r < holdP + pairP) return "pair";
  if (r < holdP + pairP + changeP) return "change";
  return "normal";
}

export type PlanPhase = "opening" | "middle" | "final";

/**
 * Builds the full round plan for one match from one seed.
 * Phase is decided by elapsed match time when the round starts; within a phase the
 * next planned round of that phase is consumed in order, so the seed fixes the content.
 */
export function buildMatchPlan(seed: number, forced?: readonly FinalVariant[]): MatchPlan {
  const rng = mulberry32(seed);
  const drawn = drawVariants(rng);
  const variants = forced && forced.length > 0 ? [...forced].sort() : drawn;
  let prevOrder: LaneId[] = [...LANES];
  const openingRng = mulberry32((seed ^ 0x9e3779b9) >>> 0);
  const early: RoundKind[] = shuffle(openingRng, ["hold", "change", middleKind(openingRng), middleKind(openingRng)]);
  // Pre-generate content streams per phase so each phase has its own seeded sequence.
  const streams: Record<PlanPhase, PlannedRound[]> = { opening: [], middle: [], final: [] };
  (Object.keys(streams) as PlanPhase[]).forEach((phase) => {
    for (let i = 0; i < PLAN_LENGTH; i++) {
      const kind =
          phase === "opening" ? openingKind(i, rng, early) : phase === "middle" ? middleKind(rng) : finalKind(rng, variants);
      let targets: LaneId[] = [];
      let decoyFirst: LaneId | null = null;
      if (kind === "hold") {
        targets = [];
      } else if (kind === "pair") {
        const a = pickLane(rng);
        targets = [a, pickLane(rng, [a])];
      } else if (kind === "change") {
        const real = pickLane(rng);
        decoyFirst = pickLane(rng, [real]);
        targets = [real];
      } else {
        targets = [pickLane(rng)];
      }
      let order: LaneId[] = [...LANES];
      if (phase === "final" && variants.includes("swapped")) {
        for (let attempt = 0; attempt < 8; attempt++) {
          order = shuffle(rng, LANES);
          if (order.join("") !== prevOrder.join("")) break;
        }
        if (order.join("") === prevOrder.join("")) order = [...prevOrder.slice(1), prevOrder[0]];
      }
      prevOrder = order;
      // Hidden position is uniform over the 4 positions and independent of the real target.
      const hidden = phase === "final" && variants.includes("hidden") ? pick(rng, LANES) : null;
      streams[phase].push({ kind, targets, decoyFirst, order, hidden });
    }
  });
  return { seed: seed >>> 0, seedHex: seedToHex(seed), variants, streams };
}

