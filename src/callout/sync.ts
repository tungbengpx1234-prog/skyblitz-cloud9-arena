import type { CalloutSyncMessage, SyncRole } from "./types";

const STORAGE_PREFIX = "skyblitz_callout_sync_v1:";

export interface CalloutSyncOptions {
  room: string;
  role: SyncRole;
  heartbeatIntervalMs: number;
  connectionTimeoutMs: number;
  onMessage: (msg: CalloutSyncMessage) => void;
  onPeerStatusChange: (connected: boolean, reason: string) => void;
  now?: () => number;
}

/**
 * Dual-screen offline local sync between Caller and Shooter windows.
 * Uses BroadcastChannel when available, with localStorage storage-event fallback.
 * Includes heartbeat watchdog so closing or losing either window pauses the round immediately.
 */
export class CalloutSyncChannel {
  private readonly room: string;
  private readonly role: SyncRole;
  private readonly heartbeatIntervalMs: number;
  private readonly connectionTimeoutMs: number;
  private readonly onMessage: (msg: CalloutSyncMessage) => void;
  private readonly onPeerStatusChange: (connected: boolean, reason: string) => void;
  private readonly now: () => number;

  private bc: BroadcastChannel | null = null;
  private heartbeatTimer: ReturnType<typeof setInterval> | null = null;
  private watchdogTimer: ReturnType<typeof setInterval> | null = null;
  private lastPeerSeenAtMs: number | null = null;
  private peerConnected = false;
  private closed = false;

  private readonly storageKey: string;
  private readonly boundStorageHandler: (ev: StorageEvent) => void;
  private readonly boundUnloadHandler: () => void;

  constructor(options: CalloutSyncOptions) {
    this.room = options.room || "skyblitz-callout";
    this.role = options.role;
    this.heartbeatIntervalMs = options.heartbeatIntervalMs;
    this.connectionTimeoutMs = options.connectionTimeoutMs;
    this.onMessage = options.onMessage;
    this.onPeerStatusChange = options.onPeerStatusChange;
    this.now = options.now ?? (() => Date.now());
    this.storageKey = `${STORAGE_PREFIX}${this.room}`;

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
      this.send({
        type: "PEER_CLOSED",
        room: this.room,
        role: this.role,
        sentAtMs: this.now(),
      });
    };
  }

  start(): void {
    if (this.closed) return;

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
      window.addEventListener("storage", this.boundStorageHandler);
      window.addEventListener("beforeunload", this.boundUnloadHandler);
    }

    // Immediately announce presence
    this.sendHeartbeat();

    this.heartbeatTimer = setInterval(() => {
      this.sendHeartbeat();
    }, this.heartbeatIntervalMs);

    const checkInterval = Math.max(100, Math.min(250, Math.floor(this.connectionTimeoutMs / 3)));
    this.watchdogTimer = setInterval(() => {
      this.checkWatchdog();
    }, checkInterval);
  }

  send(msg: CalloutSyncMessage): void {
    if (this.closed) return;
    if (this.bc) {
      try {
        this.bc.postMessage(msg);
      } catch {
        // fallback below
      }
    }
    if (typeof localStorage !== "undefined") {
      try {
        localStorage.setItem(
          this.storageKey,
          JSON.stringify({ nonce: `${this.now()}-${Math.random()}`, msg })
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
    this.send({
      type: "PEER_CLOSED",
      room: this.room,
      role: this.role,
      sentAtMs: this.now(),
    });
    this.closed = true;
    if (this.heartbeatTimer !== null) clearInterval(this.heartbeatTimer);
    if (this.watchdogTimer !== null) clearInterval(this.watchdogTimer);
    this.heartbeatTimer = null;
    this.watchdogTimer = null;

    if (this.bc) {
      this.bc.close();
      this.bc = null;
    }
    if (typeof window !== "undefined") {
      window.removeEventListener("storage", this.boundStorageHandler);
      window.removeEventListener("beforeunload", this.boundUnloadHandler);
    }
  }

  private sendHeartbeat(): void {
    this.send({
      type: "HEARTBEAT",
      room: this.room,
      role: this.role,
      sentAtMs: this.now(),
    });
  }

  private handleIncoming(msg: CalloutSyncMessage): void {
    if (this.closed || msg.room !== this.room) return;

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
}
