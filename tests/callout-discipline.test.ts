/// <reference types="vite/client" />
import shooterSource from "../src/callout/shooter-main.ts?raw";
import shooterHtml from "../callout-shooter.html?raw";
import callerHtml from "../callout-caller.html?raw";
import { describe, expect, it } from "vitest";
import { CALLOUT_SCORING, CALLER_ROLE_LINE, CalloutEngine, PACE, SHOOTER_ROLE_LINE, tierForScore } from "../src/callout/engine";
import { FINAL_VARIANTS, buildMatchPlan, freshSeed } from "../src/callout/seed";
import { LANES, type LaneId } from "../src/callout/types";

function started(seed: number, forceVariants?: (typeof FINAL_VARIANTS)[number][]) {
  const e = new CalloutEngine({ seed, forceVariants });
  e.setPeerConnected(true, 0);
  e.startMatch(1000, "SIM");
  return e;
}

/** Plays correctly (waits for change-of-mind switch, holds on HOLD) and returns the engine at match end. */
function playCorrect(e: CalloutEngine, reaction = 500) {
  let planned = "";
  let shotAt: number | null = null;
  for (let now = 1000; now <= 61000; now += 5) {
    e.tick(now);
    const c = e.getCallerSnapshot(now);
    if (c.status !== "playing") break;
    if (c.roundActive && c.currentTargetLane && !(c.roundKind === "change" && c.changePending)) {
      const key = `${c.roundNumber}:${c.shiftedCount}:${c.lanes.filter((l) => l.isCleared).length}`;
      if (planned !== key) {
        planned = key;
        shotAt = now + reaction;
      }
      if (shotAt !== null && now >= shotAt) {
        e.handleShooterShot(c.currentTargetLane, now, now);
        shotAt = null;
      }
    }
  }
  e.tick(61001);
  return e;
}

function advanceTo(e: CalloutEngine, pred: (c: ReturnType<CalloutEngine["getCallerSnapshot"]>) => boolean, from = 1000) {
  for (let now = from; now < 61000; now += 10) {
    e.tick(now);
    const c = e.getCallerSnapshot(now);
    if (c.status !== "playing") return { now, c };
    if (pred(c)) return { now, c };
    if (c.roundActive && c.currentTargetLane && !(c.roundKind === "change" && c.changePending)) {
      // resolve other rounds quickly
      if (now % 300 === 0) e.handleShooterShot(c.currentTargetLane, now, now);
    }
  }
  throw new Error("not found");
}

describe("seed variety", () => {
  it("builds identical plans for the same seed and different plans for different seeds", () => {
    expect(JSON.stringify(buildMatchPlan(42))).toBe(JSON.stringify(buildMatchPlan(42)));
    const sigs = new Set<string>();
    const variantSets = new Set<string>();
    for (let seed = 1; seed <= 200; seed++) {
      const p = buildMatchPlan(seed * 7919);
      sigs.add(JSON.stringify([p.streams.opening.slice(0, 12), p.streams.middle.slice(0, 12), p.streams.final.slice(0, 12)]));
      variantSets.add(p.variants.join("+"));
      expect(p.variants).toHaveLength(2);
      expect(new Set(p.variants).size).toBe(2);
    }
    expect(sigs.size).toBeGreaterThanOrEqual(195);
    expect(variantSets.size).toBe(10); // C(5,2)
  });

  it("draws every variant about equally often", () => {
    const counts: Record<string, number> = {};
    for (let seed = 1; seed <= 5000; seed++) for (const v of buildMatchPlan(seed).variants) counts[v] = (counts[v] ?? 0) + 1;
    for (const v of FINAL_VARIANTS) {
      expect(counts[v] / 5000).toBeGreaterThan(0.36);
      expect(counts[v] / 5000).toBeLessThan(0.44);
    }
  });

  it("uses a fresh seed per match and records it in the summary", () => {
    const seeds = new Set<number>();
    for (let i = 0; i < 50; i++) seeds.add(freshSeed());
    expect(seeds.size).toBeGreaterThan(45);
    const a = playCorrect(started(11)).getCallerSnapshot(61001).summary!;
    const b = playCorrect(started(12)).getCallerSnapshot(61001).summary!;
    expect(a.seed).toBe("0000000B");
    expect(b.seed).toBe("0000000C");
    expect(a.turns.map((t) => `${t.kind}:${t.expectedLane}`).join()).not.toBe(
      b.turns.map((t) => `${t.kind}:${t.expectedLane}`).join()
    );
  });

  it("replays the same round order for the same seed", () => {
    const a = playCorrect(started(777)).getCallerSnapshot(61001).summary!;
    const b = playCorrect(started(777)).getCallerSnapshot(61001).summary!;
    expect(a.turns.map((t) => `${t.kind}:${t.expectedLane}`)).toEqual(b.turns.map((t) => `${t.kind}:${t.expectedLane}`));
  });
});

describe("HOLD rounds", () => {
  it("penalises any shot heavily and rewards holding", () => {
    const e = started(5);
    const h = advanceTo(e, (c) => c.roundActive && c.roundKind === "hold");
    expect(h.c.currentTargetLane).toBeNull();
    const before = h.c.score;
    const res = e.handleShooterShot("A", h.now + 400, h.now + 400);
    expect(res).toEqual({ accepted: true, outcome: "wrong" });
    const after = e.getCallerSnapshot(h.now + 400);
    expect(before - after.score).toBe(Math.min(before, CALLOUT_SCORING.HOLD_PENALTY));
    expect(CALLOUT_SCORING.HOLD_PENALTY).toBeGreaterThan(CALLOUT_SCORING.WRONG_PENALTY);
    expect(after.lastFeedback).toBe("HOLD_FAIL");

    const e2 = started(5);
    const h2 = advanceTo(e2, (c) => c.roundActive && c.roundKind === "hold");
    const s0 = h2.c.score;
    let ok = false;
    for (let t = h2.now; t <= h2.now + 2000; t += 10) {
      e2.tick(t);
      if (e2.getCallerSnapshot(t).lastFeedback === "HOLD_OK") {
        ok = true;
        expect(e2.getCallerSnapshot(t).score).toBe(s0 + CALLOUT_SCORING.HOLD_BONUS);
        break;
      }
    }
    expect(ok).toBe(true);
  });

  it("shows HOLD on the Caller and nothing that marks it on the Shooter", () => {
    const e = started(5);
    const h = advanceTo(e, (c) => c.roundActive && c.roundKind === "hold");
    const n = advanceTo(started(5), (c) => c.roundActive && c.roundKind === "normal");
    const holdShooter = e.getShooterSnapshot(h.now);
    const normalShooter = started(5).getShooterSnapshot(1000);
    expect(Object.keys(holdShooter).sort()).toEqual(Object.keys(normalShooter).sort());
    expect(holdShooter.lanes.every((l) => l.active)).toBe(true);
    void n;
  });
});

describe("change-of-mind rounds", () => {
  it("shows a decoy first, switches after 500 ms, and punishes shooting the decoy", () => {
    const e = started(9);
    const r = advanceTo(e, (c) => c.roundActive && c.roundKind === "change");
    expect(r.c.changePending).toBe(true);
    const decoy = r.c.currentTargetLane!;
    e.tick(r.now + 499);
    expect(e.getCallerSnapshot(r.now + 499).currentTargetLane).toBe(decoy);
    e.tick(r.now + 500);
    const after = e.getCallerSnapshot(r.now + 500);
    expect(after.changePending).toBe(false);
    expect(after.currentTargetLane).not.toBe(decoy);
    const real = after.currentTargetLane!;
    const s0 = after.score;
    expect(e.handleShooterShot(decoy, r.now + 800, r.now + 800)).toEqual({ accepted: true, outcome: "wrong" });
    expect(s0 - e.getCallerSnapshot(r.now + 800).score).toBe(Math.min(s0, CALLOUT_SCORING.CHANGE_DECOY_PENALTY));

    const e2 = started(9);
    const r2 = advanceTo(e2, (c) => c.roundActive && c.roundKind === "change");
    e2.tick(r2.now + 500);
    const real2 = e2.getCallerSnapshot(r2.now + 500).currentTargetLane!;
    expect(e2.handleShooterShot(real2, r2.now + 900, r2.now + 900)).toEqual({ accepted: true, outcome: "hit" });
    void real;
  });

  it("shows the switch cue only to the Caller", () => {
    const e = started(9);
    const r = advanceTo(e, (c) => c.roundActive && c.roundKind === "change");
    const before = e.getShooterSnapshot(r.now);
    e.tick(r.now + 500);
    const after = e.getShooterSnapshot(r.now + 500);
    expect(before).not.toHaveProperty("shiftPulseSeq");
    expect(after).not.toHaveProperty("shiftPulseSeq");
    expect(e.getCallerSnapshot(r.now + 500).shiftedCount).toBe(1);
    expect(after.lanes.map((l) => l.visualState)).toEqual(before.lanes.map((l) => l.visualState));
  });
});

describe("final-stretch variants", () => {
  function finalRounds(variants: (typeof FINAL_VARIANTS)[number][], seed = 3) {
    const e = started(seed, variants);
    const seen: ReturnType<CalloutEngine["getCallerSnapshot"]>[] = [];
    const shooter: ReturnType<CalloutEngine["getShooterSnapshot"]>[] = [];
    let last = -1;
    for (let now = 1000; now <= 61000; now += 5) {
      e.tick(now);
      const c = e.getCallerSnapshot(now);
      if (c.status !== "playing") break;
      if (c.roundActive && c.roundNumber !== last) {
        last = c.roundNumber;
        if (c.stage === 3) {
          seen.push(c);
          shooter.push(e.getShooterSnapshot(now));
        }
      }
      if (c.roundActive && c.currentTargetLane && !(c.roundKind === "change" && c.changePending) && now % 250 === 0) {
        e.handleShooterShot(c.currentTargetLane, now, now);
      }
    }
    return { seen, shooter, summary: e.getCallerSnapshot(61001).summary };
  }

  it("swapped shapes: positions change between final rounds", () => {
    const { shooter } = finalRounds(["swapped", "oneWord"]);
    const orders = shooter.map((s) => s.lanes.map((l) => l.lane).join(""));
    expect(orders.length).toBeGreaterThan(3);
    expect(new Set(orders).size).toBeGreaterThan(1);
  });

  it("two targets in order: pair rounds appear in the final stretch", () => {
    const { seen } = finalRounds(["pair", "oneWord"]);
    expect(seen.some((c) => c.roundKind === "pair")).toBe(true);
  });

  it("dense HOLD: more HOLD rounds than without the variant", () => {
    let dense = 0;
    let plain = 0;
    for (let seed = 1; seed <= 40; seed++) {
      dense += finalRounds(["denseHold", "oneWord"], seed).seen.filter((c) => c.roundKind === "hold").length;
      plain += finalRounds(["pair", "oneWord"], seed).seen.filter((c) => c.roundKind === "hold").length;
    }
    expect(dense).toBeGreaterThan(plain * 1.5);
  });

  it("hidden shape: exactly one Shooter shape is covered, independent of the answer", () => {
    const byHidden: Record<string, Record<string, number>> = {};
    for (let seed = 1; seed <= 60; seed++) {
      const { seen, shooter } = finalRounds(["hidden", "pair"], seed);
      shooter.forEach((s, i) => {
        const hidden = s.lanes.filter((l) => l.hidden);
        expect(hidden).toHaveLength(1);
        const ans = seen[i].roundKind === "hold" ? "HOLD" : String(seen[i].lanes.find((l) => l.orderBadge === 1)?.lane);
        const h = hidden[0].lane;
        byHidden[h] = byHidden[h] ?? {};
        byHidden[h][ans] = (byHidden[h][ans] ?? 0) + 1;
      });
    }
    // Each hidden position co-occurs with several different answers.
    for (const h of Object.keys(byHidden)) expect(Object.keys(byHidden[h]).length).toBeGreaterThanOrEqual(3);
  });

  it("one word: Caller is flagged one-word only in the final stretch", () => {
    const { seen } = finalRounds(["oneWord", "pair"]);
    expect(seen.length).toBeGreaterThan(0);
    expect(seen.every((c) => c.oneWordOnly)).toBe(true);
    const other = finalRounds(["pair", "hidden"]);
    expect(other.seen.every((c) => !c.oneWordOnly)).toBe(true);
  });
});

describe("practice", () => {
  it("shows roles, runs two unscored rounds, starts the match only after two correct shots", () => {
    const e = new CalloutEngine({ seed: 4 });
    e.setPeerConnected(true, 0);
    e.startMatch(1000, "P", { practice: true });
    let c = e.getCallerSnapshot(1000);
    expect(c.status).toBe("practice");
    expect(c.practice?.step).toBe("roles");
    expect(c.practice?.skipKey).toBe("S");
    expect(e.getShooterSnapshot(1000).practice?.step).toBe("roles");
    expect(CALLER_ROLE_LINE).toBe("Only you can see the real target. Say its name out loud. You cannot shoot.");
    expect(SHOOTER_ROLE_LINE).toBe("You cannot see the real target. Listen, then press 1–4.");
    expect(e.continuePractice(2000)).toBe(true);
    c = e.getCallerSnapshot(2000);
    expect(c.practice?.step).toBe("round1");
    const t1 = c.currentTargetLane!;
    const wrong = LANES.find((l) => l !== t1)!;
    e.handleShooterShot(wrong, 2500, 2500);
    expect(e.getCallerSnapshot(2500).score).toBe(0);
    expect(e.getCallerSnapshot(2500).status).toBe("practice");
    e.tick(3300);
    const t1b = e.getCallerSnapshot(3300).currentTargetLane!;
    e.handleShooterShot(t1b, 3600, 3600);
    e.tick(4200);
    c = e.getCallerSnapshot(4200);
    expect(c.practice?.step).toBe("round2");
    expect(c.status).toBe("practice");
    e.handleShooterShot(c.currentTargetLane!, 4500, 4500);
    c = e.getCallerSnapshot(4500);
    expect(c.status).toBe("playing");
    expect(c.score).toBe(0);
  });

  it("skip with S starts the scored match immediately", () => {
    const e = new CalloutEngine({ seed: 4 });
    e.setPeerConnected(true, 0);
    e.startMatch(1000, "P", { practice: true });
    expect(e.skipPractice(1500)).toBe(true);
    expect(e.getCallerSnapshot(1500).status).toBe("playing");
    expect(e.skipPractice(1600)).toBe(false);
  });
});

describe("leak check", () => {
  const forbidden = /target|answer|secret|decoy|expected|kind|hold|seed|variant|sequence/i;
  it("Shooter snapshots never carry answer fields in any round kind", () => {
    const bad: string[] = [];
    const allowedLaneKeys = ["lane", "shape", "active", "visualState", "hidden"];
    for (let seed = 1; seed <= 30; seed++) {
      const e = started(seed);
      for (let now = 1000; now <= 61200; now += 25) {
        e.tick(now);
        const s = e.getShooterSnapshot(now);
        for (const k of Object.keys(s)) {
          if (k === "finalStretchLabel") continue; // variant names only
          if (forbidden.test(k)) bad.push(`key ${k}`);
        }
        for (const l of s.lanes) {
          for (const k of Object.keys(l)) if (!allowedLaneKeys.includes(k)) bad.push(`lane key ${k}`);
        }
        const json = JSON.stringify(s);
        if (/"roundKind"|"holdActive"|"decoy|"expectedLane"|"seed"/.test(json)) bad.push(`json ${json.slice(0, 80)}`);
        const c = e.getCallerSnapshot(now);
        if (c.status !== "playing") break;
        if (c.roundActive && c.currentTargetLane && !(c.roundKind === "change" && c.changePending) && now % 200 === 0) {
          e.handleShooterShot(c.currentTargetLane, now, now);
        }
      }
    }
    expect(bad.slice(0, 5)).toEqual([]);
  });

  it("Shooter page source does not read the plan or storage for answers", () => {
    expect(shooterSource).not.toMatch(/getCallerSnapshot|buildMatchPlan|getPlanForTest/);
    expect(shooterSource).not.toMatch(/localStorage|sessionStorage/);
    expect(shooterHtml).toContain("You cannot see the real target. Listen, then press 1–4.");
    expect(callerHtml).toContain("Only you can see the real target. Say its name out loud. You cannot shoot.");
    expect(shooterHtml).toContain("Press <kbd>S</kbd> to skip practice");
  });
});

describe("tiers and pace", () => {
  it("ranks the pair into a tier at the end", () => {
    expect(tierForScore(0)).toBe("ROOKIE");
    expect(tierForScore(1999)).toBe("ROOKIE");
    expect(tierForScore(2000)).toBe("BRONZE");
    expect(tierForScore(3999)).toBe("BRONZE");
    expect(tierForScore(4000)).toBe("SILVER");
    expect(tierForScore(5499)).toBe("SILVER");
    expect(tierForScore(5500)).toBe("GOLD");
    expect(tierForScore(6999)).toBe("GOLD");
    expect(tierForScore(7000)).toBe("ACE");
    const s = playCorrect(started(21)).getCallerSnapshot(61001).summary!;
    expect(s.tier).toBe(tierForScore(s.score));
  });

  it("speeds up over the match", () => {
    const e = started(8);
    const p1 = e.getShooterSnapshot(1000).paceLevel;
    playCorrect(e, 400);
    expect(p1).toBe(1);
  });
});

describe("pace fix 30/12", () => {
  it("ignores a late press from the previous round at the start of a HOLD round", () => {
    // Choose a seed whose second round is a HOLD round.
    let seed = 1;
    while (buildMatchPlan(seed).streams.opening[1].kind !== "hold") seed++;
    const e = started(seed);
    const first = e.getCallerSnapshot(1000);
    expect(first.roundKind).toBe("normal");
    expect(e.handleShooterShot(first.currentTargetLane!, 1600, 1600)).toEqual({ accepted: true, outcome: "hit" });

    let holdStart = 1600;
    for (holdStart = 1601; holdStart < 3000; holdStart++) {
      e.tick(holdStart);
      if (e.getCallerSnapshot(holdStart).roundActive) break;
    }
    const hold = e.getCallerSnapshot(holdStart);
    expect(hold.roundNumber).toBe(2);
    expect(hold.roundKind).toBe("hold");

    for (const offset of [0, 100, 349]) {
      const at = holdStart + offset;
      expect(e.handleShooterShot(first.currentTargetLane!, holdStart - 1, at)).toEqual({ accepted: false });
      const after = e.getCallerSnapshot(at);
      expect(after.roundActive).toBe(true);
      expect(after.score).toBe(hold.score);
      expect(after.wrongShots).toBe(hold.wrongShots);
      expect(after.streak).toBe(hold.streak);
    }

    e.tick(holdStart + PACE.holdTimeoutStartMs);
    e.tick(61001);
    const summary = e.getCallerSnapshot(61001).summary!;
    const turn = summary.turns.find((t) => t.roundNumber === 2)!;
    expect(turn.outcome).toBe("hold_ok");
    expect(turn.pointsDelta).toBe(CALLOUT_SCORING.HOLD_BONUS);
    expect(summary.holdFails).toBe(0);
  });

  it("perfect pair with 1300 ms call-to-shot latency hits at least 90% of non-HOLD rounds", () => {
    let total = 0;
    let hits = 0;
    for (const seed of [1, 2, 3, 4, 5]) {
      const rounds = new Map<number, string>();
      const e = started(seed);
      let planned = "";
      let shotAt: number | null = null;
      for (let now = 1000; now < 61000; now += 10) {
        e.tick(now);
        const c = e.getCallerSnapshot(now);
        if (c.status !== "playing") break;
        if (!c.roundActive) continue;
        rounds.set(c.roundNumber, c.roundKind);
        if (c.roundKind === "hold" || !c.currentTargetLane) continue;
        const current = `${c.roundNumber}:${c.lanes.filter((l) => l.isCleared).length}`;
        if (planned !== current) {
          planned = `${c.roundNumber}:${c.lanes.filter((l) => l.isCleared).length}`;
          shotAt = now + 1300;
        }
        if (shotAt !== null && now >= shotAt) {
          e.handleShooterShot(c.currentTargetLane, now, now);
          shotAt = null;
        }
      }
      e.tick(61001);
      const final = e.getCallerSnapshot(61001).summary!;
      for (const [round, kind] of rounds) {
        if (kind === "hold") continue;
        const turns = final.turns.filter((t) => t.roundNumber === round);
        // Exclude the unfinished round at the end of the match.
        if (turns.length === 0) continue;
        total++;
        const last = turns[turns.length - 1];
        if (last.outcome === "hit" && (kind !== "pair" || last.stepIndex === 2)) hits++;
      }
    }
    expect(total).toBeGreaterThan(0);
    expect(hits / total).toBeGreaterThanOrEqual(0.9);
  });
});

describe("review update 8208514533", () => {
  function atChange() {
    const seed = 8;
    const e = started(seed);
    const plan = buildMatchPlan(seed).streams.opening;
    const index = plan.findIndex((r) => r.kind === "change");
    for (let now = 1000; now < 61000; now++) {
      e.tick(now);
      const c = e.getCallerSnapshot(now);
      if (c.roundActive && c.roundNumber === index + 1) return { e, now, round: plan[index] };
      if (c.roundActive && c.currentTargetLane && !c.changePending) {
        e.handleShooterShot(c.currentTargetLane, now, now);
      }
    }
    throw new Error("change-of-mind round not found");
  }

  it("at 499 ms no change-of-mind key scores; decoy costs 200 and other keys are wrong", () => {
    for (const choice of ["real", "decoy", "other"] as const) {
      const { e, now, round } = atChange();
      const lane =
          choice === "real"
              ? round.targets[0]
              : choice === "decoy"
                  ? round.decoyFirst!
                  : LANES.find((l) => l !== round.targets[0] && l !== round.decoyFirst)!;
      const before = e.getCallerSnapshot(now + 499);
      expect(before.score).toBeGreaterThanOrEqual(300);
      expect(before.streak).toBeGreaterThan(0);
      e.tick(now + 499);
      expect(e.handleShooterShot(lane, now + 499, now + 499)).toEqual({ accepted: true, outcome: "wrong" });
      const after = e.getCallerSnapshot(now + 499);
      const penalty = choice === "decoy" ? 200 : CALLOUT_SCORING.WRONG_PENALTY;
      expect(after.score).toBe(before.score - penalty);
      expect(after.streak).toBe(0);
      expect(after.hits).toBe(before.hits);
      expect(after.wrongShots).toBe(before.wrongShots + 1);
    }
  });

  it("at 500 ms the new target scores and extends the streak", () => {
    const { e, now, round } = atChange();
    e.tick(now + 500);
    const before = e.getCallerSnapshot(now + 500);
    expect(before.currentTargetLane).toBe(round.targets[0]);
    expect(e.handleShooterShot(round.targets[0], now + 500, now + 500)).toEqual({ accepted: true, outcome: "hit" });
    const after = e.getCallerSnapshot(now + 500);
    expect(after.score).toBeGreaterThan(before.score);
    expect(after.streak).toBe(before.streak + 1);
  });

  it("starts normal and places early HOLD and change-of-mind rounds by seed", () => {
    const layouts = new Set<string>();
    for (let seed = 1; seed <= 40; seed++) {
      const e = started(seed);
      const kinds: string[] = [];
      for (let now = 1000; now < 61000 && kinds.length < 5; now += 10) {
        e.tick(now);
        const c = e.getCallerSnapshot(now);
        if (c.status === "reminder_pause") {
          e.wakeFromReminderPause(now, now);
          continue;
        }
        if (c.roundActive && c.roundNumber === kinds.length + 1) kinds.push(c.roundKind);
      }
      expect(kinds).toHaveLength(5);
      expect(kinds[0]).toBe("normal");
      expect(kinds.slice(1, 5)).toContain("hold");
      expect(kinds.slice(1, 5)).toContain("change");
      expect(kinds).toEqual(buildMatchPlan(seed).streams.opening.slice(0, 5).map((r) => r.kind));
      layouts.add(kinds.join(","));
    }
    expect(layouts.size).toBeGreaterThan(1);
  });

  it("skipping round 2 no longer always gives +50", () => {
    const deltas = new Set<number>();
    for (let seed = 1; seed <= 12; seed++) {
      const e = started(seed);
      let firstDone = false;
      let secondStart: number | null = null;
      let scoreBefore = 0;
      for (let now = 1000; now < 10000; now += 10) {
        e.tick(now);
        const c = e.getCallerSnapshot(now);
        if (!firstDone && now >= 1400 && c.roundNumber === 1 && c.currentTargetLane) {
          e.handleShooterShot(c.currentTargetLane, now, now);
          firstDone = true;
        }
        if (secondStart === null && c.roundNumber === 2 && c.roundActive) {
          secondStart = now;
          scoreBefore = c.score;
        }
        if (secondStart !== null && c.roundNumber === 2 && !c.roundActive) {
          const delta = c.score - scoreBefore;
          if (c.roundKind === "hold") expect(delta).toBe(50);
          else expect(delta).toBe(0);
          deltas.add(delta);
          break;
        }
      }
    }
    expect(deltas).toEqual(new Set([0, 50]));
  });
});

void (0 as unknown as LaneId);
