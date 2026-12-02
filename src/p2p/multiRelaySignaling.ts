export interface SignalingEnvelope {
  id: string;
  kind: 'ping' | 'pong' | 'offer' | 'answer' | 'ice' | 'host_ack' | 'player_action';
  from: string;
  sdp?: RTCSessionDescriptionInit;
  candidate?: RTCIceCandidateInit;
  action?: unknown;
}

export type WebSocketFactory = (url: string, protocol: string) => WebSocket;

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();

function encodeUtf8(str: string): Uint8Array<ArrayBuffer> {
  const encoded = textEncoder.encode(str);
  const out = new Uint8Array(new ArrayBuffer(encoded.length));
  out.set(encoded);
  return out;
}

function encodeMqttString(str: string): Uint8Array<ArrayBuffer> {
  const bytes = encodeUtf8(str);
  const out = new Uint8Array(new ArrayBuffer(2 + bytes.length));
  out[0] = (bytes.length >> 8) & 0xff;
  out[1] = bytes.length & 0xff;
  out.set(bytes, 2);
  return out;
}

function encodeRemainingLength(len: number): number[] {
  const bytes: number[] = [];
  let x = len;
  do {
    let digit = x % 128;
    x = Math.floor(x / 128);
    if (x > 0) digit |= 128;
    bytes.push(digit);
  } while (x > 0);
  return bytes;
}

function buildMqttPacket(headerByte: number, payloadParts: Uint8Array[]): Uint8Array<ArrayBuffer> {
  let remLen = 0;
  for (const p of payloadParts) remLen += p.length;
  const remBytes = encodeRemainingLength(remLen);
  const out = new Uint8Array(new ArrayBuffer(1 + remBytes.length + remLen));
  out[0] = headerByte;
  out.set(remBytes, 1);
  let offset = 1 + remBytes.length;
  for (const p of payloadParts) {
    out.set(p, offset);
    offset += p.length;
  }
  return out;
}

function buildMqttConnect(clientId: string): Uint8Array<ArrayBuffer> {
  const varHeader = new Uint8Array([
    0x00, 0x04, 0x4d, 0x51, 0x54, 0x54, // "MQTT"
    0x04, // Protocol level 4 (3.1.1)
    0x02, // Clean session
    0x00, 0x28, // KeepAlive 40s
  ]);
  return buildMqttPacket(0x10, [varHeader, encodeMqttString(clientId)]);
}

function buildMqttSubscribeBatch(packetId: number, topics: string[]): Uint8Array<ArrayBuffer> {
  const parts: Uint8Array[] = [new Uint8Array([(packetId >> 8) & 0xff, packetId & 0xff])];
  for (const topic of topics) {
    if (!topic) continue;
    parts.push(encodeMqttString(topic));
    parts.push(new Uint8Array([0x00]));
  }
  return buildMqttPacket(0x82, parts);
}

function buildMqttPublish(
  topic: string,
  messageText: string,
  retain = false
): Uint8Array<ArrayBuffer> {
  return buildMqttPacket(retain ? 0x31 : 0x30, [encodeMqttString(topic), encodeUtf8(messageText)]);
}

function concatBytes(a: Uint8Array, b: Uint8Array): Uint8Array {
  if (a.length === 0) return b;
  const out = new Uint8Array(a.length + b.length);
  out.set(a, 0);
  out.set(b, a.length);
  return out;
}

function mqttTopicMatches(filter: string, topic: string): boolean {
  if (filter === topic) return true;
  const fParts = filter.split('/');
  const tParts = topic.split('/');
  for (let i = 0; i < fParts.length; i++) {
    const fp = fParts[i];
    if (fp === '#') return true;
    if (i >= tParts.length) return false;
    if (fp !== '+' && fp !== tParts[i]) return false;
  }
  return fParts.length === tParts.length;
}

interface RelayAdapter {
  readonly name: string;
  isReady(): boolean;
  send(targetChannel: string, rawJson: string, retain?: boolean): void;
  subscribe(topic: string): void;
  close(): void;
}

class MqttWsRelay implements RelayAdapter {
  public readonly name: string;
  private url: string;
  private subscribeTopics: string[];
  private wsFactory: WebSocketFactory;
  private onRawMessage: (rawJson: string, topic: string) => void;
  private onStateChange: () => void;
  private onReadyNotify: (relayName: string) => void;

  private ws: WebSocket | null = null;
  private ready = false;
  private subAckFallbackTimer: ReturnType<typeof setTimeout> | null = null;
  private initialSubPacketId: number | null = null;
  private destroyed = false;
  private rxBuffer: Uint8Array = new Uint8Array(0);
  private pingTimer: ReturnType<typeof setInterval> | null = null;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private attempt = 0;
  private packetIdSeq = 1;
  private lastRxAt = 0;
  private lastPingSentAt = 0;

  constructor(
    name: string,
    url: string,
    subscribeTopics: string[],
    wsFactory: WebSocketFactory,
    onRawMessage: (rawJson: string, topic: string) => void,
    onStateChange: () => void,
    onReadyNotify: (relayName: string) => void
  ) {
    this.name = name;
    this.url = url;
    this.subscribeTopics = subscribeTopics.filter(Boolean);
    this.wsFactory = wsFactory;
    this.onRawMessage = onRawMessage;
    this.onStateChange = onStateChange;
    this.onReadyNotify = onReadyNotify;
    this.connect();
  }

  public isReady(): boolean {
    return this.ready && Boolean(this.ws && this.ws.readyState === 1);
  }

  public subscribe(topic: string): void {
    if (!topic) return;
    if (!this.subscribeTopics.includes(topic)) {
      this.subscribeTopics.push(topic);
    }
    if (this.ws && this.ws.readyState === 1 && this.ready) {
      try {
        this.ws.send(buildMqttSubscribeBatch(this.packetIdSeq++, [topic]));
      } catch {
        // ignore
      }
    }
  }

  public send(targetChannel: string, rawJson: string, retain = false): void {
    if (!this.isReady() || !this.ws) return;
    try {
      this.ws.send(buildMqttPublish(targetChannel, rawJson, retain));
    } catch {
      // ignore transient send errors
    }
  }

  public close(): void {
    this.destroyed = true;
    this.ready = false;
    if (this.subAckFallbackTimer !== null) {
      globalThis.clearTimeout(this.subAckFallbackTimer);
      this.subAckFallbackTimer = null;
    }
    if (this.pingTimer !== null) {
      globalThis.clearInterval(this.pingTimer);
      this.pingTimer = null;
    }
    if (this.reconnectTimer !== null) {
      globalThis.clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.ws) {
      try {
        this.ws.close();
      } catch {
        // ignore
      }
      this.ws = null;
    }
  }

  private markReady(): void {
    if (this.destroyed || this.ready) return;
    if (this.subAckFallbackTimer !== null) {
      globalThis.clearTimeout(this.subAckFallbackTimer);
      this.subAckFallbackTimer = null;
    }
    this.ready = true;
    this.onStateChange();
    this.onReadyNotify(this.name);
  }

  private connect(): void {
    if (this.destroyed) return;
    this.ready = false;
    this.initialSubPacketId = null;
    this.rxBuffer = new Uint8Array(0);
    this.lastRxAt = Date.now();
    this.lastPingSentAt = 0;

    let ws: WebSocket;
    try {
      ws = this.wsFactory(this.url, 'mqtt');
      ws.binaryType = 'arraybuffer';
    } catch {
      this.scheduleReconnect();
      return;
    }
    this.ws = ws;

    const connectGuard = globalThis.setTimeout(() => {
      if (this.ws === ws && !this.ready) {
        try {
          ws.close();
        } catch {
          // ignore
        }
      }
    }, 11_000);

    ws.onopen = () => {
      if (this.ws !== ws || this.destroyed) return;
      const clientId = `alc_${Math.random().toString(36).slice(2, 12)}`;
      try {
        ws.send(buildMqttConnect(clientId));
      } catch {
        // ignore
      }
    };

    ws.onmessage = (evt) => {
      if (this.ws !== ws || this.destroyed) return;
      let chunk: Uint8Array;
      if (evt.data instanceof ArrayBuffer) {
        chunk = new Uint8Array(evt.data);
      } else if (ArrayBuffer.isView(evt.data)) {
        chunk = new Uint8Array(evt.data.buffer, evt.data.byteOffset, evt.data.byteLength);
      } else {
        return;
      }
      this.rxBuffer = concatBytes(this.rxBuffer, chunk);
      this.drainPackets(ws, connectGuard);
    };

    ws.onerror = () => {
      // onclose handles cleanup/reconnect
    };

    ws.onclose = () => {
      globalThis.clearTimeout(connectGuard);
      if (this.subAckFallbackTimer !== null) {
        globalThis.clearTimeout(this.subAckFallbackTimer);
        this.subAckFallbackTimer = null;
      }
      if (this.pingTimer !== null) {
        globalThis.clearInterval(this.pingTimer);
        this.pingTimer = null;
      }
      const wasReady = this.ready;
      this.ready = false;
      if (this.ws === ws) this.ws = null;
      if (wasReady) this.onStateChange();
      this.scheduleReconnect();
    };
  }

  private drainPackets(ws: WebSocket, connectGuard: ReturnType<typeof setTimeout>): void {
    while (this.rxBuffer.length >= 2) {
      let multiplier = 1;
      let remLen = 0;
      let idx = 1;
      let completeHeader = false;
      while (idx < this.rxBuffer.length && idx <= 4) {
        const encoded = this.rxBuffer[idx];
        remLen += (encoded & 0x7f) * multiplier;
        multiplier *= 128;
        idx += 1;
        if ((encoded & 0x80) === 0) {
          completeHeader = true;
          break;
        }
      }
      if (!completeHeader) return;
      const packetLen = idx + remLen;
      if (this.rxBuffer.length < packetLen) return;

      const headerByte = this.rxBuffer[0];
      const packetType = headerByte >> 4;
      const flags = headerByte & 0x0f;
      const body = this.rxBuffer.subarray(idx, packetLen);
      this.rxBuffer = this.rxBuffer.subarray(packetLen);
      this.lastRxAt = Date.now();

      if (packetType === 2 && body.length >= 2) {
        // CONNACK
        globalThis.clearTimeout(connectGuard);
        if (body[1] === 0) {
          this.attempt = 0;
          this.lastPingSentAt = 0;
          if (this.pingTimer !== null) globalThis.clearInterval(this.pingTimer);
          this.pingTimer = globalThis.setInterval(() => {
            if (!this.isReady() || !this.ws) return;
            const now = Date.now();
            if (
              now - this.lastRxAt > 45_000 ||
              (this.lastPingSentAt > this.lastRxAt && now - this.lastPingSentAt > 15_000)
            ) {
              try {
                this.ws.close();
              } catch {
                // ignore
              }
              return;
            }
            try {
              this.lastPingSentAt = now;
              this.ws.send(new Uint8Array([0xc0, 0x00]));
            } catch {
              try {
                this.ws.close();
              } catch {
                // ignore
              }
            }
          }, 18_000);

          if (this.subscribeTopics.length > 0) {
            const subId = this.packetIdSeq++;
            this.initialSubPacketId = subId;
            try {
              ws.send(buildMqttSubscribeBatch(subId, this.subscribeTopics));
            } catch {
              // ignore
            }
            if (this.subAckFallbackTimer !== null) {
              globalThis.clearTimeout(this.subAckFallbackTimer);
            }
            this.subAckFallbackTimer = globalThis.setTimeout(() => {
              this.subAckFallbackTimer = null;
              if (this.ws === ws) this.markReady();
            }, 350);
          } else {
            this.markReady();
          }
        } else {
          try {
            ws.close();
          } catch {
            // ignore
          }
        }
      } else if (packetType === 13) {
        // PINGRESP - lastRxAt already updated above
      } else if (packetType === 9 && body.length >= 2) {
        // SUBACK
        const ackPid = (body[0] << 8) | body[1];
        if (!this.ready && (this.initialSubPacketId === null || ackPid === this.initialSubPacketId)) {
          this.markReady();
        }
      } else if (packetType === 3 && body.length >= 2) {
        // PUBLISH
        const topicLen = (body[0] << 8) | body[1];
        const topic = textDecoder.decode(body.subarray(2, 2 + topicLen));
        let pos = 2 + topicLen;
        const qos = (flags >> 1) & 0x03;
        if (qos > 0) pos += 2;
        if (pos <= body.length) {
          const payload = textDecoder.decode(body.subarray(pos));
          this.onRawMessage(payload, topic);
        }
      }
    }
  }

  private scheduleReconnect(): void {
    if (this.destroyed || this.reconnectTimer !== null) return;
    const delay = Math.min(10_000, 1200 * Math.pow(1.5, this.attempt));
    this.attempt += 1;
    this.reconnectTimer = globalThis.setTimeout(() => {
      this.reconnectTimer = null;
      this.connect();
    }, delay);
  }
}

class BroadcastChannelRelay implements RelayAdapter {
  public readonly name = 'broadcast';
  private topics: string[];
  private bc: BroadcastChannel | null = null;
  private onRawMessage: (rawJson: string, topic: string) => void;

  constructor(
    topics: string[],
    onRawMessage: (rawJson: string, topic: string) => void
  ) {
    this.topics = [...topics];
    this.onRawMessage = onRawMessage;
    if (typeof BroadcastChannel !== 'undefined') {
      try {
        this.bc = new BroadcastChannel('alchemy_crucible_bus_v2');
        this.bc.onmessage = (evt) => {
          const data = evt.data as { topic?: string; payload?: string } | undefined;
          if (!data || typeof data.topic !== 'string' || typeof data.payload !== 'string') return;
          if (this.topics.some((flt) => mqttTopicMatches(flt, data.topic!))) {
            this.onRawMessage(data.payload, data.topic);
          }
        };
      } catch {
        this.bc = null;
      }
    }
  }

  public isReady(): boolean {
    return false; // never counts alone as internet-online
  }

  public subscribe(topic: string): void {
    if (!this.topics.includes(topic)) this.topics.push(topic);
  }

  public send(targetChannel: string, rawJson: string): void {
    if (!this.bc) return;
    try {
      this.bc.postMessage({ topic: targetChannel, payload: rawJson });
    } catch {
      // ignore
    }
  }

  public close(): void {
    if (this.bc) {
      try {
        this.bc.close();
      } catch {
        // ignore
      }
      this.bc = null;
    }
  }
}

const DEFAULT_WS_FACTORY: WebSocketFactory = (url, protocol) => new WebSocket(url, protocol);

export interface MultiRelayOptions {
  wsFactory?: WebSocketFactory;
  onRelayReady?: (relayName: string) => void;
}

export class MultiRelaySignalingBus {
  private relays: RelayAdapter[] = [];
  private seenIds = new Set<string>();
  private seenQueue: string[] = [];
  private online = false;
  private closed = false;
  private onMessage: (msg: SignalingEnvelope) => void;
  private onOnlineChange: (online: boolean) => void;
  private onTopicPayload?: (topic: string, payload: string) => void;
  private onRelayReady?: (relayName: string) => void;

  constructor(
    subscribeTopics: string | string[],
    onMessage: (msg: SignalingEnvelope) => void,
    onOnlineChange: (online: boolean) => void,
    onTopicPayload?: (topic: string, payload: string) => void,
    opts?: MultiRelayOptions
  ) {
    this.onMessage = onMessage;
    this.onOnlineChange = onOnlineChange;
    this.onTopicPayload = onTopicPayload;
    this.onRelayReady = opts?.onRelayReady;

    const wsFactory = opts?.wsFactory ?? DEFAULT_WS_FACTORY;
    const topicList = Array.isArray(subscribeTopics) ? subscribeTopics : [subscribeTopics];

    const handleRaw = (rawPayload: string, topic: string) => {
      if (this.closed) return;
      if (this.onTopicPayload) {
        this.onTopicPayload(topic, rawPayload);
      }
      try {
        const parsed = JSON.parse(rawPayload) as SignalingEnvelope;
        if (!parsed || typeof parsed.id !== 'string' || typeof parsed.kind !== 'string') return;
        if (this.seenIds.has(parsed.id)) return;
        this.seenIds.add(parsed.id);
        this.seenQueue.push(parsed.id);
        if (this.seenQueue.length > 500) {
          const oldest = this.seenQueue.shift();
          if (oldest) this.seenIds.delete(oldest);
        }
        this.onMessage(parsed);
      } catch {
        // ignore non-envelope payloads handled via onTopicPayload
      }
    };

    const evaluateState = () => {
      if (this.closed) return;
      const nowOnline = this.relays.some((r) => r.isReady());
      if (nowOnline !== this.online) {
        this.online = nowOnline;
        this.onOnlineChange(nowOnline);
      }
    };

    const handleRelayReady = (relayName: string) => {
      if (this.closed) return;
      this.onRelayReady?.(relayName);
    };

    this.relays = [
      new MqttWsRelay(
        'hivemq',
        'wss://broker.hivemq.com:8884/mqtt',
        topicList,
        wsFactory,
        handleRaw,
        evaluateState,
        handleRelayReady
      ),
      new MqttWsRelay(
        'mosquitto',
        'wss://test.mosquitto.org:8081/mqtt',
        topicList,
        wsFactory,
        handleRaw,
        evaluateState,
        handleRelayReady
      ),
      new MqttWsRelay(
        'emqx',
        'wss://broker.emqx.io:8084/mqtt',
        topicList,
        wsFactory,
        handleRaw,
        evaluateState,
        handleRelayReady
      ),
      new BroadcastChannelRelay(topicList, handleRaw),
    ];
  }

  public isOnline(): boolean {
    return this.online;
  }

  public getReadyRelayNames(): string[] {
    return this.relays.filter((r) => r.isReady()).map((r) => r.name);
  }

  public subscribe(topic: string): void {
    if (this.closed) return;
    for (const r of this.relays) r.subscribe(topic);
  }

  public publish(targetTopic: string, msg: Omit<SignalingEnvelope, 'id'>, retain = false): void {
    if (this.closed) return;
    const envelope: SignalingEnvelope = {
      ...msg,
      id: `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 9)}`,
    };
    const raw = JSON.stringify(envelope);
    for (const relay of this.relays) {
      relay.send(targetTopic, raw, retain);
    }
  }

  public publishRaw(targetTopic: string, rawPayload: string, retain = false): void {
    if (this.closed) return;
    for (const relay of this.relays) {
      relay.send(targetTopic, rawPayload, retain);
    }
  }

  public publishRawToRelay(
    relayName: string,
    targetTopic: string,
    rawPayload: string,
    retain = false
  ): void {
    if (this.closed) return;
    const relay = this.relays.find((r) => r.name === relayName);
    relay?.send(targetTopic, rawPayload, retain);
  }

  public close(): void {
    this.closed = true;
    this.online = false;
    for (const relay of this.relays) {
      relay.close();
    }
    this.relays = [];
  }
}
