import { describe, expect, it } from "vitest";
import { isShooterWindowLocation } from "../src/callout/ui-helpers";

describe("Shooter window recovered by name after the Caller reloads", () => {
  it("accepts the existing Shooter page, with or without a query string", () => {
    expect(isShooterWindowLocation("http://127.0.0.1:8765/callout-shooter.html", "/callout-shooter.html")).toBe(true);
    expect(
      isShooterWindowLocation(
        "http://127.0.0.1:8765/callout-shooter.html?room=skyblitz-callout&playtest=1",
        "/callout-shooter.html"
      )
    ).toBe(true);
    expect(isShooterWindowLocation("https://example.test/game/callout-shooter.html", "/game/callout-shooter.html")).toBe(true);
  });

  it("rejects a newly created blank window", () => {
    expect(isShooterWindowLocation("about:blank", "/blank")).toBe(false);
    expect(isShooterWindowLocation("about:blank", "blank")).toBe(false);
    expect(isShooterWindowLocation("", "")).toBe(false);
  });

  it("rejects other pages that are not the Shooter", () => {
    expect(isShooterWindowLocation("http://127.0.0.1:8765/callout-caller.html", "/callout-caller.html")).toBe(false);
    expect(isShooterWindowLocation("http://127.0.0.1:8765/index.html", "/index.html")).toBe(false);
    expect(isShooterWindowLocation("http://127.0.0.1:8765/callout-shooter.html.bak", "/callout-shooter.html.bak")).toBe(false);
  });
});
