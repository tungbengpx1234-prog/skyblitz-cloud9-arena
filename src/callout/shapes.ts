import { LANE_SHAPES, type LaneId, type ShapeName } from "./types";

/**
 * Simple original hand-drawn-style SVG shapes (stroke only, currentColor),
 * so the shapes never rely on colour alone. Keyed by lane id.
 */
const SHAPE_PATHS: Record<LaneId, string> = {
  // Crescent moon
  A: '<path d="M60 12a38 38 0 1 0 22 68A30 30 0 0 1 60 12z"/>',
  // Zig-zag lightning bolt
  B: '<path d="M56 6 24 54h24l-8 40 36-52H52z"/>',
  // Fish with tail and eye
  C: '<path d="M14 50c16-26 52-26 70 0-18 26-54 26-70 0z"/><path d="M84 50l14-16v32z"/><circle cx="34" cy="46" r="3" fill="currentColor"/>',
  // Key with round bow and two teeth
  D: '<circle cx="30" cy="50" r="16"/><path d="M46 50h48M80 50v14M92 50v10"/>',
};

export function shapeSvg(lane: LaneId): string {
  return `<svg class="shape-svg" viewBox="0 0 100 100" role="img" aria-label="${LANE_SHAPES[lane]}" fill="none" stroke="currentColor" stroke-width="7" stroke-linejoin="round" stroke-linecap="round">${SHAPE_PATHS[lane]}</svg>`;
}

/** Fills every element carrying data-shape-lane with its drawing + word. */
export function renderShapeSlots(root: ParentNode = document): void {
  for (const el of Array.from(root.querySelectorAll<HTMLElement>("[data-shape-lane]"))) {
    const lane = el.dataset.shapeLane as LaneId;
    el.innerHTML = `${shapeSvg(lane)}<span class="shape-word">${LANE_SHAPES[lane]}</span>`;
  }
}

export function shapeName(lane: LaneId): ShapeName {
  return LANE_SHAPES[lane];
}
