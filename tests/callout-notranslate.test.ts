/// <reference types="vite/client" />
import indexHtml from "../index.html?raw";
import leaderboardHtml from "../leaderboard.html?raw";
import callerHtml from "../callout-caller.html?raw";
import shooterHtml from "../callout-shooter.html?raw";
import { describe, expect, it } from "vitest";

const PAGES: ReadonlyArray<[string, string]> = [
  ["index.html", indexHtml],
  ["leaderboard.html", leaderboardHtml],
  ["callout-caller.html", callerHtml],
  ["callout-shooter.html", shooterHtml],
];

describe("auto-translation blocking (A5)", () => {
  for (const [name, html] of PAGES) {
    it(`${name} sets translate="no" and meta google notranslate`, () => {
      expect(html).toMatch(/<html[^>]*\btranslate="no"/i);
      expect(html).toMatch(/<meta\s+name="google"\s+content="notranslate"\s*\/?>/i);
    });
  }
});
