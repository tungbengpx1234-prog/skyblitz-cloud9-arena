/// <reference types="vite/client" />
import shooterHtml from "../callout-shooter.html?raw";
import shooterSource from "../src/callout/shooter-main.ts?raw";
import { describe, expect, it } from "vitest";

const bodyOf = (html: string) => html.replace(/[\s\S]*<body>|<\/body>[\s\S]*/g, "");

describe("Shooter key digits", () => {
  it("shows exactly one digit on each Shooter card, matching its position", () => {
    document.body.innerHTML = bodyOf(shooterHtml);
    const cards = Array.from(document.querySelectorAll<HTMLElement>("#shooter-lanes .lane-block"));
    expect(cards).toHaveLength(4);
    cards.forEach((card, i) => {
      const tags = Array.from(card.querySelectorAll<HTMLElement>(".lane-tag"));
      expect(tags).toHaveLength(1);
      const text = (tags[0].textContent ?? "").trim();
      expect(text).toMatch(/^[1-4]$/);
      expect(text).toBe(String(i + 1));
      expect(card.textContent ?? "").not.toMatch(/KEY\s*[1-4]/);
    });
  });

  it("keeps the digit with the position when shapes are swapped", () => {
    const fn = shooterSource.slice(shooterSource.indexOf("function applyShapeLayout"));
    const body = fn.slice(0, fn.indexOf("\n}\n"));
    // The tag is relabelled from the loop index i (the new position), not from the shape.
    expect(body).toMatch(/for \(let i = 0; i < positionLanes\.length; i\+\+\)/);
    expect(body).toMatch(/tag\.textContent = String\(i \+ 1\)/);
    expect(body).not.toMatch(/KEY/);
  });

  it("keeps the digit outside the shape slot, so a hidden shape still shows it", () => {
    document.body.innerHTML = bodyOf(shooterHtml);
    const tags = Array.from(document.querySelectorAll("#shooter-lanes .lane-tag"));
    expect(tags).toHaveLength(4);
    for (const tag of tags) expect(tag.closest(".shape-slot")).toBeNull();
  });
});
