import type { CalloutSyncMessage, SyncRole } from "./types";

const STORAGE_PREFIX = "skyblitz_callout_sync_v1:";
const CALLER_LOCK_PREFIX = "skyblitz_callout_caller_lock_v1:";

export type CallerOwnership = "owner" | "pending" | "secondary" | "n/a";

export interface CalloutSyncOptions {
  room: string;
  role: SyncRole;
  heartbeatIntervalMs: number;
  connectionTimeoutMs: number;
  onMessage: (msg: CalloutSyncMessage) => void;
  onPeerStatusChange: (connected: boolean, reason: string) => void;
  /** Caller windows only: fired when this window becomes the room Caller or is rejected as a second Caller. */
  onCallerOwnershipChange?: (ownership: CallerOwnership) => void;
  now?: () => number;
}

interface CallerLockRecord {
  ownerId: string;
  updatedAtMs: number;
}

type OwnershipMessage =
  | { type: "CALLER_PROBE"; room: string; senderId: string }
  | { type: "CALLER_HELD"; room: string; senderId: string };

function randomId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}-${Math.random().toString(36).slice(2)}`;
}

function getLocalStorage(): Storage | null {
  try {
    if (typeof localStorage === "undefined" || localStorage === null) return null;
    return localStorage;
  } catch {
    return null;
  }
}

/**
 * Dual-screen offline local sync between Caller and Shooter windows.
 * Transport: BroadcastChannel when the browser supports it; localStorage storage-events ONLY
 * when BroadcastChannel is unavailable. Never both, so one send is delivered once.
 * Every message carries a unique msgId and receivers drop any msgId they already processed
 * (duplicate delivery, reversed order, or replay).
 * Each room has at most one Caller: a second Caller window becomes "secondary", shows
 * "This room already has a caller" and never sends heartbeats, state, or close notices.
 * Includes heartbeat watchdog so closing or losing either window pauses the round immediately.
 */
export class CalloutSyncChannel {
  private readonly room: string;
  private readonly role: SyncRole;
  private readonly heartbeatIntervalMs: number;
  private readonly connectionTimeoutMs: number;
  private readonly onMessage: (msg: CalloutSyncMessage) => void;
  private readonly onPeerStatusChange: (connected: boolean, reason: string) => void;
  private readonly onCallerOwnershipChange: ((ownership: CallerOwnership) => void) | null;
  private readonly now: () => number;

  private bc: BroadcastChannel | null = null;
  private heartbeatTimer: ReturnType<typeof setInterval> | null = null;
  private watchdogTimer: ReturnType<typeof setInterval> | null = null;
  private lastPeerSeenAtMs: number | null = null;
  private peerConnected = false;
  private closed = false;
  private started = false;

  private readonly storageKey: string;
  private readonly boundStorageHandler: (ev: StorageEvent) => void;
  private readonly boundUnloadHandler: () => void;

  // Receiver-side dedup of message ids.
  private readonly seenIds = new Set<string>();
  private readonly seenOrder: string[] = [];
  private static readonly SEEN_LIMIT = 2000;

  // Caller ownership (one Caller per room).
  private readonly instanceId = randomId();
  private ownership: CallerOwnership;
  private ownershipBc: BroadcastChannel | null = null;
  private electionTimer: ReturnType<typeof setTimeout> | null = null;
  private observedProbeIds = new Set<string>();
  private heldByOwner = false;
  private pendingLeaseCheck: { ownerId: string; updatedAtMs: number } | null = null;
  private readonly lockKey: string;

  constructor(options: CalloutSyncOptions) {
    this.room = options.room || "skyblitz-callout";
    this.role = options.role;
    this.heartbeatIntervalMs = options.heartbeatIntervalMs;
    this.connectionTimeoutMs = options.connectionTimeoutMs;
    this.onMessage = options.onMessage;
    this.onPeerStatusChange = options.onPeerStatusChange;
    this.onCallerOwnershipChange = options.onCallerOwnershipChange ?? null;
    this.now = options.now ?? (() => Date.now());
    this.storageKey = `${STORAGE_PREFIX}${this.room}`;
    this.lockKey = `${CALLER_LOCK_PREFIX}${this.room}`;
    this.ownership = this.role === "caller" ? "pending" : "n/a";

    this.boundStorageHandler = (ev: StorageEvent) => {
      if (ev.key !== this.storageKey || !ev.newValue) return;
      try {
        const parsed = JSON.parse(ev.newValue) as { msg: CalloutSyncMessage };
        if (parsed && parsed.msg) {
          this.handleIncoming(parsed.msg);
        }
      } catch {
        // ignore malformed fallback event
      }
    };

    this.boundUnloadHandler = () => {
      if (!this.canSendGameTraffic()) return;
      this.send({
        type: "PEER_CLOSED",
        room: this.room,
        role: this.role,
        sentAtMs: this.now(),
      });
      this.releaseCallerLock();
    };
  }

  /** Which transport this channel uses: BroadcastChannel when supported, otherwise localStorage. */
  getTransport(): "broadcast" | "storage" {
    return this.bc ? "broadcast" : "storage";
  }

  getCallerOwnership(): CallerOwnership {
    return this.ownership;
  }

  private canSendGameTraffic(): boolean {
    return !this.closed && !(this.role === "caller" && this.ownership !== "owner");
  }

  start(): void {
    if (this.closed || this.started) return;
    this.started = true;

    if (typeof BroadcastChannel !== "undefined") {
      try {
        this.bc = new BroadcastChannel(`skyblitz_callout_${this.room}`);
        this.bc.onmessage = (ev: MessageEvent<CalloutSyncMessage>) => {
          if (ev.data) this.handleIncoming(ev.data);
        };
      } catch {
        this.bc = null;
      }
    }

    if (typeof window !== "undefined") {
      // Storage events carry game messages only in fallback mode (no BroadcastChannel).
      if (!this.bc) {
        window.addEventListener("storage", this.boundStorageHandler);
      }
      window.addEventListener("beforeunload", this.boundUnloadHandler);
      window.addEventListener("pagehide", this.boundUnloadHandler);
    }

    if (this.role === "caller") {
      this.beginCallerElection();
    } else {
      this.beginGameTraffic();
    }

    const checkInterval = Math.max(100, Math.min(250, Math.floor(this.connectionTimeoutMs / 3)));
    this.watchdogTimer = setInterval(() => {
      this.checkWatchdog();
    }, checkInterval);
  }

  private beginGameTraffic(): void {
    if (this.closed) return;
    // Immediately announce presence
    this.sendHeartbeat();

    if (this.heartbeatTimer === null) {
      this.heartbeatTimer = setInterval(() => {
        this.sendHeartbeat();
      }, this.heartbeatIntervalMs);
    }
  }

  send(msg: CalloutSyncMessage): void {
    if (!this.canSendGameTraffic()) return;
    const stamped: CalloutSyncMessage = msg.msgId
      ? msg
      : { ...msg, msgId: `${this.instanceId}:${randomId()}` };
    if (this.bc) {
      try {
        this.bc.postMessage(stamped);
      } catch {
        // BroadcastChannel failed for this message; do not silently double-send via storage.
      }
      return;
    }
    const store = getLocalStorage();
    if (store) {
      try {
        store.setItem(
          this.storageKey,
          JSON.stringify({ nonce: `${this.now()}-${Math.random()}`, msg: stamped })
        );
      } catch {
        // ignore quota errors
      }
    }
  }

  isPeerConnected(): boolean {
    return this.peerConnected;
  }

  checkWatchdog(): void {
    if (!this.peerConnected || this.lastPeerSeenAtMs === null) return;
    const elapsed = this.now() - this.lastPeerSeenAtMs;
    if (elapsed > this.connectionTimeoutMs) {
      this.peerConnected = false;
      this.onPeerStatusChange(
        false,
        `Lost connection to ${this.role === "caller" ? "Shooter" : "Caller"} window (> ${this.connectionTimeoutMs}ms). Round paused.`
      );
    }
  }

  close(): void {
    if (this.closed) return;
    if (this.canSendGameTraffic()) {
      this.send({
        type: "PEER_CLOSED",
        room: this.room,
        role: this.role,
        sentAtMs: this.now(),
      });
    }
    this.releaseCallerLock();
    this.closed = true;
    if (this.heartbeatTimer !== null) clearInterval(this.heartbeatTimer);
    if (this.watchdogTimer !== null) clearInterval(this.watchdogTimer);
    if (this.electionTimer !== null) clearTimeout(this.electionTimer);
    this.heartbeatTimer = null;
    this.watchdogTimer = null;
    this.electionTimer = null;

    if (this.bc) {
      this.bc.close();
      this.bc = null;
    }
    if (this.ownershipBc) {
      this.ownershipBc.close();
      this.ownershipBc = null;
    }
    if (typeof window !== "undefined") {
      window.removeEventListener("storage", this.boundStorageHandler);
      window.removeEventListener("beforeunload", this.boundUnloadHandler);
      window.removeEventListener("pagehide", this.boundUnloadHandler);
      window.removeEventListener("storage", this.boundOwnershipStorageHandler);
    }
  }

  private sendHeartbeat(): void {
    this.refreshCallerLock();
    this.send({
      type: "HEARTBEAT",
      room: this.room,
      role: this.role,
      sentAtMs: this.now(),
    });
  }

  private rememberId(id: string): boolean {
    if (this.seenIds.has(id)) return false;
    this.seenIds.add(id);
    this.seenOrder.push(id);
    if (this.seenOrder.length > CalloutSyncChannel.SEEN_LIMIT) {
      const oldest = this.seenOrder.shift();
      if (oldest !== undefined) this.seenIds.delete(oldest);
    }
    return true;
  }

  private handleIncoming(msg: CalloutSyncMessage): void {
    if (this.closed || msg.room !== this.room) return;

    // Drop duplicates, reversed-order copies and replays of an already processed message.
    if (typeof msg.msgId === "string" && msg.msgId.length > 0) {
      if (!this.rememberId(msg.msgId)) return;
    }

    // A Caller window that is not the room owner ignores game traffic entirely.
    if (this.role === "caller" && this.ownership === "secondary") return;

    if (msg.type === "HEARTBEAT") {
      if (msg.role === this.role) return;
      this.lastPeerSeenAtMs = this.now();
      if (!this.peerConnected) {
        this.peerConnected = true;
        this.onPeerStatusChange(true, "Connected");
        this.sendHeartbeat();
      }
      return;
    }

    if (msg.type === "PEER_CLOSED") {
      if (msg.role === this.role) return;
      if (this.peerConnected) {
        this.peerConnected = false;
        this.lastPeerSeenAtMs = null;
        this.onPeerStatusChange(
          false,
          `${msg.role === "caller" ? "Caller" : "Shooter"} window was closed. Round paused, no points awarded.`
        );
      }
      return;
    }

    // Any valid game message from the peer also proves peer liveness
    if (
      (this.role === "caller" && msg.type === "SHOOTER_SHOT") ||
      (this.role === "shooter" && msg.type === "SHOOTER_STATE")
    ) {
      this.lastPeerSeenAtMs = this.now();
      if (!this.peerConnected) {
        this.peerConnected = true;
        this.onPeerStatusChange(true, "Connected");
      }
    }

    this.onMessage(msg);
  }

  // ---------------------------------------------------------------------------
  // One Caller per room
  // ---------------------------------------------------------------------------

  private leaseMs(): number {
    return Math.max(this.connectionTimeoutMs, this.heartbeatIntervalMs * 3);
  }

  private electionWindowMs(): number {
    // Long enough to observe at least one lock refresh (heartbeat) from a live owner.
    return this.heartbeatIntervalMs * 2 + 100;
  }

  private readLock(): CallerLockRecord | null {
    const store = getLocalStorage();
    if (!store) return null;
    try {
      const raw = store.getItem(this.lockKey);
      if (!raw) return null;
      const parsed = JSON.parse(raw) as CallerLockRecord;
      if (!parsed || typeof parsed.ownerId !== "string" || typeof parsed.updatedAtMs !== "number") return null;
      return parsed;
    } catch {
      return null;
    }
  }

  private writeLock(): void {
    const store = getLocalStorage();
    if (!store) return;
    try {
      const rec: CallerLockRecord = { ownerId: this.instanceId, updatedAtMs: this.now() };
      store.setItem(this.lockKey, JSON.stringify(rec));
    } catch {
      // ignore quota errors
    }
  }

  private refreshCallerLock(): void {
    if (this.role !== "caller" || this.ownership !== "owner") return;
    const lock = this.readLock();
    if (lock && lock.ownerId !== this.instanceId && this.now() - lock.updatedAtMs <= this.leaseMs()) {
      // Another live Caller took the room (e.g. after we were frozen). Step down without sending.
      this.setOwnership("secondary");
      return;
    }
    this.writeLock();
  }

  private releaseCallerLock(): void {
    if (this.role !== "caller" || this.ownership !== "owner") return;
    const store = getLocalStorage();
    if (!store) return;
    try {
      const lock = this.readLock();
      if (lock && lock.ownerId === this.instanceId) store.removeItem(this.lockKey);
    } catch {
      // ignore
    }
  }

  private setOwnership(next: CallerOwnership): void {
    if (this.ownership === next || this.closed) return;
    const prev = this.ownership;
    this.ownership = next;
    if (next === "secondary" && prev === "owner") {
      if (this.heartbeatTimer !== null) clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
    if (next === "owner") {
      this.writeLock();
      this.beginGameTraffic();
    }
    this.onCallerOwnershipChange?.(next);
  }

  private postOwnership(msg: OwnershipMessage): void {
    if (this.ownershipBc) {
      try {
        this.ownershipBc.postMessage(msg);
      } catch {
        // ignore
      }
      return;
    }
    // Fallback transport: storage event on a dedicated key (never the game message key).
    const store = getLocalStorage();
    if (store) {
      try {
        store.setItem(
          `${this.lockKey}:signal`,
          JSON.stringify({ nonce: `${this.now()}-${Math.random()}`, msg })
        );
      } catch {
        // ignore
      }
    }
  }

  private readonly boundOwnershipStorageHandler = (ev: StorageEvent) => {
    if (ev.key !== `${this.lockKey}:signal` || !ev.newValue) return;
    try {
      const parsed = JSON.parse(ev.newValue) as { msg: OwnershipMessage };
      if (parsed && parsed.msg) this.handleOwnershipMessage(parsed.msg);
    } catch {
      // ignore
    }
  };

  private handleOwnershipMessage(msg: OwnershipMessage): void {
    if (this.closed || !msg || msg.room !== this.room || msg.senderId === this.instanceId) return;
    if (msg.type === "CALLER_PROBE") {
      if (this.ownership === "owner") {
        this.refreshCallerLock();
        if (this.ownership === "owner") {
          this.postOwnership({ type: "CALLER_HELD", room: this.room, senderId: this.instanceId });
        }
      } else if (this.ownership === "pending") {
        this.observedProbeIds.add(msg.senderId);
      }
      return;
    }
    if (msg.type === "CALLER_HELD") {
      if (this.ownership === "pending") {
        this.heldByOwner = true;
        this.finishElection();
      }
    }
  }

  private beginCallerElection(): void {
    if (typeof BroadcastChannel !== "undefined") {
      try {
        this.ownershipBc = new BroadcastChannel(`skyblitz_callout_owner_${this.room}`);
        this.ownershipBc.onmessage = (ev: MessageEvent<OwnershipMessage>) => {
          if (ev.data) this.handleOwnershipMessage(ev.data);
        };
      } catch {
        this.ownershipBc = null;
      }
    }
    if (!this.ownershipBc && typeof window !== "undefined") {
      window.addEventListener("storage", this.boundOwnershipStorageHandler);
    }

    const store = getLocalStorage();
    const lock = this.readLock();
    const fresh = lock !== null && this.now() - lock.updatedAtMs <= this.leaseMs();

    if (store && lock && fresh) {
      // A lock exists. It may be a live Caller, or our own previous page that reloaded
      // without releasing. Wait one election window: a live owner refreshes its lock.
      this.pendingLeaseCheck = { ownerId: lock.ownerId, updatedAtMs: lock.updatedAtMs };
      this.postOwnership({ type: "CALLER_PROBE", room: this.room, senderId: this.instanceId });
      this.electionTimer = setTimeout(() => this.finishElection(), this.electionWindowMs());
      return;
    }

    if (!store && this.ownershipBc) {
      // No localStorage lock to consult: stay silent until the current owner answers the probe
      // (CALLER_HELD) or the short probe window ends with no answer.
      this.postOwnership({ type: "CALLER_PROBE", room: this.room, senderId: this.instanceId });
      this.electionTimer = setTimeout(() => this.finishElection(), Math.min(250, this.heartbeatIntervalMs));
      return;
    }

    // No fresh lock: become the room Caller immediately so the first window connects without delay.
    // A later Caller sees this fresh lock and steps aside.
    this.setOwnership("owner");
  }

  private finishElection(): void {
    if (this.closed || this.ownership !== "pending") return;
    if (this.electionTimer !== null) clearTimeout(this.electionTimer);
    this.electionTimer = null;

    if (this.heldByOwner) {
      this.setOwnership("secondary");
      return;
    }

    const store = getLocalStorage();
    if (this.pendingLeaseCheck) {
      const before = this.pendingLeaseCheck;
      this.pendingLeaseCheck = null;
      const lock = this.readLock();
      if (lock && lock.ownerId === before.ownerId && lock.updatedAtMs !== before.updatedAtMs) {
        // Lock was refreshed meanwhile: the existing Caller is alive.
        this.setOwnership("secondary");
        return;
      }
      if (lock && lock.ownerId !== before.ownerId && lock.ownerId !== this.instanceId &&
          this.now() - lock.updatedAtMs <= this.leaseMs()) {
        // Someone else claimed it meanwhile.
        this.setOwnership("secondary");
        return;
      }
      // Lock released, expired, or not refreshed (previous page reloaded/crashed): take over.
      this.setOwnership("owner");
      return;
    }

    if (store) {
      const lock = this.readLock();
      if (lock && lock.ownerId !== this.instanceId && this.now() - lock.updatedAtMs <= this.leaseMs()) {
        this.setOwnership("secondary");
        return;
      }
      if (!this.ownershipBc) {
        // Storage-only simultaneous open: last writer wins, the other sees a different owner.
        if (!lock || lock.ownerId !== this.instanceId) this.writeLock();
        const confirm = this.readLock();
        if (confirm && confirm.ownerId !== this.instanceId) {
          this.setOwnership("secondary");
          return;
        }
      }
    }

    // BroadcastChannel tie-break for simultaneous opens: lowest instance id wins.
    for (const other of this.observedProbeIds) {
      if (other < this.instanceId) {
        this.setOwnership("secondary");
        return;
      }
    }

    this.setOwnership("owner");
  }
}

const ACTIVE_ROOM_KEY = "skyblitz_callout_active_room_v1";

/** Records the room name currently hosted by an active Caller window so a misplaced Shooter can find it. */
export function publishActiveCallerRoom(room: string, nowMs = Date.now()): void {
  const storage = getLocalStorage();
  if (!storage) return;
  try {
    storage.setItem(ACTIVE_ROOM_KEY, JSON.stringify({ room, updatedAtMs: nowMs }));
  } catch {
    // ignore storage errors
  }
}

/** Returns another active Caller room seen within maxAgeMs, or null if none / same room. */
export function findOtherActiveCallerRoom(
  currentRoom: string,
  nowMs = Date.now(),
  maxAgeMs = 5000
): string | null {
  const storage = getLocalStorage();
  if (!storage) return null;
  try {
    const raw = storage.getItem(ACTIVE_ROOM_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { room?: unknown; updatedAtMs?: unknown };
    if (
      typeof parsed.room === "string" &&
      parsed.room.trim() !== "" &&
      parsed.room !== currentRoom &&
      typeof parsed.updatedAtMs === "number" &&
      nowMs - parsed.updatedAtMs <= maxAgeMs
    ) {
      return parsed.room;
    }
    return null;
  } catch {
    return null;
  }
}
