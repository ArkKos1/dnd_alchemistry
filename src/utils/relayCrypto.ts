export interface EncryptedRelayEnvelope {
  v: 2;
  enc: 'aes' | 'plain';
  payload: string;
}

export interface MqttChunkFrame {
  __alcMqttChunkId: string;
  idx: number;
  total: number;
  part: string;
}

export function normalizeRoomCode(raw: string): string {
  return raw.trim().toUpperCase().replace(/[^A-Z0-9-]/g, '');
}

// Pure-JS SHA-256 so hashing works identically in Browser (including file://) and Node.js
export function sha256Hex(message: string): string {
  const bytes = new TextEncoder().encode(message);
  const K = [
    0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
    0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
    0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
    0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
    0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
    0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
    0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
    0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
  ];
  const H = [
    0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a,
    0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19,
  ];
  const bitLen = bytes.length * 8;
  const totalLen = Math.ceil((bytes.length + 9) / 64) * 64;
  const padded = new Uint8Array(totalLen);
  padded.set(bytes);
  padded[bytes.length] = 0x80;
  const view = new DataView(padded.buffer);
  view.setUint32(totalLen - 8, Math.floor(bitLen / 0x100000000), false);
  view.setUint32(totalLen - 4, bitLen >>> 0, false);

  const w = new Uint32Array(64);
  const rotr = (x: number, n: number) => (x >>> n) | (x << (32 - n));

  for (let offset = 0; offset < totalLen; offset += 64) {
    for (let i = 0; i < 16; i++) {
      w[i] = view.getUint32(offset + i * 4, false);
    }
    for (let i = 16; i < 64; i++) {
      const s0 = rotr(w[i - 15], 7) ^ rotr(w[i - 15], 18) ^ (w[i - 15] >>> 3);
      const s1 = rotr(w[i - 2], 17) ^ rotr(w[i - 2], 19) ^ (w[i - 2] >>> 10);
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
    }
    let [a, b, c, d, e, f, g, h] = H;
    for (let i = 0; i < 64; i++) {
      const S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
      const ch = (e & f) ^ (~e & g);
      const temp1 = (h + S1 + ch + K[i] + w[i]) >>> 0;
      const S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const temp2 = (S0 + maj) >>> 0;
      h = g;
      g = f;
      f = e;
      e = (d + temp1) >>> 0;
      d = c;
      c = b;
      b = a;
      a = (temp1 + temp2) >>> 0;
    }
    H[0] = (H[0] + a) >>> 0;
    H[1] = (H[1] + b) >>> 0;
    H[2] = (H[2] + c) >>> 0;
    H[3] = (H[3] + d) >>> 0;
    H[4] = (H[4] + e) >>> 0;
    H[5] = (H[5] + f) >>> 0;
    H[6] = (H[6] + g) >>> 0;
    H[7] = (H[7] + h) >>> 0;
  }
  return H.map((x) => x.toString(16).padStart(8, '0')).join('');
}

export function getRoomTopicBase(roomCode: string): string {
  const hash = sha256Hex(`alc-room-v2:${normalizeRoomCode(roomCode)}`).slice(0, 18);
  return `alc/v2/${hash}`;
}

export function generateRelayRoomCode(): string {
  const consonants = 'BCDFGHJKLMNPQRSTVWXZ';
  const digits = '23456789';
  const arr = new Uint8Array(6);
  if (typeof globalThis.crypto !== 'undefined' && globalThis.crypto.getRandomValues) {
    globalThis.crypto.getRandomValues(arr);
  } else {
    for (let i = 0; i < 6; i++) arr[i] = Math.floor(Math.random() * 256);
  }
  return `${consonants[arr[0] % consonants.length]}${digits[arr[1] % digits.length]}${consonants[arr[2] % consonants.length]}-${digits[arr[3] % digits.length]}${consonants[arr[4] % consonants.length]}${digits[arr[5] % digits.length]}`;
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  const step = 0x4000;
  for (let i = 0; i < bytes.length; i += step) {
    const slice = bytes.subarray(i, Math.min(i + step, bytes.length));
    binary += String.fromCharCode(...slice);
  }
  return btoa(binary);
}

function base64ToBytes(b64: string): Uint8Array {
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function hexToBytes(hex: string): Uint8Array<ArrayBuffer> {
  const buf = new ArrayBuffer(hex.length / 2);
  const out = new Uint8Array(buf);
  for (let i = 0; i < out.length; i++) {
    out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

async function compressString(str: string): Promise<{ prefix: 'gz:' | 'raw:'; bytes: Uint8Array }> {
  const rawBytes = new TextEncoder().encode(str);
  if (rawBytes.length >= 256 && typeof CompressionStream === 'function') {
    try {
      const cs = new CompressionStream('gzip');
      const writer = cs.writable.getWriter();
      const writeBuf = new Uint8Array(rawBytes.length);
      writeBuf.set(rawBytes);
      await writer.write(writeBuf);
      await writer.close();
      const compressedBuf = await new Response(cs.readable).arrayBuffer();
      return { prefix: 'gz:', bytes: new Uint8Array(compressedBuf) };
    } catch {
      // fallback to raw
    }
  }
  return { prefix: 'raw:', bytes: rawBytes };
}

async function decompressBytes(prefix: 'gz:' | 'raw:', bytes: Uint8Array): Promise<string> {
  if (prefix === 'gz:' && typeof DecompressionStream === 'function') {
    const ds = new DecompressionStream('gzip');
    const writer = ds.writable.getWriter();
    const buf = new Uint8Array(bytes.length);
    buf.set(bytes);
    await writer.write(buf);
    await writer.close();
    const outBuf = await new Response(ds.readable).arrayBuffer();
    return new TextDecoder().decode(outBuf);
  }
  return new TextDecoder().decode(bytes);
}

async function deriveRoomAesKey(roomCode: string): Promise<CryptoKey | null> {
  if (typeof globalThis.crypto === 'undefined' || !globalThis.crypto.subtle) {
    return null;
  }
  try {
    const keyHex = sha256Hex(`alc-aes-key-v2:${normalizeRoomCode(roomCode)}`);
    const keyBytes = hexToBytes(keyHex);
    return await globalThis.crypto.subtle.importKey(
      'raw',
      keyBytes,
      { name: 'AES-GCM' },
      false,
      ['encrypt', 'decrypt']
    );
  } catch {
    return null;
  }
}

export async function encodePayloadForRelay(
  roomCode: string,
  value: unknown
): Promise<EncryptedRelayEnvelope> {
  const json = JSON.stringify(value);
  const { prefix, bytes } = await compressString(json);
  const packed = new Uint8Array(prefix.length + bytes.length);
  for (let i = 0; i < prefix.length; i++) packed[i] = prefix.charCodeAt(i);
  packed.set(bytes, prefix.length);

  const aesKey = await deriveRoomAesKey(roomCode);
  if (aesKey && typeof globalThis.crypto !== 'undefined' && globalThis.crypto.getRandomValues) {
    try {
      const iv = new Uint8Array(new ArrayBuffer(12));
      globalThis.crypto.getRandomValues(iv);
      const plainBuf = new Uint8Array(new ArrayBuffer(packed.length));
      plainBuf.set(packed);
      const cipherBuf = await globalThis.crypto.subtle.encrypt(
        { name: 'AES-GCM', iv },
        aesKey,
        plainBuf
      );
      const cipherBytes = new Uint8Array(cipherBuf);
      const combined = new Uint8Array(iv.length + cipherBytes.length);
      combined.set(iv, 0);
      combined.set(cipherBytes, iv.length);
      return { v: 2, enc: 'aes', payload: bytesToBase64(combined) };
    } catch {
      // fallback to plain
    }
  }

  return { v: 2, enc: 'plain', payload: bytesToBase64(packed) };
}

export async function decodePayloadFromRelay<T = unknown>(
  roomCode: string,
  enc: 'aes' | 'plain',
  payload: string
): Promise<T | null> {
  try {
    let packed: Uint8Array;
    if (enc === 'aes') {
      const aesKey = await deriveRoomAesKey(roomCode);
      if (!aesKey) return null;
      const combined = base64ToBytes(payload);
      if (combined.length < 13) return null;
      const iv = new Uint8Array(new ArrayBuffer(12));
      iv.set(combined.subarray(0, 12));
      const cipher = new Uint8Array(new ArrayBuffer(combined.length - 12));
      cipher.set(combined.subarray(12));
      const decryptedBuf = await globalThis.crypto.subtle.decrypt(
        { name: 'AES-GCM', iv },
        aesKey,
        cipher
      );
      packed = new Uint8Array(decryptedBuf);
    } else {
      packed = base64ToBytes(payload);
    }

    if (packed.length < 4) return null;
    const head3 = String.fromCharCode(packed[0], packed[1], packed[2]);
    let prefix: 'gz:' | 'raw:' = 'raw:';
    let bodyOffset = 4;
    if (head3 === 'gz:') {
      prefix = 'gz:';
      bodyOffset = 3;
    } else if (head3 === 'raw' && String.fromCharCode(packed[3]) === ':') {
      prefix = 'raw:';
      bodyOffset = 4;
    } else {
      return null;
    }
    const json = await decompressBytes(prefix, packed.subarray(bodyOffset));
    return JSON.parse(json) as T;
  } catch {
    return null;
  }
}

export async function encodeEncryptedEnvelopeString(roomCode: string, value: unknown): Promise<string> {
  const env = await encodePayloadForRelay(roomCode, value);
  return JSON.stringify(env);
}

export async function decodeEncryptedEnvelopeString<T = unknown>(
  roomCode: string,
  rawJson: string
): Promise<T | null> {
  try {
    const parsed = JSON.parse(rawJson) as Partial<EncryptedRelayEnvelope>;
    if (
      !parsed ||
      parsed.v !== 2 ||
      (parsed.enc !== 'aes' && parsed.enc !== 'plain') ||
      typeof parsed.payload !== 'string'
    ) {
      return null;
    }
    return await decodePayloadFromRelay<T>(roomCode, parsed.enc, parsed.payload);
  } catch {
    return null;
  }
}

const MQTT_FRAME_CHAR_LIMIT = 18_000;

export function splitMqttLargeText(text: string): string[] {
  if (text.length <= MQTT_FRAME_CHAR_LIMIT) {
    return [text];
  }
  const chunkId = `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
  const total = Math.ceil(text.length / MQTT_FRAME_CHAR_LIMIT);
  const frames: string[] = [];
  for (let idx = 0; idx < total; idx++) {
    const part = text.slice(idx * MQTT_FRAME_CHAR_LIMIT, (idx + 1) * MQTT_FRAME_CHAR_LIMIT);
    const frame: MqttChunkFrame = { __alcMqttChunkId: chunkId, idx, total, part };
    frames.push(JSON.stringify(frame));
  }
  return frames;
}

export function createMqttTextAssembler(
  onComplete: (topic: string, fullText: string) => void
): (topic: string, rawText: string) => void {
  const buffers = new Map<
    string,
    { total: number; parts: Array<string | undefined>; createdAt: number }
  >();

  return (topic: string, rawText: string) => {
    try {
      const parsed = JSON.parse(rawText) as Partial<MqttChunkFrame>;
      if (
        parsed &&
        typeof parsed.__alcMqttChunkId === 'string' &&
        typeof parsed.idx === 'number' &&
        typeof parsed.total === 'number' &&
        typeof parsed.part === 'string'
      ) {
        const key = `${topic}::${parsed.__alcMqttChunkId}`;
        let entry = buffers.get(key);
        if (!entry) {
          entry = {
            total: parsed.total,
            parts: new Array(parsed.total),
            createdAt: Date.now(),
          };
          buffers.set(key, entry);
        }
        entry.parts[parsed.idx] = parsed.part;
        if (entry.parts.every((p) => typeof p === 'string')) {
          buffers.delete(key);
          onComplete(topic, entry.parts.join(''));
        }
        if (buffers.size > 32) {
          const cutoff = Date.now() - 30_000;
          for (const [k, v] of buffers.entries()) {
            if (v.createdAt < cutoff) buffers.delete(k);
          }
        }
        return;
      }
    } catch {
      // treat as direct text
    }
    onComplete(topic, rawText);
  };
}
