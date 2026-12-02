import {
  createOfflineRoomEngine,
  localHostEngine,
  sha256Hex,
  type LocalHostEngine,
  type OfflinePlayerAction,
  type PublicRoomSnapshot,
} from '../p2p/localHostEngine.ts';
import { MultiRelaySignalingBus, type SignalingEnvelope } from '../p2p/multiRelaySignaling.ts';
import type { ClientGameState } from '../types/alchemy.ts';
import {
  createMqttTextAssembler,
  decodeEncryptedEnvelopeString,
  decodePayloadFromRelay,
  encodeEncryptedEnvelopeString,
  encodePayloadForRelay,
  getRoomTopicBase,
  normalizeRoomCode,
  splitMqttLargeText,
} from '../utils/relayCrypto.ts';

export type TransportMode = 'server' | 'p2p-host' | 'p2p-client' | 'p2p-offline';

export interface P2PStatusSnapshot {
  mode: TransportMode;
  status: 'offline' | 'connecting' | 'online' | 'error';
  roomCode: string;
  connectedPlayers: number;
  error: string | null;
}

interface PendingRpc {
  resolve: (res: { status: number; data: unknown }) => void;
  reject: (err: Error) => void;
  timer: number;
}

interface HostPeerSession {
  clientId: string;
  pc: RTCPeerConnection;
  dc: RTCDataChannel | null;
  offerSdp: string;
  answerSdp: RTCSessionDescriptionInit | null;
  localCandidates: RTCIceCandidateInit[];
  pendingRemoteCandidates: RTCIceCandidateInit[];
  remoteDescSet: boolean;
  role: 'master' | 'player';
  playerId?: string;
  viewAsPlayerId?: string | null;
  authed: boolean;
}

interface HostRelaySession {
  clientId: string;
  role: 'master' | 'player';
  playerId?: string;
  viewAsPlayerId?: string | null;
  authed: boolean;
  lastSeen: number;
}

interface ChunkEnvelope {
  __alcChunkId: string;
  idx: number;
  total: number;
  part: string;
}

interface SnapshotMetaPayload {
  v: 2;
  ts: number;
  total: number;
  hash: string;
  enc: 'aes' | 'plain';
}

interface SnapshotChunkPayload {
  hash: string;
  idx: number;
  part: string;
}

interface RetainedInboxBatch {
  v: 2;
  playerId: string;
  updatedAt: number;
  actions: OfflinePlayerAction[];
}

interface RpcPacket {
  type?: string;
  reqId?: string;
  method?: string;
  path?: string;
  body?: unknown;
  authHeader?: string;
  token?: string;
  viewAsPlayerId?: string | null;
  status?: number;
  data?: unknown;
  state?: ClientGameState;
  snapshot?: PublicRoomSnapshot;
  action?: OfflinePlayerAction;
  actionId?: string;
}

const RTC_ICE_SERVERS: RTCIceServer[] = [
  { urls: 'stun:stun.l.google.com:19302' },
  { urls: 'stun:stun1.l.google.com:19302' },
  { urls: 'stun:stun.cloudflare.com:3478' },
  { urls: 'stun:stun.sipgate.net:3478' },
];

const CHUNK_CHAR_LIMIT = 45_000;
const SNAPSHOT_MQTT_CHUNK_LIMIT = 20_000;
const SESSION_MODE_KEY = 'alchemy_crucible_transport_meta_v1';
const CUSTOM_SERVER_URL_KEY = 'alchemy_crucible_server_url_v1';

function snapshotCacheKey(roomCode: string): string {
  return `alchemy_offline_snapshot_${normalizeRoomCode(roomCode)}_v1`;
}

function snapshotAppliedTsKey(roomCode: string): string {
  return `alchemy_offline_snap_ts_${normalizeRoomCode(roomCode)}_v1`;
}

function outboxStorageKey(roomCode: string): string {
  return `alchemy_offline_outbox_${normalizeRoomCode(roomCode)}_v1`;
}

function sendChunkedJson(dc: RTCDataChannel, payload: unknown): void {
  if (dc.readyState !== 'open') return;
  const serialized = JSON.stringify(payload);
  if (serialized.length <= CHUNK_CHAR_LIMIT) {
    dc.send(serialized);
    return;
  }
  const chunkId = `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
  const total = Math.ceil(serialized.length / CHUNK_CHAR_LIMIT);
  for (let idx = 0; idx < total; idx++) {
    const part = serialized.slice(idx * CHUNK_CHAR_LIMIT, (idx + 1) * CHUNK_CHAR_LIMIT);
    const envelope: ChunkEnvelope = { __alcChunkId: chunkId, idx, total, part };
    dc.send(JSON.stringify(envelope));
  }
}

function createMessageAssembler(onJson: (parsed: unknown) => void): (rawText: string) => void {
  const buffers = new Map<
    string,
    { total: number; parts: Array<string | undefined>; createdAt: number }
  >();

  return (rawText: string) => {
    try {
      const parsed = JSON.parse(rawText) as Partial<ChunkEnvelope>;
      if (
        parsed &&
        typeof parsed.__alcChunkId === 'string' &&
        typeof parsed.idx === 'number' &&
        typeof parsed.total === 'number' &&
        typeof parsed.part === 'string'
      ) {
        let entry = buffers.get(parsed.__alcChunkId);
        if (!entry) {
          entry = {
            total: parsed.total,
            parts: new Array(parsed.total),
            createdAt: Date.now(),
          };
          buffers.set(parsed.__alcChunkId, entry);
        }
        entry.parts[parsed.idx] = parsed.part;
        const complete = entry.parts.every((p) => typeof p === 'string');
        if (complete) {
          buffers.delete(parsed.__alcChunkId);
          const full = entry.parts.join('');
          onJson(JSON.parse(full));
        }
        if (buffers.size > 16) {
          const cutoff = Date.now() - 30_000;
          for (const [k, v] of buffers.entries()) {
            if (v.createdAt < cutoff) buffers.delete(k);
          }
        }
        return;
      }
      onJson(parsed);
    } catch {
      // ignore malformed frames
    }
  };
}

class SnapshotAssembler {
  private roomCode: string;
  private topicBase: string;
  private onSnapshot: (snap: PublicRoomSnapshot) => void;
  private latestMeta: SnapshotMetaPayload | null = null;
  private chunksByHash = new Map<string, Map<number, string>>();
  private decodedHashes = new Set<string>();

  constructor(
    roomCode: string,
    topicBase: string,
    onSnapshot: (snap: PublicRoomSnapshot) => void
  ) {
    this.roomCode = roomCode;
    this.topicBase = topicBase;
    this.onSnapshot = onSnapshot;
  }

  public hasMeta(): boolean {
    return this.latestMeta !== null;
  }

  public handleTopicPayload = (topic: string, rawPayload: string): void => {
    if (topic === `${this.topicBase}/snap/meta`) {
      try {
        const meta = JSON.parse(rawPayload) as SnapshotMetaPayload;
        if (!meta || meta.v !== 2 || typeof meta.hash !== 'string' || typeof meta.total !== 'number') {
          return;
        }
        if (!this.latestMeta || meta.ts >= this.latestMeta.ts) {
          this.latestMeta = meta;
          void this.tryAssemble();
        }
      } catch {
        // ignore
      }
      return;
    }

    if (topic.startsWith(`${this.topicBase}/snap/c/`)) {
      try {
        const chunk = JSON.parse(rawPayload) as SnapshotChunkPayload;
        if (
          !chunk ||
          typeof chunk.hash !== 'string' ||
          typeof chunk.idx !== 'number' ||
          typeof chunk.part !== 'string'
        ) {
          return;
        }
        let map = this.chunksByHash.get(chunk.hash);
        if (!map) {
          map = new Map<number, string>();
          this.chunksByHash.set(chunk.hash, map);
        }
        map.set(chunk.idx, chunk.part);
        if (this.chunksByHash.size > 6) {
          const firstKey = this.chunksByHash.keys().next().value;
          if (firstKey && firstKey !== this.latestMeta?.hash) {
            this.chunksByHash.delete(firstKey);
          }
        }
        void this.tryAssemble();
      } catch {
        // ignore
      }
    }
  };

  private async tryAssemble(): Promise<void> {
    const meta = this.latestMeta;
    if (!meta) return;
    if (this.decodedHashes.has(meta.hash)) return;
    const map = this.chunksByHash.get(meta.hash);
    if (!map || map.size < meta.total) return;

    const parts: string[] = [];
    for (let i = 0; i < meta.total; i++) {
      const part = map.get(i);
      if (typeof part !== 'string') return;
      parts.push(part);
    }

    const joined = parts.join('');
    if (sha256Hex(joined).slice(0, 16) !== meta.hash) {
      return;
    }

    this.decodedHashes.add(meta.hash);
    const snap = await decodePayloadFromRelay<PublicRoomSnapshot>(this.roomCode, meta.enc, joined);
    if (snap && snap.v === 2) {
      this.onSnapshot(snap);
    }
  }
}

class GameTransportManager {
  private mode: TransportMode = 'server';
  private roomCode: string = '';
  private p2pStatus: 'offline' | 'connecting' | 'online' | 'error' = 'offline';
  private p2pError: string | null = null;

  // Host state
  private hostBus: MultiRelaySignalingBus | null = null;
  private hostOnlineGuardTimer: number | null = null;
  private hostSnapshotTimer: number | null = null;
  private hostLastSnapHash: string = '';
  private hostSessions = new Map<string, HostPeerSession>();
  private hostRelaySessions = new Map<string, HostRelaySession>();
  private hostRpcCache = new Map<string, { ts: number; status: number; data: unknown }>();
  private hostUnbindDb: (() => void) | null = null;

  // Live P2P Client state (WebRTC DataChannel + Encrypted MQTT WSS Relay fallback)
  private clientBus: MultiRelaySignalingBus | null = null;
  private clientId: string = '';
  private clientRelayReady = false;
  private clientPc: RTCPeerConnection | null = null;
  private clientDc: RTCDataChannel | null = null;
  private clientConnectingPromise: Promise<{ mode: 'dc' | 'relay'; dc: RTCDataChannel | null }> | null =
    null;
  private pendingRpcs = new Map<string, PendingRpc>();
  private clientStateListeners = new Set<(state: ClientGameState) => void>();
  private clientAuthErrorListeners = new Set<() => void>();
  private preloadedStates = new Map<string, ClientGameState>();

  // Offline-Master Fallback Engine state
  private offlineEngine: LocalHostEngine | null = null;
  private offlinePlayerId: string | null = null;
  private offlineSyncBus: MultiRelaySignalingBus | null = null;

  private statusListeners = new Set<(snap: P2PStatusSnapshot) => void>();

  constructor() {
    if (typeof window !== 'undefined') {
      window.addEventListener('beforeunload', () => this.teardownP2P());
      window.addEventListener('pagehide', () => this.teardownP2P());
    }
  }

  public getMode(): TransportMode {
    return this.mode;
  }

  public getRoomCode(): string {
    return this.roomCode || localHostEngine.getRoomCode();
  }

  public getStatusSnapshot(): P2PStatusSnapshot {
    const authedPlayers = new Set<string>();
    let openAnonymous = 0;
    for (const sess of this.hostSessions.values()) {
      if (!sess.dc || sess.dc.readyState !== 'open') continue;
      if (sess.authed && sess.playerId) authedPlayers.add(sess.playerId);
      else openAnonymous += 1;
    }
    const cutoff = Date.now() - 15 * 60_000;
    for (const rSess of this.hostRelaySessions.values()) {
      if (rSess.lastSeen < cutoff) continue;
      if (rSess.authed && rSess.playerId) authedPlayers.add(rSess.playerId);
      else if (rSess.authed) openAnonymous += 1;
    }
    return {
      mode: this.mode,
      status: this.p2pStatus,
      roomCode: this.roomCode,
      connectedPlayers: authedPlayers.size || openAnonymous,
      error: this.p2pError,
    };
  }

  private emitStatus(): void {
    const snap = this.getStatusSnapshot();
    for (const cb of this.statusListeners) {
      cb(snap);
    }
  }

  public subscribeStatus(cb: (snap: P2PStatusSnapshot) => void): () => void {
    this.statusListeners.add(cb);
    cb(this.getStatusSnapshot());
    return () => {
      this.statusListeners.delete(cb);
    };
  }

  public getCustomServerUrl(): string {
    if (typeof window === 'undefined') return '';
    try {
      const params = new URLSearchParams(window.location.search);
      const fromUrl = params.get('api') || params.get('serverUrl');
      if (fromUrl && /^https?:\/\//i.test(fromUrl.trim())) {
        const clean = fromUrl.trim().replace(/\/+$/, '');
        localStorage.setItem(CUSTOM_SERVER_URL_KEY, clean);
        return clean;
      }
      return (localStorage.getItem(CUSTOM_SERVER_URL_KEY) || '').trim().replace(/\/+$/, '');
    } catch {
      return '';
    }
  }

  public setCustomServerUrl(url: string): string {
    const clean = url.trim().replace(/\/+$/, '');
    try {
      if (clean && /^https?:\/\//i.test(clean)) {
        localStorage.setItem(CUSTOM_SERVER_URL_KEY, clean);
        return clean;
      }
      localStorage.removeItem(CUSTOM_SERVER_URL_KEY);
    } catch {
      // ignore
    }
    return '';
  }

  private resolveServerUrl(urlPath: string): string {
    if (/^https?:\/\//i.test(urlPath)) return urlPath;
    const base = this.getCustomServerUrl();
    return base ? `${base}${urlPath}` : urlPath;
  }

  public async detectServerAvailable(): Promise<boolean> {
    if (typeof window === 'undefined') return false;
    const customBase = this.getCustomServerUrl();
    if (window.location.protocol === 'file:' && !customBase) return false;
    try {
      const controller = new AbortController();
      const t = window.setTimeout(() => controller.abort(), 2200);
      const res = await fetch(this.resolveServerUrl('/api/health'), {
        signal: controller.signal,
        cache: 'no-store',
      });
      window.clearTimeout(t);
      if (!res.ok) return false;
      const data = await res.json();
      return Boolean(data?.ok);
    } catch {
      return false;
    }
  }

  public saveActiveTransportMeta(meta: { mode: TransportMode; roomCode?: string }): void {
    try {
      localStorage.setItem(SESSION_MODE_KEY, JSON.stringify(meta));
    } catch {
      // ignore
    }
  }

  public loadActiveTransportMeta(): { mode: TransportMode; roomCode?: string } | null {
    try {
      const raw = localStorage.getItem(SESSION_MODE_KEY);
      if (!raw) return null;
      return JSON.parse(raw) as { mode: TransportMode; roomCode?: string };
    } catch {
      return null;
    }
  }

  public clearActiveTransportMeta(): void {
    try {
      localStorage.removeItem(SESSION_MODE_KEY);
    } catch {
      // ignore
    }
  }

  private saveCachedSnapshot(roomCode: string, snap: PublicRoomSnapshot): void {
    try {
      const existing = this.loadCachedSnapshot(roomCode);
      if (existing && existing.updatedAt > snap.updatedAt) return;
      localStorage.setItem(snapshotCacheKey(roomCode), JSON.stringify(snap));
    } catch {
      // ignore storage quota errors
    }
  }

  private loadCachedSnapshot(roomCode: string): PublicRoomSnapshot | null {
    try {
      const raw = localStorage.getItem(snapshotCacheKey(roomCode));
      if (!raw) return null;
      const parsed = JSON.parse(raw) as PublicRoomSnapshot;
      if (!parsed || parsed.v !== 2) return null;
      return parsed;
    } catch {
      return null;
    }
  }

  private getLastAppliedSnapshotTs(roomCode: string): number {
    try {
      const val = localStorage.getItem(snapshotAppliedTsKey(roomCode));
      return val ? Number(val) || 0 : 0;
    } catch {
      return 0;
    }
  }

  private setLastAppliedSnapshotTs(roomCode: string, ts: number): void {
    try {
      localStorage.setItem(snapshotAppliedTsKey(roomCode), String(ts));
    } catch {
      // ignore
    }
  }

  private loadOutbox(roomCode: string): OfflinePlayerAction[] {
    try {
      const raw = localStorage.getItem(outboxStorageKey(roomCode));
      if (!raw) return [];
      const arr = JSON.parse(raw);
      return Array.isArray(arr) ? (arr as OfflinePlayerAction[]) : [];
    } catch {
      return [];
    }
  }

  private saveOutbox(roomCode: string, actions: OfflinePlayerAction[]): void {
    try {
      localStorage.setItem(outboxStorageKey(roomCode), JSON.stringify(actions));
    } catch {
      // ignore
    }
  }

  private pruneConfirmedOutbox(roomCode: string, confirmedIds?: string[]): OfflinePlayerAction[] {
    const outbox = this.loadOutbox(roomCode);
    if (!confirmedIds || confirmedIds.length === 0 || outbox.length === 0) return outbox;
    const set = new Set(confirmedIds);
    const remaining = outbox.filter((a) => !set.has(a.actionId));
    if (remaining.length !== outbox.length) {
      this.saveOutbox(roomCode, remaining);
    }
    return remaining;
  }

  private publishOutboxToRelay(
    bus: MultiRelaySignalingBus | null,
    roomCode: string,
    playerId: string
  ): void {
    if (!bus || !playerId) return;
    const actions = this.loadOutbox(roomCode).filter((a) => a.playerId === playerId);
    const topicBase = getRoomTopicBase(roomCode);
    const batch: RetainedInboxBatch = {
      v: 2,
      playerId,
      updatedAt: Date.now(),
      actions,
    };
    bus.publishRaw(`${topicBase}/inbox/${playerId}`, JSON.stringify(batch), true);
  }

  private applySnapshotToOfflineEngine(
    roomCode: string,
    engine: LocalHostEngine,
    snap: PublicRoomSnapshot,
    authHeader?: string
  ): void {
    const lastTs = this.getLastAppliedSnapshotTs(roomCode);
    const statusRes = engine.handleRequest('GET', '/api/state', undefined, authHeader);
    const hasPlayers =
      snap.players.length > 0 &&
      (!(statusRes.data as ClientGameState | undefined)?.ingredients?.length || snap.updatedAt > lastTs);

    if (snap.updatedAt > lastTs || hasPlayers) {
      this.saveCachedSnapshot(roomCode, snap);
      engine.applyPublicRoomSnapshot(snap);
      this.setLastAppliedSnapshotTs(roomCode, snap.updatedAt);

      const remaining = this.pruneConfirmedOutbox(roomCode, snap.recentProcessedActionIds);
      if (remaining.length > 0 && authHeader) {
        for (const action of remaining) {
          engine.handleRequest(action.method, action.path, action.body, authHeader);
        }
      }
    }
  }

  public resetToServerMode(): void {
    this.teardownP2P();
    this.mode = 'server';
    this.p2pStatus = 'offline';
    this.p2pError = null;
    this.clearActiveTransportMeta();
    this.emitStatus();
  }

  public teardownP2P(): void {
    if (this.hostOnlineGuardTimer !== null) {
      window.clearTimeout(this.hostOnlineGuardTimer);
      this.hostOnlineGuardTimer = null;
    }
    if (this.hostSnapshotTimer !== null) {
      window.clearTimeout(this.hostSnapshotTimer);
      this.hostSnapshotTimer = null;
    }
    if (this.hostUnbindDb) {
      this.hostUnbindDb();
      this.hostUnbindDb = null;
    }
    for (const sess of this.hostSessions.values()) {
      try {
        sess.dc?.close();
      } catch {
        // ignore
      }
      try {
        sess.pc.close();
      } catch {
        // ignore
      }
    }
    this.hostSessions.clear();
    this.hostRelaySessions.clear();
    this.hostRpcCache.clear();
    if (this.hostBus) {
      this.hostBus.close();
      this.hostBus = null;
    }

    for (const pending of this.pendingRpcs.values()) {
      window.clearTimeout(pending.timer);
      pending.reject(new Error('Соединение закрыто'));
    }
    this.pendingRpcs.clear();

    if (this.clientDc) {
      try {
        this.clientDc.close();
      } catch {
        // ignore
      }
      this.clientDc = null;
    }
    if (this.clientPc) {
      try {
        this.clientPc.close();
      } catch {
        // ignore
      }
      this.clientPc = null;
    }
    if (this.clientBus) {
      this.clientBus.close();
      this.clientBus = null;
    }
    this.clientRelayReady = false;
    this.clientId = '';
    if (this.offlineSyncBus) {
      this.offlineSyncBus.close();
      this.offlineSyncBus = null;
    }
    this.offlineEngine = null;
    this.offlinePlayerId = null;
    this.clientConnectingPromise = null;
  }

  private async publishHostSnapshotNow(targetCode: string, targetRelayName?: string): Promise<void> {
    if (this.mode !== 'p2p-host' || !this.hostBus) return;
    // CRITICAL: Never compute/cache hostLastSnapHash if no internet relay is online yet!
    if (!this.hostBus.isOnline()) return;

    const snap = localHostEngine.exportPublicRoomSnapshot();
    const hasMeaningfulData =
      snap.players.length > 0 ||
      Object.keys(snap.effectsCatalog).length > 0 ||
      snap.ingredients.length > 0 ||
      Object.keys(snap.boardHexes).length > 0;
    if (!hasMeaningfulData) return;

    this.saveCachedSnapshot(targetCode, snap);
    const { enc, payload } = await encodePayloadForRelay(targetCode, snap);
    if (this.mode !== 'p2p-host' || !this.hostBus || !this.hostBus.isOnline()) return;

    const hash = sha256Hex(payload).slice(0, 16);
    if (!targetRelayName && hash === this.hostLastSnapHash) return;
    this.hostLastSnapHash = hash;

    const topicBase = getRoomTopicBase(targetCode);
    const total = Math.max(1, Math.ceil(payload.length / SNAPSHOT_MQTT_CHUNK_LIMIT));
    const publishFn = (topic: string, data: string, retain: boolean) => {
      if (!this.hostBus) return;
      if (targetRelayName) {
        this.hostBus.publishRawToRelay(targetRelayName, topic, data, retain);
      } else {
        this.hostBus.publishRaw(topic, data, retain);
      }
    };

    for (let idx = 0; idx < total; idx++) {
      const part = payload.slice(
        idx * SNAPSHOT_MQTT_CHUNK_LIMIT,
        (idx + 1) * SNAPSHOT_MQTT_CHUNK_LIMIT
      );
      const chunkPayload: SnapshotChunkPayload = { hash, idx, part };
      publishFn(`${topicBase}/snap/c/${idx}`, JSON.stringify(chunkPayload), true);
    }

    const meta: SnapshotMetaPayload = {
      v: 2,
      ts: snap.updatedAt,
      total,
      hash,
      enc,
    };
    publishFn(`${topicBase}/snap/meta`, JSON.stringify(meta), true);
  }

  private scheduleHostSnapshotPublish(targetCode: string, delayMs = 450): void {
    if (this.hostSnapshotTimer !== null) {
      window.clearTimeout(this.hostSnapshotTimer);
    }
    this.hostSnapshotTimer = window.setTimeout(() => {
      this.hostSnapshotTimer = null;
      void this.publishHostSnapshotNow(targetCode);
    }, delayMs);
  }

  private async publishEncryptedToClient(
    roomCode: string,
    topic: string,
    data: unknown
  ): Promise<void> {
    if (!this.hostBus || this.mode !== 'p2p-host') return;
    const envStr = await encodeEncryptedEnvelopeString(roomCode, data);
    if (!this.hostBus || this.mode !== 'p2p-host') return;
    const frames = splitMqttLargeText(envStr);
    for (const frame of frames) {
      this.hostBus.publishRaw(topic, frame, false);
    }
  }

  private async publishEncryptedToHost(
    bus: MultiRelaySignalingBus,
    roomCode: string,
    topic: string,
    data: unknown
  ): Promise<void> {
    const envStr = await encodeEncryptedEnvelopeString(roomCode, data);
    const frames = splitMqttLargeText(envStr);
    for (const frame of frames) {
      bus.publishRaw(topic, frame, false);
    }
  }

  public startHostMode(preferredRoomCode?: string): void {
    const targetCode = normalizeRoomCode(preferredRoomCode || localHostEngine.getRoomCode());
    if (this.mode === 'p2p-host' && this.hostBus && this.roomCode === targetCode) {
      return;
    }

    this.teardownP2P();
    this.mode = 'p2p-host';
    this.roomCode = targetCode;
    this.p2pStatus = 'connecting';
    this.p2pError = null;
    this.hostLastSnapHash = '';
    this.saveActiveTransportMeta({ mode: 'p2p-host', roomCode: targetCode });
    this.emitStatus();

    const topicBase = getRoomTopicBase(targetCode);
    const toHostTopic = `${topicBase}/to-host`;
    const inboxWildcard = `${topicBase}/inbox/#`;
    const rpcReqWildcard = `${topicBase}/rpc/req/#`;

    this.hostOnlineGuardTimer = window.setTimeout(() => {
      if (this.mode === 'p2p-host' && this.hostBus && !this.hostBus.isOnline()) {
        this.p2pStatus = 'error';
        this.p2pError = 'Не удалось подключиться к сети. Проверьте интернет-соединение.';
        this.emitStatus();
      }
    }, 9000);

    const handleRpcMessage = async (clientId: string, fullText: string) => {
      if (this.mode !== 'p2p-host' || !this.hostBus) return;
      const rpc = await decodeEncryptedEnvelopeString<RpcPacket>(targetCode, fullText);
      if (!rpc || typeof rpc !== 'object') return;
      const resTopic = `${topicBase}/rpc/res/${clientId}`;
      const stateTopic = `${topicBase}/state/${clientId}`;

      if (rpc.type === 'auth' && typeof rpc.token === 'string') {
        const verified = localHostEngine.verifyToken(rpc.token);
        if (!verified) {
          await this.publishEncryptedToClient(targetCode, stateTopic, { type: 'auth_error' });
          return;
        }
        this.hostRelaySessions.set(clientId, {
          clientId,
          role: verified.role,
          playerId: verified.playerId,
          viewAsPlayerId: verified.role === 'master' ? (rpc.viewAsPlayerId ?? null) : null,
          authed: true,
          lastSeen: Date.now(),
        });
        this.emitStatus();
        const state = localHostEngine.buildStateForViewer(
          verified.role,
          verified.role === 'master' ? (rpc.viewAsPlayerId ?? null) : verified.playerId
        );
        await this.publishEncryptedToClient(targetCode, stateTopic, { type: 'state', state });
        await this.publishEncryptedToClient(targetCode, stateTopic, {
          type: 'snapshot',
          snapshot: localHostEngine.exportPublicRoomSnapshot(),
        });
        return;
      }

      if (rpc.type === 'offline_action' && rpc.action) {
        const applied = localHostEngine.applyIncomingOfflinePlayerAction(rpc.action);
        if (applied) {
          this.scheduleHostSnapshotPublish(targetCode, 250);
        }
        await this.publishEncryptedToClient(targetCode, resTopic, {
          type: 'offline_action_ack',
          actionId: rpc.action.actionId,
        });
        return;
      }

      if (rpc.type === 'api' && rpc.reqId && rpc.method && rpc.path) {
        const existingSess = this.hostRelaySessions.get(clientId);
        if (existingSess) existingSess.lastSeen = Date.now();

        const cached = this.hostRpcCache.get(rpc.reqId);
        if (cached && Date.now() - cached.ts < 30_000) {
          await this.publishEncryptedToClient(targetCode, resTopic, {
            type: 'api_res',
            reqId: rpc.reqId,
            status: cached.status,
            data: cached.data,
          });
          return;
        }

        const res = localHostEngine.handleRequest(
          rpc.method,
          rpc.path,
          rpc.body,
          rpc.authHeader
        );
        this.hostRpcCache.set(rpc.reqId, {
          ts: Date.now(),
          status: res.status,
          data: res.data,
        });
        if (this.hostRpcCache.size > 200) {
          const cutoff = Date.now() - 30_000;
          for (const [k, v] of this.hostRpcCache.entries()) {
            if (v.ts < cutoff) this.hostRpcCache.delete(k);
          }
        }

        if (rpc.path === '/api/auth/login' && res.status === 200) {
          const d = res.data as {
            role?: 'master' | 'player';
            playerId?: string;
            token?: string;
          };
          if (d?.token) {
            this.hostRelaySessions.set(clientId, {
              clientId,
              role: d.role === 'master' ? 'master' : 'player',
              playerId: d.playerId,
              authed: true,
              lastSeen: Date.now(),
            });
            this.emitStatus();
            await this.publishEncryptedToClient(targetCode, stateTopic, {
              type: 'snapshot',
              snapshot: localHostEngine.exportPublicRoomSnapshot(),
            });
          }
        }

        await this.publishEncryptedToClient(targetCode, resTopic, {
          type: 'api_res',
          reqId: rpc.reqId,
          status: res.status,
          data: res.data,
        });
      }
    };

    const rpcAssembler = createMqttTextAssembler((topic, fullText) => {
      const prefix = `${topicBase}/rpc/req/`;
      if (!topic.startsWith(prefix)) return;
      const clientId = topic.slice(prefix.length);
      if (!clientId) return;
      void handleRpcMessage(clientId, fullText);
    });

    const handleTopicPayload = (topic: string, rawPayload: string) => {
      if (this.mode !== 'p2p-host') return;
      if (topic.startsWith(`${topicBase}/rpc/req/`)) {
        rpcAssembler(topic, rawPayload);
        return;
      }
      if (!topic.startsWith(`${topicBase}/inbox`)) return;
      try {
        const parsed = JSON.parse(rawPayload) as Partial<RetainedInboxBatch> &
          Partial<SignalingEnvelope>;
        let changed = false;
        if (Array.isArray(parsed?.actions)) {
          for (const action of parsed.actions) {
            if (localHostEngine.applyIncomingOfflinePlayerAction(action)) {
              changed = true;
            }
          }
        } else if (parsed?.kind === 'player_action' && parsed.action) {
          if (
            localHostEngine.applyIncomingOfflinePlayerAction(
              parsed.action as OfflinePlayerAction
            )
          ) {
            changed = true;
          }
        }
        if (changed) {
          this.scheduleHostSnapshotPublish(targetCode, 250);
        }
      } catch {
        // ignore malformed inbox messages
      }
    };

    const handleSignal = async (msg: SignalingEnvelope) => {
      if (!this.hostBus || this.mode !== 'p2p-host') return;
      if (msg.kind === 'player_action' && msg.action) {
        if (
          localHostEngine.applyIncomingOfflinePlayerAction(msg.action as OfflinePlayerAction)
        ) {
          this.scheduleHostSnapshotPublish(targetCode, 250);
        }
        return;
      }

      const clientId = msg.from;
      if (!clientId) return;
      const toClientTopic = `${topicBase}/to-client/${clientId}`;

      if (msg.kind === 'ping') {
        this.hostBus.publish(toClientTopic, { kind: 'pong', from: 'host' });
        return;
      }

      if (msg.kind === 'offer' && msg.sdp) {
        const incomingSdp = msg.sdp.sdp || '';
        const existing = this.hostSessions.get(clientId);

        if (existing && existing.offerSdp === incomingSdp) {
          this.hostBus.publish(toClientTopic, { kind: 'host_ack', from: 'host' });
          if (existing.answerSdp) {
            this.hostBus.publish(toClientTopic, {
              kind: 'answer',
              from: 'host',
              sdp: existing.answerSdp,
            });
            for (const cand of existing.localCandidates) {
              this.hostBus.publish(toClientTopic, {
                kind: 'ice',
                from: 'host',
                candidate: cand,
              });
            }
          }
          return;
        }

        if (existing) {
          try {
            existing.dc?.close();
          } catch {
            // ignore
          }
          try {
            existing.pc.close();
          } catch {
            // ignore
          }
          this.hostSessions.delete(clientId);
        }

        this.hostBus.publish(toClientTopic, { kind: 'host_ack', from: 'host' });

        if (typeof RTCPeerConnection === 'undefined') return;
        const pc = new RTCPeerConnection({ iceServers: RTC_ICE_SERVERS });
        const session: HostPeerSession = {
          clientId,
          pc,
          dc: null,
          offerSdp: incomingSdp,
          answerSdp: null,
          localCandidates: [],
          pendingRemoteCandidates: [],
          remoteDescSet: false,
          role: 'player',
          authed: false,
        };
        this.hostSessions.set(clientId, session);

        pc.onicecandidate = (evt) => {
          if (evt.candidate && this.hostBus && this.hostSessions.get(clientId) === session) {
            const candInit = evt.candidate.toJSON();
            session.localCandidates.push(candInit);
            this.hostBus.publish(toClientTopic, {
              kind: 'ice',
              from: 'host',
              candidate: candInit,
            });
          }
        };

        pc.onconnectionstatechange = () => {
          if (pc.connectionState === 'failed' || pc.connectionState === 'closed') {
            if (this.hostSessions.get(clientId) === session) {
              this.hostSessions.delete(clientId);
              this.emitStatus();
            }
          }
        };

        pc.ondatachannel = (evt) => {
          const dc = evt.channel;
          session.dc = dc;

          const assemble = createMessageAssembler((parsed) => {
            if (!parsed || typeof parsed !== 'object') return;
            const rpc = parsed as RpcPacket;

            if (rpc.type === 'auth' && typeof rpc.token === 'string') {
              const verified = localHostEngine.verifyToken(rpc.token);
              if (!verified) {
                sendChunkedJson(dc, { type: 'auth_error' });
                return;
              }
              session.role = verified.role;
              session.playerId = verified.playerId;
              session.viewAsPlayerId =
                verified.role === 'master' ? (rpc.viewAsPlayerId ?? null) : null;
              session.authed = true;
              this.emitStatus();
              const state = localHostEngine.buildStateForViewer(
                verified.role,
                verified.role === 'master' ? (rpc.viewAsPlayerId ?? null) : verified.playerId
              );
              sendChunkedJson(dc, { type: 'state', state });
              sendChunkedJson(dc, {
                type: 'snapshot',
                snapshot: localHostEngine.exportPublicRoomSnapshot(),
              });
              return;
            }

            if (rpc.type === 'offline_action' && rpc.action) {
              const applied = localHostEngine.applyIncomingOfflinePlayerAction(rpc.action);
              if (applied) {
                this.scheduleHostSnapshotPublish(targetCode, 250);
              }
              sendChunkedJson(dc, {
                type: 'offline_action_ack',
                actionId: rpc.action.actionId,
              });
              return;
            }

            if (rpc.type === 'api' && rpc.reqId && rpc.method && rpc.path) {
              const res = localHostEngine.handleRequest(
                rpc.method,
                rpc.path,
                rpc.body,
                rpc.authHeader
              );
              if (rpc.path === '/api/auth/login' && res.status === 200) {
                const d = res.data as {
                  role?: 'master' | 'player';
                  playerId?: string;
                  token?: string;
                };
                if (d?.token) {
                  session.role = d.role === 'master' ? 'master' : 'player';
                  session.playerId = d.playerId;
                  session.authed = true;
                  this.emitStatus();
                  sendChunkedJson(dc, {
                    type: 'snapshot',
                    snapshot: localHostEngine.exportPublicRoomSnapshot(),
                  });
                }
              }
              sendChunkedJson(dc, {
                type: 'api_res',
                reqId: rpc.reqId,
                status: res.status,
                data: res.data,
              });
            }
          });

          dc.onopen = () => {
            this.emitStatus();
          };
          dc.onmessage = (msgEvt) => {
            if (typeof msgEvt.data === 'string') assemble(msgEvt.data);
          };
          dc.onclose = () => {
            if (this.hostSessions.get(clientId) === session) {
              this.hostSessions.delete(clientId);
              this.emitStatus();
            }
          };
          dc.onerror = () => {
            if (this.hostSessions.get(clientId) === session) {
              this.hostSessions.delete(clientId);
              this.emitStatus();
            }
          };
        };

        try {
          await pc.setRemoteDescription(new RTCSessionDescription(msg.sdp));
          session.remoteDescSet = true;
          for (const cand of session.pendingRemoteCandidates) {
            try {
              await pc.addIceCandidate(new RTCIceCandidate(cand));
            } catch {
              // ignore stale candidate
            }
          }
          session.pendingRemoteCandidates = [];

          const answer = await pc.createAnswer();
          await pc.setLocalDescription(answer);
          const answerInit: RTCSessionDescriptionInit = {
            type: answer.type,
            sdp: pc.localDescription?.sdp || answer.sdp,
          };
          session.answerSdp = answerInit;
          if (this.hostBus && this.hostSessions.get(clientId) === session) {
            this.hostBus.publish(toClientTopic, {
              kind: 'answer',
              from: 'host',
              sdp: answerInit,
            });
          }
        } catch {
          if (this.hostSessions.get(clientId) === session) {
            this.hostSessions.delete(clientId);
          }
        }
      } else if (msg.kind === 'ice' && msg.candidate) {
        const session = this.hostSessions.get(clientId);
        if (!session) return;
        if (session.remoteDescSet) {
          try {
            await session.pc.addIceCandidate(new RTCIceCandidate(msg.candidate));
          } catch {
            // ignore
          }
        } else {
          session.pendingRemoteCandidates.push(msg.candidate);
        }
      }
    };

    this.hostBus = new MultiRelaySignalingBus(
      [toHostTopic, inboxWildcard, rpcReqWildcard],
      (msg) => {
        void handleSignal(msg);
      },
      (online) => {
        if (this.mode !== 'p2p-host') return;
        if (online) {
          if (this.hostOnlineGuardTimer !== null) {
            window.clearTimeout(this.hostOnlineGuardTimer);
            this.hostOnlineGuardTimer = null;
          }
          this.p2pStatus = 'online';
          this.p2pError = null;
        } else if (this.p2pStatus === 'online') {
          this.p2pStatus = 'connecting';
        }
        this.emitStatus();
      },
      handleTopicPayload,
      {
        onRelayReady: (relayName) => {
          if (this.mode !== 'p2p-host') return;
          void this.publishHostSnapshotNow(targetCode, relayName);
        },
      }
    );

    this.hostUnbindDb = localHostEngine.subscribe(() => {
      const publicSnap = localHostEngine.exportPublicRoomSnapshot();
      for (const sess of this.hostSessions.values()) {
        if (!sess.authed || !sess.dc || sess.dc.readyState !== 'open') continue;
        const targetViewerId = sess.role === 'master' ? (sess.viewAsPlayerId ?? null) : sess.playerId;
        const state = localHostEngine.buildStateForViewer(sess.role, targetViewerId);
        try {
          sendChunkedJson(sess.dc, { type: 'state', state });
          sendChunkedJson(sess.dc, { type: 'snapshot', snapshot: publicSnap });
        } catch {
          // ignore
        }
      }
      const cutoff = Date.now() - 2 * 3600_000;
      for (const [cid, rSess] of this.hostRelaySessions.entries()) {
        if (rSess.lastSeen < cutoff) {
          this.hostRelaySessions.delete(cid);
          continue;
        }
        if (!rSess.authed) continue;
        const targetViewerId = rSess.role === 'master' ? (rSess.viewAsPlayerId ?? null) : rSess.playerId;
        const state = localHostEngine.buildStateForViewer(rSess.role, targetViewerId);
        void this.publishEncryptedToClient(targetCode, `${topicBase}/state/${cid}`, {
          type: 'state',
          state,
        });
      }
      this.scheduleHostSnapshotPublish(targetCode, 450);
    });
  }

  public regenerateHostRoomCode(): string {
    const next = localHostEngine.regenerateRoomCode();
    if (this.mode === 'p2p-host') {
      this.startHostMode(next);
    } else {
      this.roomCode = next;
      this.emitStatus();
    }
    return next;
  }

  private handleIncomingClientPacket(cleanCode: string, packet: RpcPacket): void {
    if (packet.type === 'api_res' && packet.reqId) {
      const pending = this.pendingRpcs.get(packet.reqId);
      if (pending) {
        this.pendingRpcs.delete(packet.reqId);
        window.clearTimeout(pending.timer);
        pending.resolve({ status: packet.status ?? 200, data: packet.data });
      }
    } else if (packet.type === 'state' && packet.state) {
      for (const cb of this.clientStateListeners) {
        cb(packet.state);
      }
    } else if (packet.type === 'snapshot' && packet.snapshot) {
      this.saveCachedSnapshot(cleanCode, packet.snapshot);
      this.pruneConfirmedOutbox(cleanCode, packet.snapshot.recentProcessedActionIds);
    } else if (packet.type === 'offline_action_ack' && packet.actionId) {
      this.pruneConfirmedOutbox(cleanCode, [packet.actionId]);
    } else if (packet.type === 'auth_error') {
      for (const cb of this.clientAuthErrorListeners) {
        cb();
      }
    }
  }

  public async reconnectClient(rawRoomCode?: string): Promise<void> {
    const code = rawRoomCode || this.roomCode;
    if (!code) return;
    try {
      await this.connectToLiveHost(code);
    } catch {
      // status snapshot already reflects error
    }
  }

  private async connectToLiveHost(
    rawRoomCode: string,
    opts?: {
      extraSubscribeTopics?: string[];
      onTopicPayload?: (topic: string, payload: string) => void;
    }
  ): Promise<{ mode: 'dc' | 'relay'; dc: RTCDataChannel | null }> {
    const cleanCode = normalizeRoomCode(rawRoomCode);
    if (cleanCode.length < 4) {
      throw new Error('Введите корректный код сервера');
    }

    if (this.mode === 'p2p-client' && this.roomCode === cleanCode) {
      if (this.clientDc && this.clientDc.readyState === 'open') {
        return { mode: 'dc', dc: this.clientDc };
      }
      if (this.clientRelayReady && this.clientBus && this.clientBus.isOnline()) {
        return { mode: 'relay', dc: null };
      }
      if (this.clientConnectingPromise) {
        return this.clientConnectingPromise;
      }
    }

    this.teardownP2P();
    this.mode = 'p2p-client';
    this.roomCode = cleanCode;
    this.p2pStatus = 'connecting';
    this.p2pError = null;
    this.saveActiveTransportMeta({ mode: 'p2p-client', roomCode: cleanCode });
    this.emitStatus();

    const clientId = `c_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
    this.clientId = clientId;

    const topicBase = getRoomTopicBase(cleanCode);
    const toHostTopic = `${topicBase}/to-host`;
    const toClientTopic = `${topicBase}/to-client/${clientId}`;
    const rpcResTopic = `${topicBase}/rpc/res/${clientId}`;
    const stateTopic = `${topicBase}/state/${clientId}`;

    const promise = new Promise<{ mode: 'dc' | 'relay'; dc: RTCDataChannel | null }>(
      (resolve, reject) => {
        let settled = false;
        let pulseTimer: number | null = null;
        let netTimeoutTimer: number | null = null;
        let hostAckTimeoutTimer: number | null = null;
        let relayGraceTimer: number | null = null;
        let hostAlive = false;

        const hasWebRtc = typeof RTCPeerConnection !== 'undefined';
        const pc = hasWebRtc ? new RTCPeerConnection({ iceServers: RTC_ICE_SERVERS }) : null;
        this.clientPc = pc;
        const dc = pc ? pc.createDataChannel('alchemy', { ordered: true }) : null;
        this.clientDc = dc;

        let remoteDescSet = false;
        let offerInit: RTCSessionDescriptionInit | null = null;
        const localCandidates: RTCIceCandidateInit[] = [];
        const pendingRemoteCandidates: RTCIceCandidateInit[] = [];

        const cleanupTimers = () => {
          if (pulseTimer !== null) {
            window.clearInterval(pulseTimer);
            pulseTimer = null;
          }
          if (netTimeoutTimer !== null) {
            window.clearTimeout(netTimeoutTimer);
            netTimeoutTimer = null;
          }
          if (hostAckTimeoutTimer !== null) {
            window.clearTimeout(hostAckTimeoutTimer);
            hostAckTimeoutTimer = null;
          }
          if (relayGraceTimer !== null) {
            window.clearTimeout(relayGraceTimer);
            relayGraceTimer = null;
          }
        };

        const resolveConnected = (via: 'dc' | 'relay') => {
          if (settled) return;
          settled = true;
          cleanupTimers();
          this.clientConnectingPromise = null;
          this.clientRelayReady = bus.isOnline();
          this.p2pStatus = 'online';
          this.p2pError = null;
          this.emitStatus();
          resolve({ mode: via, dc: via === 'dc' ? dc : null });
        };

        const fail = (codeMsg: string) => {
          if (settled) return;
          settled = true;
          cleanupTimers();
          this.clientConnectingPromise = null;
          this.p2pStatus = 'error';
          this.p2pError = codeMsg;
          this.emitStatus();
          reject(new Error(codeMsg));
        };

        const armHostAckTimer = () => {
          if (hostAckTimeoutTimer !== null || hostAlive || settled) return;
          hostAckTimeoutTimer = window.setTimeout(() => {
            if (!settled && !hostAlive) {
              fail(`HOST_OFFLINE:${cleanCode}`);
            }
          }, 9000);
        };

        const markHostAlive = () => {
          if (hostAlive || settled) return;
          hostAlive = true;
          if (hostAckTimeoutTimer !== null) {
            window.clearTimeout(hostAckTimeoutTimer);
            hostAckTimeoutTimer = null;
          }
          if (dc && dc.readyState === 'open') {
            resolveConnected('dc');
            return;
          }
          if (!hasWebRtc || pc?.iceConnectionState === 'failed') {
            resolveConnected('relay');
            return;
          }
          // Brief grace for direct WebRTC on LAN/WiFi; seamlessly use encrypted WSS relay if NAT/4G/VPN blocks UDP
          if (relayGraceTimer === null) {
            relayGraceTimer = window.setTimeout(() => {
              if (!settled && bus.isOnline()) {
                resolveConnected('relay');
              }
            }, 950);
          }
        };

        netTimeoutTimer = window.setTimeout(() => {
          if (!settled && !bus.isOnline()) {
            fail('NETWORK_UNREACHABLE');
          }
        }, 12_000);

        const dcAssembler = createMessageAssembler((parsed) => {
          if (!parsed || typeof parsed !== 'object') return;
          this.handleIncomingClientPacket(cleanCode, parsed as RpcPacket);
        });

        const mqttRpcAssembler = createMqttTextAssembler(async (_topic, fullText) => {
          const decoded = await decodeEncryptedEnvelopeString<RpcPacket>(cleanCode, fullText);
          if (!decoded || typeof decoded !== 'object') return;
          this.handleIncomingClientPacket(cleanCode, decoded);
        });

        if (dc) {
          dc.onopen = () => {
            if (settled) {
              // Late WebRTC upgrade while relay is already active — transparent!
              this.clientDc = dc;
              return;
            }
            resolveConnected('dc');
          };
          dc.onmessage = (evt) => {
            if (typeof evt.data === 'string') dcAssembler(evt.data);
          };
          dc.onclose = () => {
            if (this.clientDc === dc) {
              this.clientDc = null;
              if (!this.clientRelayReady || !this.clientBus?.isOnline()) {
                this.p2pStatus = 'error';
                this.p2pError = 'Соединение с сервером Мастера закрыто';
                this.emitStatus();
              }
            }
          };
          dc.onerror = () => {
            // Do not fail if relay can handle traffic!
            if (!settled && hostAlive && bus.isOnline()) {
              resolveConnected('relay');
            }
          };
        }

        if (pc) {
          pc.oniceconnectionstatechange = () => {
            if (
              !settled &&
              hostAlive &&
              bus.isOnline() &&
              (pc.iceConnectionState === 'failed' || pc.iceConnectionState === 'disconnected')
            ) {
              resolveConnected('relay');
            }
          };

          pc.onicecandidate = (evt) => {
            if (evt.candidate && this.clientPc === pc) {
              const candInit = evt.candidate.toJSON();
              localCandidates.push(candInit);
              if (bus.isOnline()) {
                bus.publish(toHostTopic, {
                  kind: 'ice',
                  from: clientId,
                  candidate: candInit,
                });
              }
            }
          };
        }

        const sendProbeNow = () => {
          if (settled || !bus.isOnline()) return;
          bus.publish(toHostTopic, {
            kind: 'ping',
            from: clientId,
          });
          if (offerInit) {
            bus.publish(toHostTopic, {
              kind: 'offer',
              from: clientId,
              sdp: offerInit,
            });
            for (const cand of localCandidates) {
              bus.publish(toHostTopic, {
                kind: 'ice',
                from: clientId,
                candidate: cand,
              });
            }
          }
        };

        const topics = [
          toClientTopic,
          rpcResTopic,
          stateTopic,
          ...(opts?.extraSubscribeTopics ?? []),
        ];
        const bus = new MultiRelaySignalingBus(
          topics,
          async (msg) => {
            if (this.clientBus !== bus) return;
            if (msg.kind === 'pong' || msg.kind === 'host_ack') {
              markHostAlive();
            } else if (msg.kind === 'answer' && msg.sdp && pc && !remoteDescSet) {
              markHostAlive();
              try {
                await pc.setRemoteDescription(new RTCSessionDescription(msg.sdp));
                remoteDescSet = true;
                for (const cand of pendingRemoteCandidates) {
                  try {
                    await pc.addIceCandidate(new RTCIceCandidate(cand));
                  } catch {
                    // ignore
                  }
                }
                pendingRemoteCandidates.length = 0;
              } catch {
                // ignore duplicate answer
              }
            } else if (msg.kind === 'ice' && msg.candidate && pc) {
              if (remoteDescSet) {
                try {
                  await pc.addIceCandidate(new RTCIceCandidate(msg.candidate));
                } catch {
                  // ignore
                }
              } else {
                pendingRemoteCandidates.push(msg.candidate);
              }
            }
          },
          (online) => {
            if (this.clientBus !== bus) return;
            if (online) {
              this.clientRelayReady = true;
              if (!settled) {
                if (netTimeoutTimer !== null) {
                  window.clearTimeout(netTimeoutTimer);
                  netTimeoutTimer = null;
                }
                armHostAckTimer();
                sendProbeNow();
              }
            } else {
              this.clientRelayReady = false;
            }
          },
          (topic, payload) => {
            if (topic === rpcResTopic || topic === stateTopic) {
              mqttRpcAssembler(topic, payload);
            }
            opts?.onTopicPayload?.(topic, payload);
          },
          {
            onRelayReady: () => {
              if (this.clientBus !== bus || settled) return;
              this.clientRelayReady = true;
              if (netTimeoutTimer !== null) {
                window.clearTimeout(netTimeoutTimer);
                netTimeoutTimer = null;
              }
              armHostAckTimer();
              sendProbeNow();
            },
          }
        );
        this.clientBus = bus;

        pulseTimer = window.setInterval(() => {
          if (!settled && bus.isOnline() && !hostAlive) {
            sendProbeNow();
          }
        }, 750) as unknown as number;

        if (pc) {
          pc.createOffer()
            .then((offer) => pc.setLocalDescription(offer).then(() => offer))
            .then((offer) => {
              if (settled || this.clientPc !== pc) return;
              offerInit = {
                type: offer.type,
                sdp: pc.localDescription?.sdp || offer.sdp,
              };
              if (bus.isOnline()) sendProbeNow();
            })
            .catch(() => {
              // WebRTC failure is non-fatal when encrypted MQTT WSS relay works
            });
        }
      }
    );

    this.clientConnectingPromise = promise;
    return promise;
  }

  private startOfflineSyncBus(cleanCode: string, playerId: string, token: string): void {
    if (this.offlineSyncBus) {
      this.offlineSyncBus.close();
      this.offlineSyncBus = null;
    }

    const topicBase = getRoomTopicBase(cleanCode);
    const snapAssembler = new SnapshotAssembler(cleanCode, topicBase, (snap) => {
      if (this.mode !== 'p2p-offline' || !this.offlineEngine) return;
      this.applySnapshotToOfflineEngine(
        cleanCode,
        this.offlineEngine,
        snap,
        `Bearer ${token}`
      );
      this.publishOutboxToRelay(this.offlineSyncBus, cleanCode, playerId);
    });

    this.offlineSyncBus = new MultiRelaySignalingBus(
      `${topicBase}/snap/#`,
      () => {
        // handled via onTopicPayload
      },
      (online) => {
        if (online && this.mode === 'p2p-offline') {
          this.publishOutboxToRelay(this.offlineSyncBus, cleanCode, playerId);
        }
      },
      snapAssembler.handleTopicPayload
    );
  }

  public async connectAndLoginPlayer(
    rawRoomCode: string,
    playerCode: string
  ): Promise<{
    token: string;
    role: 'master' | 'player';
    playerId?: string;
    offlineMode: boolean;
  }> {
    const cleanCode = normalizeRoomCode(rawRoomCode);
    if (cleanCode.length < 4) {
      throw new Error('Введите корректный код сервера');
    }

    const topicBase = getRoomTopicBase(cleanCode);
    let assembledSnapshot: PublicRoomSnapshot | null = this.loadCachedSnapshot(cleanCode);
    let snapshotReceivedFromNetwork = false;

    const snapAssembler = new SnapshotAssembler(cleanCode, topicBase, (snap) => {
      this.saveCachedSnapshot(cleanCode, snap);
      if (!assembledSnapshot || snap.updatedAt >= assembledSnapshot.updatedAt) {
        assembledSnapshot = snap;
        snapshotReceivedFromNetwork = true;
      }
    });

    let relayWasOnline = false;

    // Step 1: Connect to Live Host (WebRTC OR Encrypted MQTT WSS Relay) + collect retained snapshot concurrently
    try {
      const conn = await this.connectToLiveHost(cleanCode, {
        extraSubscribeTopics: [`${topicBase}/snap/#`],
        onTopicPayload: snapAssembler.handleTopicPayload,
      });
      relayWasOnline = Boolean(this.clientBus?.isOnline());

      const loginRes = await this.apiFetch('/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ code: playerCode }),
      });
      const data = (await loginRes.json()) as {
        token?: string;
        role?: 'master' | 'player';
        playerId?: string;
        error?: string;
      };
      if (!loginRes.ok || !data.token) {
        this.teardownP2P();
        this.p2pStatus = 'offline';
        this.emitStatus();
        throw new Error(data?.error || 'Неверный код игрока');
      }

      // Replay any pending offline outbox actions directly to live Master
      if (data.playerId) {
        const pending = this.loadOutbox(cleanCode).filter((a) => a.playerId === data.playerId);
        for (const action of pending) {
          if (conn.dc && conn.dc.readyState === 'open') {
            sendChunkedJson(conn.dc, { type: 'offline_action', action });
          } else if (this.clientBus && this.clientId) {
            void this.publishEncryptedToHost(
              this.clientBus,
              cleanCode,
              `${topicBase}/rpc/req/${this.clientId}`,
              { type: 'offline_action', action }
            );
          }
        }
      }

      // Preload initial state before returning so player never sees an uninitialized blank UI
      try {
        const stateRes = await this.apiFetch('/api/state', {
          headers: { Authorization: `Bearer ${data.token}` },
        });
        if (stateRes.ok) {
          const initState = (await stateRes.json()) as ClientGameState;
          if (initState && (initState.player || initState.role === 'master')) {
            this.preloadedStates.set(data.token, initState);
          }
        }
      } catch {
        // Fallback to assembled snapshot if available while live stream connects
        if (assembledSnapshot) {
          try {
            const tempEngine = createOfflineRoomEngine(cleanCode);
            tempEngine.applyPublicRoomSnapshot(assembledSnapshot);
            const snapState = tempEngine.buildStateForViewer(data.role ?? 'player', data.playerId);
            if (snapState.player) {
              this.preloadedStates.set(data.token, snapState);
            }
          } catch {
            // ignore
          }
        }
      }

      return {
        token: data.token,
        role: data.role ?? 'player',
        playerId: data.playerId,
        offlineMode: false,
      };
    } catch (err) {
      if (
        err instanceof Error &&
        (err.message.includes('Неверный') ||
          err.message.includes('код') ||
          err.message.includes('Введите') ||
          err.message.includes('Требуется') ||
          err.message.includes('доступ'))
      ) {
        throw err;
      }
      relayWasOnline = Boolean(this.clientBus?.isOnline());
    }

    // Step 2: Master is offline -> keep existing bus (or probe briefly) to wait for retained MQTT snapshot
    const activeBus =
      this.clientBus ??
      new MultiRelaySignalingBus(
        `${topicBase}/snap/#`,
        () => {},
        () => {},
        snapAssembler.handleTopicPayload
      );

    if (!snapshotReceivedFromNetwork) {
      const maxWaitMs = snapAssembler.hasMeta() ? 6500 : 4000;
      await new Promise<void>((resolve) => {
        let elapsed = 0;
        const timer = window.setInterval(() => {
          elapsed += 120;
          if (activeBus.isOnline()) relayWasOnline = true;
          if (snapshotReceivedFromNetwork || elapsed >= maxWaitMs) {
            window.clearInterval(timer);
            resolve();
          }
        }, 120);
      });
    }

    if (activeBus.isOnline()) relayWasOnline = true;
    if (activeBus !== this.clientBus) {
      activeBus.close();
    }

    if (!assembledSnapshot) {
      this.teardownP2P();
      this.p2pStatus = 'error';
      const errMsg = !relayWasOnline
        ? 'Не удалось подключиться к сети. Проверьте интернет-соединение.'
        : `Сервер «${cleanCode}» не найден. Проверьте код или попросите Мастера сначала открыть комнату.`;
      this.p2pError = errMsg;
      this.emitStatus();
      throw new Error(errMsg);
    }

    // Step 3: Boot local offline room engine using decrypted snapshot
    this.teardownP2P();
    const offlineEngine = createOfflineRoomEngine(cleanCode);
    this.applySnapshotToOfflineEngine(cleanCode, offlineEngine, assembledSnapshot);

    const loginRes = offlineEngine.handleRequest('POST', '/api/auth/login', {
      code: playerCode,
    });
    const loginData = loginRes.data as {
      token?: string;
      role?: 'master' | 'player';
      playerId?: string;
      error?: string;
    };

    if (loginRes.status !== 200 || !loginData?.token) {
      this.p2pStatus = 'offline';
      this.emitStatus();
      throw new Error(loginData?.error || 'Неверный код игрока');
    }

    const remaining = this.pruneConfirmedOutbox(
      cleanCode,
      assembledSnapshot.recentProcessedActionIds
    );
    if (remaining.length > 0 && loginData.playerId) {
      for (const action of remaining) {
        if (action.playerId === loginData.playerId) {
          offlineEngine.handleRequest(
            action.method,
            action.path,
            action.body,
            `Bearer ${loginData.token}`
          );
        }
      }
    }

    this.mode = 'p2p-offline';
    this.roomCode = cleanCode;
    this.offlineEngine = offlineEngine;
    this.offlinePlayerId = loginData.playerId ?? null;
    this.p2pStatus = 'online';
    this.p2pError = null;
    this.saveActiveTransportMeta({ mode: 'p2p-offline', roomCode: cleanCode });
    this.emitStatus();

    if (loginData.playerId) {
      this.startOfflineSyncBus(cleanCode, loginData.playerId, loginData.token);
    }

    return {
      token: loginData.token,
      role: loginData.role ?? 'player',
      playerId: loginData.playerId,
      offlineMode: true,
    };
  }

  public async apiFetch(urlPath: string, init?: RequestInit): Promise<Response> {
    if (this.mode === 'server') {
      return fetch(this.resolveServerUrl(urlPath), init);
    }

    const method = (init?.method || 'GET').toUpperCase();
    let parsedBody: unknown = undefined;
    if (typeof init?.body === 'string' && init.body.length > 0) {
      try {
        parsedBody = JSON.parse(init.body);
      } catch {
        parsedBody = init.body;
      }
    }
    const headersObj = (init?.headers ?? {}) as Record<string, string>;
    const authHeader = headersObj.Authorization || headersObj.authorization;

    if (this.mode === 'p2p-host') {
      const res = localHostEngine.handleRequest(method, urlPath, parsedBody, authHeader);
      return new Response(JSON.stringify(res.data), {
        status: res.status,
        headers: { 'Content-Type': 'application/json' },
      });
    }

    if (this.mode === 'p2p-offline' && this.offlineEngine) {
      const res = this.offlineEngine.handleRequest(method, urlPath, parsedBody, authHeader);
      if (
        res.status >= 200 &&
        res.status < 300 &&
        method !== 'GET' &&
        this.offlinePlayerId &&
        (urlPath === '/api/potions/brew' ||
          urlPath.startsWith('/api/potions/') ||
          urlPath.startsWith('/api/recipes'))
      ) {
        const action: OfflinePlayerAction = {
          actionId: `act_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`,
          playerId: this.offlinePlayerId,
          method,
          path: urlPath,
          body: parsedBody,
          createdAt: Date.now(),
        };
        const outbox = this.loadOutbox(this.roomCode);
        outbox.push(action);
        this.saveOutbox(this.roomCode, outbox);
        this.publishOutboxToRelay(this.offlineSyncBus, this.roomCode, this.offlinePlayerId);
      }
      return new Response(JSON.stringify(res.data), {
        status: res.status,
        headers: { 'Content-Type': 'application/json' },
      });
    }

    // p2p-client mode: prefer open WebRTC DataChannel, else Encrypted MQTT WSS Relay RPC
    let dc = this.clientDc;
    let useRelay = false;
    if (dc && dc.readyState === 'open') {
      useRelay = false;
    } else if (this.clientBus && this.clientBus.isOnline() && this.clientRelayReady) {
      useRelay = true;
    } else {
      const conn = await this.connectToLiveHost(this.roomCode);
      dc = conn.dc;
      useRelay = conn.mode === 'relay';
    }

    const sendRpcAttempt = (viaRelay: boolean, channel: RTCDataChannel | null) => {
      const reqId = `rpc_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`;
      const rpcPayload: RpcPacket = {
        type: 'api',
        reqId,
        method,
        path: urlPath,
        body: parsedBody,
        authHeader,
      };
      return new Promise<{ status: number; data: unknown }>((resolve, reject) => {
        const timeoutMs = viaRelay ? 12_000 : 6_000;
        const timer = window.setTimeout(() => {
          this.pendingRpcs.delete(reqId);
          reject(new Error('Таймаут ответа от сервера Мастера'));
        }, timeoutMs);
        this.pendingRpcs.set(reqId, { resolve, reject, timer });

        if (!viaRelay && channel && channel.readyState === 'open') {
          try {
            sendChunkedJson(channel, rpcPayload);
          } catch (err) {
            window.clearTimeout(timer);
            this.pendingRpcs.delete(reqId);
            reject(err instanceof Error ? err : new Error('Ошибка отправки запроса'));
          }
        } else if (this.clientBus && this.clientId) {
          const reqTopic = `${getRoomTopicBase(this.roomCode)}/rpc/req/${this.clientId}`;
          void this.publishEncryptedToHost(this.clientBus, this.roomCode, reqTopic, rpcPayload).catch(
            (err) => {
              window.clearTimeout(timer);
              this.pendingRpcs.delete(reqId);
              reject(err instanceof Error ? err : new Error('Ошибка отправки запроса'));
            }
          );
        } else {
          window.clearTimeout(timer);
          this.pendingRpcs.delete(reqId);
          reject(new Error('Нет активного канала связи с сервером'));
        }
      });
    };

    let rpcResult: { status: number; data: unknown };
    try {
      rpcResult = await sendRpcAttempt(useRelay, dc);
    } catch (err) {
      // If DataChannel stalled or blocked mid-session, fall back transparently to encrypted WSS relay
      if (!useRelay && this.clientBus && this.clientBus.isOnline() && this.clientId) {
        this.clientRelayReady = true;
        rpcResult = await sendRpcAttempt(true, null);
      } else {
        throw err;
      }
    }

    return new Response(JSON.stringify(rpcResult.data), {
      status: rpcResult.status,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  public subscribeGameState(
    auth: { token: string; role: 'master' | 'player'; playerId?: string },
    viewAsPlayerId: string | null,
    onState: (state: ClientGameState) => void,
    onUnauthorized: () => void
  ): () => void {
    let cancelled = false;

    if (this.mode === 'server') {
      const loadState = async () => {
        const qs =
          auth.role === 'master' && viewAsPlayerId
            ? `?viewAsPlayerId=${encodeURIComponent(viewAsPlayerId)}`
            : '';
        try {
          const res = await fetch(this.resolveServerUrl(`/api/state${qs}`), {
            headers: { Authorization: `Bearer ${auth.token}` },
          });
          if (res.status === 401) {
            if (!cancelled) onUnauthorized();
            return;
          }
          if (res.ok) {
            const data = (await res.json()) as ClientGameState;
            if (!cancelled) onState(data);
          }
        } catch {
          // ignore transient fetch errors
        }
      };

      void loadState();
      const customBase = this.getCustomServerUrl();
      const wsBase = customBase
        ? customBase.replace(/^http:/i, 'ws:').replace(/^https:/i, 'wss:')
        : `${window.location.protocol === 'https:' ? 'wss:' : 'ws:'}//${window.location.host}`;
      const ws = new WebSocket(`${wsBase}/ws`);
      ws.onopen = () => {
        ws.send(
          JSON.stringify({
            type: 'auth',
            token: auth.token,
            viewAsPlayerId: auth.role === 'master' ? viewAsPlayerId : null,
          })
        );
      };
      ws.onmessage = (evt) => {
        try {
          const msg = JSON.parse(String(evt.data)) as { type?: string; state?: ClientGameState };
          if (msg.type === 'state' && msg.state && !cancelled) {
            onState(msg.state);
          }
        } catch {
          // ignore
        }
      };
      return () => {
        cancelled = true;
        ws.close();
      };
    }

    if (this.mode === 'p2p-host') {
      this.startHostMode(this.getRoomCode());
      const pushLocalState = () => {
        if (cancelled) return;
        const targetId = auth.role === 'master' ? viewAsPlayerId : auth.playerId;
        onState(localHostEngine.buildStateForViewer(auth.role, targetId));
      };
      pushLocalState();
      const unsub = localHostEngine.subscribe(pushLocalState);
      return () => {
        cancelled = true;
        unsub();
      };
    }

    if (this.mode === 'p2p-offline' && this.offlineEngine) {
      const engine = this.offlineEngine;
      const pushOfflineState = () => {
        if (cancelled) return;
        onState(engine.buildStateForViewer('player', auth.playerId));
      };
      pushOfflineState();
      const unsub = engine.subscribe(pushOfflineState);
      return () => {
        cancelled = true;
        unsub();
      };
    }

    // p2p-client mode (WebRTC DataChannel + Encrypted MQTT WSS Relay fallback)
    let receivedState = false;
    const preloaded = this.preloadedStates.get(auth.token);
    if (preloaded) {
      this.preloadedStates.delete(auth.token);
      receivedState = true;
      onState(preloaded);
    } else if (this.roomCode) {
      // Immediately hydrate from cached room snapshot if available while live state arrives
      const cached = this.loadCachedSnapshot(this.roomCode);
      if (cached) {
        try {
          const tempEngine = createOfflineRoomEngine(this.roomCode);
          tempEngine.applyPublicRoomSnapshot(cached);
          const snapState = tempEngine.buildStateForViewer(
            auth.role,
            auth.role === 'master' ? viewAsPlayerId : auth.playerId
          );
          if (snapState.player || auth.role === 'master') {
            onState(snapState);
          }
        } catch {
          // ignore
        }
      }
    }

    const handleState = (state: ClientGameState) => {
      receivedState = true;
      if (!cancelled) onState(state);
    };
    const handleAuthErr = () => {
      if (!cancelled) onUnauthorized();
    };
    this.clientStateListeners.add(handleState);
    this.clientAuthErrorListeners.add(handleAuthErr);

    let retryTimer: number | null = null;
    const initClientStream = async () => {
      if (cancelled) return;
      try {
        const conn = await this.connectToLiveHost(this.roomCode);
        if (cancelled) return;
        const qs =
          auth.role === 'master' && viewAsPlayerId
            ? `?viewAsPlayerId=${encodeURIComponent(viewAsPlayerId)}`
            : '';
        if (conn.dc && conn.dc.readyState === 'open') {
          sendChunkedJson(conn.dc, {
            type: 'auth',
            token: auth.token,
            viewAsPlayerId: auth.role === 'master' ? viewAsPlayerId : null,
          });
        } else if (this.clientBus && this.clientId) {
          await this.publishEncryptedToHost(
            this.clientBus,
            this.roomCode,
            `${getRoomTopicBase(this.roomCode)}/rpc/req/${this.clientId}`,
            {
              type: 'auth',
              token: auth.token,
              viewAsPlayerId: auth.role === 'master' ? viewAsPlayerId : null,
            }
          );
        }
        const res = await this.apiFetch(`/api/state${qs}`, {
          headers: { Authorization: `Bearer ${auth.token}` },
        });
        if (res.status === 401) {
          if (!cancelled) onUnauthorized();
          return;
        }
        if (res.ok) {
          const data = (await res.json()) as ClientGameState;
          if (!cancelled) {
            receivedState = true;
            onState(data);
          }
          return;
        }
      } catch {
        // schedule retry below if state still not received
      }
      if (!cancelled && !receivedState) {
        retryTimer = window.setTimeout(() => {
          void initClientStream();
        }, 2500);
      }
    };
    void initClientStream();

    return () => {
      cancelled = true;
      if (retryTimer !== null) {
        window.clearTimeout(retryTimer);
      }
      this.clientStateListeners.delete(handleState);
      this.clientAuthErrorListeners.delete(handleAuthErr);
    };
  }
}

export const gameTransport = new GameTransportManager();
