import { describe, expect, it } from "vitest";
import {
  DEFAULT_CALLOUT_CONFIG,
  normalizeCalloutConfig,
  parseCalloutConfigFromSearch,
  serializeCalloutConfigToQuery,
} from "../src/callout/config";

describe("CALLOUT configuration (lane-change cadence & target spacing)", () => {
  it("loads defaults from callout.config.json", () => {
    expect(DEFAULT_CALLOUT_CONFIG.matchDurationSec).toBe(60);
    expect(DEFAULT_CALLOUT_CONFIG.laneChangeCadenceMs).toBeGreaterThanOrEqual(300);
    expect(DEFAULT_CALLOUT_CONFIG.targetSpacingMs).toBeGreaterThanOrEqual(0);
  });

  it("overrides laneChangeCadenceMs and targetSpacingMs via query params without code changes", () => {
    const parsed = parseCalloutConfigFromSearch(
      "?laneChangeCadenceMs=950&targetSpacingMs=1100&roundTimeoutMs=6500&matchDurationSec=90"
    );
    expect(parsed.laneChangeCadenceMs).toBe(950);
    expect(parsed.targetSpacingMs).toBe(1100);
    expect(parsed.roundTimeoutMs).toBe(6500);
    expect(parsed.matchDurationSec).toBe(90);

    // Also supports short aliases
    const aliasParsed = parseCalloutConfigFromSearch("?cadence=1200&spacing=450&duration=60");
    expect(aliasParsed.laneChangeCadenceMs).toBe(1200);
    expect(aliasParsed.targetSpacingMs).toBe(450);
  });

  it("clamps out-of-range config values safely and round-trips query serialization", () => {
    const normalized = normalizeCalloutConfig({
      laneChangeCadenceMs: 50,
      targetSpacingMs: 99999,
      matchDurationSec: 5,
    });
    expect(normalized.laneChangeCadenceMs).toBe(300);
    expect(normalized.targetSpacingMs).toBe(4000);
    expect(normalized.matchDurationSec).toBe(15);

    const qs = serializeCalloutConfigToQuery(normalized, "booth-2");
    expect(qs).toContain("room=booth-2");
    expect(qs).toContain("laneChangeCadenceMs=300");
    expect(qs).toContain("targetSpacingMs=4000");
  });
});
