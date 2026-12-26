import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CalloutEngine } from "../src/callout/engine";
import { CalloutSyncChannel } from "../src/callout/sync";
import type { CalloutSyncMessage } from "../src/callout/types";

class MockBroadcastChannel {
  static channels = new Map<string, Set<MockBroadcastChannel>>();
  readonly name: string;
  onmessage: ((ev: MessageEvent) => void) | null = null;

  constructor(name: string) {
    this.name = name;
    const set = MockBroadcastChannel.channels.get(name) ?? new Set();
    set.add(this);
    MockBroadcastChannel.channels.set(name, set);
  }

  postMessage(data: unknown): void {
    const set = MockBroadcastChannel.channels.get(this.name);
    if (!set) return;
    for (const peer of set) {
      if (peer !== this && peer.onmessage) {
        peer.onmessage({ data } as MessageEvent);
      }
    }
  }

  close(): void {
    const set = MockBroadcastChannel.channels.get(this.name);
    if (set) set.delete(this);
  }
}

describe("CalloutSyncChannel dual-screen sync & disconnect watchdog", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    MockBroadcastChannel.channels.clear();
    vi.stubGlobal("BroadcastChannel", MockBroadcastChannel);
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("syncs Caller and Shooter over BroadcastChannel and pauses immediately if peer disconnects", () => {
    let now = 10_000;
    const engine = new CalloutEngine();
    const shooterReceived: CalloutSyncMessage[] = [];
    let shooterConnected = false;

    const callerSync = new CalloutSyncChannel({
      room: "test-room",
      role: "caller",
      heartbeatIntervalMs: 200,
      connectionTimeoutMs: 600,
      now: () => now,
      onMessage: (msg) => {
        if (msg.type === "SHOOTER_SHOT") {
          engine.handleShooterShot(msg.lane, msg.shooterPressedAtMs, now, msg.matchId, msg.roundNumber);
          callerSync.send({
            type: "SHOOTER_STATE",
            room: "test-room",
            state: engine.getShooterSnapshot(now),
            sentAtMs: now,
          });
        }
      },
      onPeerStatusChange: (connected, reason) => {
        engine.setPeerConnected(connected, now, reason);
      },
    });

    const shooterSync = new CalloutSyncChannel({
      room: "test-room",
      role: "shooter",
      heartbeatIntervalMs: 200,
      connectionTimeoutMs: 600,
      now: () => now,
      onMessage: (msg) => {
        shooterReceived.push(msg);
      },
      onPeerStatusChange: (connected) => {
        shooterConnected = connected;
      },
    });

    callerSync.start();
    shooterSync.start();

    expect(callerSync.isPeerConnected()).toBe(true);
    expect(shooterConnected).toBe(true);

    // Start match and broadcast Shooter snapshot
    expect(engine.startMatch(now, "Sync Duo")).toBe(true);
    callerSync.send({
      type: "SHOOTER_STATE",
      room: "test-room",
      state: engine.getShooterSnapshot(now),
      sentAtMs: now,
    });

    expect(shooterReceived.some((m) => m.type === "SHOOTER_STATE")).toBe(true);
    // Verify wire payload contains zero secret answer fields
    const wireJson = JSON.stringify(shooterReceived);
    expect(wireJson).not.toContain("currentTargetLane");
    expect(wireJson).not.toContain("targetSequence");

    // Closing Shooter window triggers immediate PEER_CLOSED pause on Caller
    shooterSync.close();
    expect(callerSync.isPeerConnected()).toBe(false);
    expect(engine.getCallerSnapshot(now).status).toBe("disconnected");

    callerSync.close();
  });

  it("triggers disconnect via heartbeat watchdog if peer freezes without unload event", () => {
    let now = 20_000;
    const statuses: boolean[] = [];

    const callerSync = new CalloutSyncChannel({
      room: "watchdog-room",
      role: "caller",
      heartbeatIntervalMs: 200,
      connectionTimeoutMs: 600,
      now: () => now,
      onMessage: () => {},
      onPeerStatusChange: (connected) => statuses.push(connected),
    });

    const shooterSync = new CalloutSyncChannel({
      room: "watchdog-room",
      role: "shooter",
      heartbeatIntervalMs: 200,
      connectionTimeoutMs: 600,
      now: () => now,
      onMessage: () => {},
      onPeerStatusChange: () => {},
    });

    callerSync.start();
    shooterSync.start();
    expect(statuses).toEqual([true]);

    // Simulate silent freeze: advance clock past connectionTimeoutMs without Shooter heartbeat
    now += 800;
    callerSync.checkWatchdog();
    expect(statuses).toEqual([true, false]);

    callerSync.close();
    shooterSync.close();
  });
});
