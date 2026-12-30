import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CalloutEngine } from "../src/callout/engine";
import { CalloutSyncChannel } from "../src/callout/sync";
import type { CalloutSyncMessage, LaneId } from "../src/callout/types";

/**
 * Browser-like mocks: BroadcastChannel delivers asynchronously (queued) to other channels,
 * and localStorage.setItem queues a storage event for listeners (jsdom does not fire them).
 * Delivery order within a batch can be reversed to model reordering.
 */
type Delivery = () => void;
let queue: Delivery[] = [];
let storageListeners: Array<(ev: StorageEvent) => void> = [];
let reverseOrder = false;
let scoreBefore = 0;
let hitsBefore = 0;

function pump(): void {
  let n = 0;
  while (queue.length) {
    if (++n > 5000) throw new Error("queue unbounded");
    const batch = queue;
    queue = [];
    if (reverseOrder) batch.reverse();
    for (const d of batch) d();
  }
}

class MockBroadcastChannel {
  static channels = new Set<MockBroadcastChannel>();
  readonly name: string;
  closed = false;
  onmessage: ((ev: MessageEvent) => void) | null = null;
  constructor(name: string) {
    this.name = name;
    MockBroadcastChannel.channels.add(this);
  }
  postMessage(data: unknown): void {
    const clone = structuredClone(data);
    for (const peer of MockBroadcastChannel.channels) {
      if (peer !== this && !peer.closed && peer.name === this.name) {
        queue.push(() => peer.onmessage?.({ data: structuredClone(clone) } as MessageEvent));
      }
    }
  }
  close(): void {
    this.closed = true;
    MockBroadcastChannel.channels.delete(this);
  }
}

const realSetItem = Storage.prototype.setItem;
const realAdd = window.addEventListener.bind(window);
const realRemove = window.removeEventListener.bind(window);

function installWindowMocks(): void {
  Storage.prototype.setItem = function (key: string, value: string) {
    const oldValue = this.getItem(key);
    realSetItem.call(this, key, value);
    if (this !== window.localStorage) return;
    for (const fn of [...storageListeners]) {
      queue.push(() =>
        fn({ key, newValue: value, oldValue, storageArea: window.localStorage } as unknown as StorageEvent)
      );
    }
  };
  window.addEventListener = ((type: string, fn: EventListenerOrEventListenerObject, opts?: unknown) => {
    if (type === "storage") storageListeners.push(fn as (ev: StorageEvent) => void);
    return realAdd(type, fn as EventListener, opts as AddEventListenerOptions);
  }) as typeof window.addEventListener;
  window.removeEventListener = ((type: string, fn: EventListenerOrEventListenerObject, opts?: unknown) => {
    if (type === "storage") storageListeners = storageListeners.filter((f) => f !== fn);
    return realRemove(type, fn as EventListener, opts as EventListenerOptions);
  }) as typeof window.removeEventListener;
}

function restoreWindowMocks(): void {
  Storage.prototype.setItem = realSetItem;
  window.addEventListener = realAdd;
  window.removeEventListener = realRemove;
}

type Mode = "both" | "bc" | "storage";

function setMode(mode: Mode): void {
  if (mode === "storage") vi.stubGlobal("BroadcastChannel", undefined);
  else vi.stubGlobal("BroadcastChannel", MockBroadcastChannel);
  // BC-only control: no localStorage at all, matching the Codex control run.
  if (mode === "bc") vi.stubGlobal("localStorage", undefined);
}

interface Pair {
  engine: CalloutEngine;
  caller: CalloutSyncChannel;
  shooter: CalloutSyncChannel;
  decisions: Array<{ accepted: boolean; outcome?: string }>;
  shooterStates: Array<{ matchId: string; status: string }>;
  clock: { now: number };
  room: string;
}

let roomCounter = 0;

function makePair(mode: Mode, room = `room-${++roomCounter}`): Pair {
  setMode(mode);
  const clock = { now: 1000 };
  const engine = new CalloutEngine({ rng: () => 0.1, forceVariants: ["pair"] });
  const decisions: Pair["decisions"] = [];
  const shooterStates: Pair["shooterStates"] = [];
  const caller = new CalloutSyncChannel({
    room,
    role: "caller",
    heartbeatIntervalMs: 300,
    connectionTimeoutMs: 1500,
    now: () => clock.now,
    onMessage: (m) => {
      if (m.type === "SHOOTER_SHOT") {
        decisions.push(engine.handleShooterShot(m.lane, m.shooterPressedAtMs, clock.now, m.matchId, m.roundNumber));
        caller.send({ type: "SHOOTER_STATE", room, state: engine.getShooterSnapshot(clock.now), sentAtMs: clock.now });
      }
    },
    onPeerStatusChange: (c, r) => engine.setPeerConnected(c, clock.now, r),
  });
  const shooter = new CalloutSyncChannel({
    room,
    role: "shooter",
    heartbeatIntervalMs: 300,
    connectionTimeoutMs: 1500,
    now: () => clock.now,
    onMessage: (m) => {
      if (m.type === "SHOOTER_STATE") shooterStates.push({ matchId: m.state.matchId, status: m.state.status });
    },
    onPeerStatusChange: () => {},
  });
  caller.start();
  shooter.start();
  pump();
  const pair = { engine, caller, shooter, decisions, shooterStates, clock, room };
  // Let a Caller probe window (used only when localStorage is unavailable) settle.
  advance(pair, 400);
  return pair;
}

function advance(p: { clock: { now: number } }, ms: number): void {
  const end = p.clock.now + ms;
  while (p.clock.now < end) {
    const step = Math.min(100, end - p.clock.now);
    p.clock.now += step;
    vi.advanceTimersByTime(step);
    pump();
  }
}

function gotoStage3(p: Pair): { lane1: LaneId; lane2: LaneId; matchId: string; roundNumber: number } {
  expect(p.engine.startMatch(p.clock.now, "Pair")).toBe(true);
  p.clock.now = 41001;
  p.engine.tick(p.clock.now);
  p.clock.now += 450;
  p.engine.tick(p.clock.now);
  p.clock.now += 700;
  p.engine.tick(p.clock.now);
  const c = p.engine.getCallerSnapshot(p.clock.now);
  expect(c.stage).toBe(3);
  // Final stretch only has pair rounds when the "pair" variant was drawn; advance to one.
  for (let guard = 0; guard < 40; guard++) {
    const cur = p.engine.getCallerSnapshot(p.clock.now);
    if (cur.roundActive && cur.roundKind === "pair" && cur.secondTargetVisible) break;
    if (cur.roundActive && cur.roundKind !== "pair" && cur.roundKind !== "hold" && cur.currentTargetLane) {
      if (cur.roundKind === "change" && cur.changePending) {
        p.clock.now += 500;
        p.engine.tick(p.clock.now);
      }
      const t = p.engine.getCallerSnapshot(p.clock.now).currentTargetLane!;
      p.engine.handleShooterShot(t, p.clock.now, p.clock.now);
    }
    p.clock.now += 400;
    p.engine.tick(p.clock.now);
  }
  const cp = p.engine.getCallerSnapshot(p.clock.now);
  expect(cp.roundKind).toBe("pair");
  c.currentTargetLane = cp.currentTargetLane;
  c.secondTargetLane = cp.secondTargetLane;
  c.matchId = cp.matchId;
  c.roundNumber = cp.roundNumber;
  expect(cp.roundActive).toBe(true);
  p.caller.send({ type: "SHOOTER_STATE", room: p.room, state: p.engine.getShooterSnapshot(p.clock.now), sentAtMs: p.clock.now });
  pump();
  return {
    lane1: c.currentTargetLane!,
    lane2: c.secondTargetLane!,
    matchId: c.matchId,
    roundNumber: c.roundNumber,
  };
}

function closePair(p: Pair): void {
  p.caller.close();
  p.shooter.close();
  pump();
}

beforeEach(() => {
  vi.useFakeTimers();
  queue = [];
  storageListeners = [];
  reverseOrder = false;
  MockBroadcastChannel.channels.clear();
  window.localStorage.clear();
  installWindowMocks();
});

afterEach(() => {
  restoreWindowMocks();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("P1: one gesture is judged at most once", () => {
  for (const mode of ["both", "bc", "storage"] as Mode[]) {
    for (const reversed of [false, true]) {
      it(`stage 3 first target hit scores once (${mode}, reversed=${reversed})`, () => {
        const p = makePair(mode);
        const s = gotoStage3(p);
        reverseOrder = reversed;
        p.decisions.length = 0;
        scoreBefore = p.engine.getCallerSnapshot(p.clock.now).score;
        hitsBefore = p.engine.getCallerSnapshot(p.clock.now).hits;
        p.shooter.send({
          type: "SHOOTER_SHOT",
          room: p.room,
          matchId: s.matchId,
          roundNumber: s.roundNumber,
          lane: s.lane1,
          shooterPressedAtMs: p.clock.now,
        });
        pump();
        const snap = p.engine.getCallerSnapshot(p.clock.now);
        expect(p.decisions.filter((d) => d.accepted)).toHaveLength(1);
        expect(p.decisions[0]).toEqual({ accepted: true, outcome: "hit" });
        expect(snap.score - scoreBefore).toBeGreaterThanOrEqual(100);
        expect(snap.wrongShots).toBe(0);
        expect(snap.hits - hitsBefore).toBe(1);
        closePair(p);
      });
    }
  }

  it("does not write game messages to localStorage when BroadcastChannel exists", () => {
    const p = makePair("both");
    const s = gotoStage3(p);
    p.shooter.send({
      type: "SHOOTER_SHOT",
      room: p.room,
      matchId: s.matchId,
      roundNumber: s.roundNumber,
      lane: s.lane1,
      shooterPressedAtMs: p.clock.now,
    });
    pump();
    expect(window.localStorage.getItem(`skyblitz_callout_sync_v1:${p.room}`)).toBeNull();
    expect(p.caller.getTransport()).toBe("broadcast");
    closePair(p);
  });

  it("uses localStorage when BroadcastChannel is unavailable", () => {
    const p = makePair("storage");
    gotoStage3(p);
    expect(p.shooter.getTransport()).toBe("storage");
    expect(window.localStorage.getItem(`skyblitz_callout_sync_v1:${p.room}`)).not.toBeNull();
    expect(p.shooterStates.length).toBeGreaterThan(0);
    closePair(p);
  });

  it("ignores a replayed copy and reversed duplicates of the same message id", () => {
    const p = makePair("bc");
    const s = gotoStage3(p);
    const received: CalloutSyncMessage[] = [];
    scoreBefore = p.engine.getCallerSnapshot(p.clock.now).score;
    const tap = new MockBroadcastChannel(`skyblitz_callout_${p.room}`);
    tap.onmessage = (ev) => received.push(ev.data as CalloutSyncMessage);
    p.shooter.send({
      type: "SHOOTER_SHOT",
      room: p.room,
      matchId: s.matchId,
      roundNumber: s.roundNumber,
      lane: s.lane1,
      shooterPressedAtMs: p.clock.now,
    });
    pump();
    const shot = received.find((m) => m.type === "SHOOTER_SHOT");
    expect(shot?.msgId).toBeTruthy();
    expect(p.decisions.filter((d) => d.accepted)).toHaveLength(1);

    tap.postMessage(shot);
    pump();
    reverseOrder = true;
    tap.postMessage(shot);
    tap.postMessage(shot);
    pump();
    const snap = p.engine.getCallerSnapshot(p.clock.now);
    expect(p.decisions.filter((d) => d.accepted)).toHaveLength(1);
    expect(snap.score - scoreBefore).toBeGreaterThanOrEqual(100);
    expect(snap.wrongShots).toBe(0);
    tap.close();
    closePair(p);
  });

  it("still accepts the genuine second target shot after the first step", () => {
    const p = makePair("both");
    const s = gotoStage3(p);
    hitsBefore = p.engine.getCallerSnapshot(p.clock.now).hits;
    p.shooter.send({
      type: "SHOOTER_SHOT",
      room: p.room,
      matchId: s.matchId,
      roundNumber: s.roundNumber,
      lane: s.lane1,
      shooterPressedAtMs: p.clock.now,
    });
    pump();
    advance(p, 700);
    p.shooter.send({
      type: "SHOOTER_SHOT",
      room: p.room,
      matchId: s.matchId,
      roundNumber: s.roundNumber,
      lane: s.lane2,
      shooterPressedAtMs: p.clock.now,
    });
    pump();
    const snap = p.engine.getCallerSnapshot(p.clock.now);
    expect(snap.hits - hitsBefore).toBe(2);
    expect(snap.wrongShots).toBe(0);
    expect(snap.score).toBeGreaterThan(100);
    closePair(p);
  });
});

describe("P2: one Caller per room", () => {
  for (const mode of ["both", "bc", "storage"] as Mode[]) {
    it(`second Caller does not replace a playing Shooter (${mode})`, () => {
      const room = `p2-${mode}-${++roomCounter}`;
      const p = makePair(mode, room);
      expect(p.engine.startMatch(p.clock.now, "Original")).toBe(true);
      p.caller.send({ type: "SHOOTER_STATE", room, state: p.engine.getShooterSnapshot(p.clock.now), sentAtMs: p.clock.now });
      pump();
      const initial = p.shooterStates[p.shooterStates.length - 1];
      expect(initial.status).toBe("playing");
      expect(initial.matchId).not.toBe("");

      const secondEngine = new CalloutEngine({ rng: () => 0.2 });
      const ownership: string[] = [];
      const second = new CalloutSyncChannel({
        room,
        role: "caller",
        heartbeatIntervalMs: 300,
        connectionTimeoutMs: 1500,
        now: () => p.clock.now,
        onMessage: () => {},
        onPeerStatusChange: (c, r) => {
          secondEngine.setPeerConnected(c, p.clock.now, r);
          second.send({ type: "SHOOTER_STATE", room, state: secondEngine.getShooterSnapshot(p.clock.now), sentAtMs: p.clock.now });
        },
        onCallerOwnershipChange: (o) => ownership.push(o),
      });
      second.start();
      second.send({ type: "SHOOTER_STATE", room, state: secondEngine.getShooterSnapshot(p.clock.now), sentAtMs: p.clock.now });
      pump();
      advance(p, 2000);
      second.send({ type: "SHOOTER_STATE", room, state: secondEngine.getShooterSnapshot(p.clock.now), sentAtMs: p.clock.now });
      pump();

      const after = p.shooterStates[p.shooterStates.length - 1];
      expect(after.matchId).toBe(initial.matchId);
      expect(after.status).toBe("playing");
      expect(second.getCallerOwnership()).toBe("secondary");
      expect(ownership).toContain("secondary");
      expect(p.caller.getCallerOwnership()).toBe("owner");
      second.close();
      pump();
      expect(p.engine.getCallerSnapshot(p.clock.now).status).toBe("playing");
      expect(p.shooter.isPeerConnected()).toBe(true);
      closePair(p);
    });
  }

  it("a reloaded Caller reclaims the room when the previous page left its lock behind", () => {
    const room = `reload-${++roomCounter}`;
    const p = makePair("both", room);
    expect(p.caller.getCallerOwnership()).toBe("owner");
    const lockKey = `skyblitz_callout_caller_lock_v1:${room}`;
    const lockBefore = window.localStorage.getItem(lockKey);
    expect(lockBefore).not.toBeNull();
    p.caller.close();
    p.shooter.close();
    pump();
    // Leftover lock from a page that went away without releasing it, and it is no longer refreshed.
    window.localStorage.setItem(lockKey, lockBefore!);

    const reloaded = new CalloutSyncChannel({
      room,
      role: "caller",
      heartbeatIntervalMs: 300,
      connectionTimeoutMs: 1500,
      now: () => p.clock.now,
      onMessage: () => {},
      onPeerStatusChange: () => {},
    });
    reloaded.start();
    pump();
    advance(p, 1200);
    expect(reloaded.getCallerOwnership()).toBe("owner");
    reloaded.close();
  });

  it("a new Caller can take the room after the previous Caller closed normally", () => {
    const room = `handover-${++roomCounter}`;
    const p = makePair("storage", room);
    p.caller.close();
    pump();
    const next = new CalloutSyncChannel({
      room,
      role: "caller",
      heartbeatIntervalMs: 300,
      connectionTimeoutMs: 1500,
      now: () => p.clock.now,
      onMessage: () => {},
      onPeerStatusChange: () => {},
    });
    next.start();
    pump();
    expect(next.getCallerOwnership()).toBe("owner");
    next.close();
    p.shooter.close();
  });
});

describe("reconnect and new round", () => {
  it("reconnects after the Shooter window reloads", () => {
    const p = makePair("both");
    expect(p.engine.startMatch(p.clock.now, "Pair")).toBe(true);
    p.shooter.close();
    pump();
    expect(p.engine.getCallerSnapshot(p.clock.now).status).toBe("disconnected");
    const shooter2 = new CalloutSyncChannel({
      room: p.room,
      role: "shooter",
      heartbeatIntervalMs: 300,
      connectionTimeoutMs: 1500,
      now: () => p.clock.now,
      onMessage: () => {},
      onPeerStatusChange: () => {},
    });
    shooter2.start();
    pump();
    advance(p, 400);
    expect(p.caller.isPeerConnected()).toBe(true);
    expect(p.engine.getCallerSnapshot(p.clock.now).status).toBe("playing");
    shooter2.close();
    p.caller.close();
  });

  it("scores a new round normally after the inter-round gap", () => {
    const p = makePair("both");
    expect(p.engine.startMatch(p.clock.now, "Pair")).toBe(true);
    const c = p.engine.getCallerSnapshot(p.clock.now);
    p.caller.send({ type: "SHOOTER_STATE", room: p.room, state: p.engine.getShooterSnapshot(p.clock.now), sentAtMs: p.clock.now });
    pump();
    advance(p, 400); // Let the round's initial input-ignore window pass.
    pump();
    p.shooter.send({
      type: "SHOOTER_SHOT",
      room: p.room,
      matchId: c.matchId,
      roundNumber: c.roundNumber,
      lane: c.currentTargetLane!,
      shooterPressedAtMs: p.clock.now,
    });
    pump();
    expect(p.engine.getCallerSnapshot(p.clock.now).score).toBe(100);
    advance(p, 600);
    p.engine.tick(p.clock.now);
    const c2 = { ...p.engine.getCallerSnapshot(p.clock.now) };
    expect(c2.roundNumber).toBe(c.roundNumber + 1);
    expect(c2.roundActive).toBe(true);
    // If round 2 is a HOLD round (no target), let it pass, then shoot the next round.
    if (c2.roundKind === "hold") {
      for (let g = 0; g < 12 && !(c2.roundActive && c2.roundKind !== "hold"); g++) {
        advance(p, 300);
        p.engine.tick(p.clock.now);
        Object.assign(c2, p.engine.getCallerSnapshot(p.clock.now));
      }
      advance(p, 0);
      p.engine.tick(p.clock.now);
      Object.assign(c2, p.engine.getCallerSnapshot(p.clock.now));
      if (String(c2.roundKind) === "change" && c2.changePending) {
        advance(p, 500);
        p.engine.tick(p.clock.now);
        Object.assign(c2, p.engine.getCallerSnapshot(p.clock.now));
      }
    }
    // Round 2 may itself be a change-of-mind round; wait until its target switches.
    if (c2.roundKind === "change" && c2.changePending) {
      advance(p, 500);
      p.engine.tick(p.clock.now);
      Object.assign(c2, p.engine.getCallerSnapshot(p.clock.now));
    }
    if (c2.roundKind === "normal") {
      advance(p, 350);
      p.engine.tick(p.clock.now);
      Object.assign(c2, p.engine.getCallerSnapshot(p.clock.now));
    }
    const hitsBeforeNext = p.engine.getCallerSnapshot(p.clock.now).hits;
    p.caller.send({ type: "SHOOTER_STATE", room: p.room, state: p.engine.getShooterSnapshot(p.clock.now), sentAtMs: p.clock.now });
    pump();
    p.caller.send({ type: "SHOOTER_STATE", room: p.room, state: p.engine.getShooterSnapshot(p.clock.now), sentAtMs: p.clock.now });
    pump();
    p.decisions.length = 0;
    p.shooter.send({
      type: "SHOOTER_SHOT",
      room: p.room,
      matchId: c2.matchId,
      roundNumber: c2.roundNumber,
      lane: c2.currentTargetLane!,
      shooterPressedAtMs: p.clock.now,
    });
    pump();
    expect(p.decisions.filter((d) => d.accepted)).toHaveLength(1);
    expect(p.engine.getCallerSnapshot(p.clock.now).hits).toBe(hitsBeforeNext + 1);
    closePair(p);
  });
});
