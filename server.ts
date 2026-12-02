import { spawn, type ChildProcess } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import dotenv from 'dotenv';
import express from 'express';
import { WebSocketServer, WebSocket } from 'ws';
import {
  DEFAULT_CATEGORIES,
  EFFECT_COLORS,
  EFFECT_SYMBOLS,
  getCategoryStyle,
  INITIAL_BOARD_HEXES,
} from './src/constants/alchemyDefaults.ts';
import type {
  BagItem,
  BoardHexEntry,
  BrewedPotion,
  ClientGameState,
  CustomCategoryDefinition,
  CustomEffectDefinition,
  Direction,
  EffectSymbolId,
  IngredientDefinition,
  IngredientPattern,
  PatternBenzeneRing,
  PatternSegment,
  PlacedIngredient,
  PlayerSummary,
  PotionEffectResult,
  PotionSolventResult,
  PrepState,
  PrepType,
  PublicBrewedPotion,
  RecipeFolder,
  RecipePresetStep,
  SavedRecipePreset,
} from './src/types/alchemy.ts';
import {
  buildHexCell,
  computeChainState,
  directionBetweenVertices,
  evaluateActiveHexes,
  makeVertex,
  patternFromDirs,
  validatePatternPlacement,
} from './src/utils/hexGrid.ts';
import { formatEffectText } from './src/utils/effectFormat.ts';
import {
  buildPotionOutcomeSignature,
  buildRecipeSignature,
  evaluateRecipeOutcome,
  findDuplicateRecipe,
  isRecipeRevealed,
  resolveKnownPotionTitle,
  sanitizePotionForViewer,
  sanitizeRecipeForViewer as sanitizeRecipeViewerShared,
} from './src/utils/recipeEval.ts';
import { MultiRelaySignalingBus, type SignalingEnvelope } from './src/p2p/multiRelaySignaling.ts';
import type { OfflinePlayerAction, PublicRoomSnapshot } from './src/p2p/localHostEngine.ts';
import {
  createMqttTextAssembler,
  decodeEncryptedEnvelopeString,
  encodeEncryptedEnvelopeString,
  encodePayloadForRelay,
  generateRelayRoomCode,
  getRoomTopicBase,
  normalizeRoomCode,
  sha256Hex,
  splitMqttLargeText,
} from './src/utils/relayCrypto.ts';

dotenv.config();

interface StoredPlayer extends PlayerSummary {
  codeHash: string;
  codeLookup: string;
  encryptedCode: string;
}

interface AlchemyDatabase {
  masterCodeHash: string | null;
  roomCode?: string;
  lookupSalt: string;
  vaultKeyHex: string;
  sessionSecret?: string;
  categories: CustomCategoryDefinition[];
  effectsCatalog: Record<string, CustomEffectDefinition>;
  boardHexes: Record<string, BoardHexEntry>;
  discoveredHexKeys: string[]; // legacy global fallback
  discoveredHexKeysByPlayer: Record<string, string[]>;
  ingredients: IngredientDefinition[];
  players: StoredPlayer[];
  masterRecipeBook: SavedRecipePreset[];
  masterRecipeFolders: RecipeFolder[];
  potions: BrewedPotion[];
  processedActionIds?: string[];
}

interface SessionPayload {
  role: 'master' | 'player';
  playerId?: string;
  exp: number;
}

interface AuthedSocket {
  ws: WebSocket;
  role: 'master' | 'player';
  playerId?: string;
  viewAsPlayerId?: string | null;
}

const PORT = Number(process.env.PORT) || 3000;
const RESOLVED_DATA_DIR =
  process.env.DATA_DIR || process.env.RAILWAY_VOLUME_MOUNT_PATH || '';
const DATA_DIR = RESOLVED_DATA_DIR
  ? path.resolve(RESOLVED_DATA_DIR)
  : path.resolve(process.cwd(), 'data');
const DB_PATH = path.resolve(DATA_DIR, 'alchemy-db.json');

function isValidImageDataUrl(val: unknown): val is string {
  if (typeof val !== 'string') return false;
  if (val.length === 0 || val.length > 350_000) return false;
  return /^data:image\/(png|jpeg|webp|gif);base64,[A-Za-z0-9+/=]+$/.test(val);
}

function ensureDb(): AlchemyDatabase {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
  if (fs.existsSync(DB_PATH)) {
    try {
      const raw = fs.readFileSync(DB_PATH, 'utf8');
      const parsed = JSON.parse(raw) as Partial<AlchemyDatabase>;
      if (parsed && parsed.boardHexes && parsed.ingredients && parsed.players) {
        const players = (parsed.players ?? []).map((p) => ({
          ...p,
          bagItems: Array.isArray(p.bagItems) ? p.bagItems : [],
          recipeFolders: Array.isArray(p.recipeFolders) ? p.recipeFolders : [],
          recipeBook: Array.isArray(p.recipeBook) ? p.recipeBook : [],
          inventory: p.inventory ?? {},
        }));
        const byPlayer: Record<string, string[]> = parsed.discoveredHexKeysByPlayer ?? {};
        // Migrate legacy global discoveredHexKeys into existing players if map was empty
        if (
          Object.keys(byPlayer).length === 0 &&
          Array.isArray(parsed.discoveredHexKeys) &&
          parsed.discoveredHexKeys.length > 0
        ) {
          for (const pl of players) {
            byPlayer[pl.id] = [...parsed.discoveredHexKeys];
          }
        }
        return {
          masterCodeHash: parsed.masterCodeHash ?? null,
          roomCode:
            typeof parsed.roomCode === 'string' && /^[A-Z0-9-]{4,16}$/.test(parsed.roomCode)
              ? parsed.roomCode
              : generateRelayRoomCode(),
          lookupSalt: parsed.lookupSalt || crypto.randomBytes(16).toString('hex'),
          vaultKeyHex: parsed.vaultKeyHex || crypto.randomBytes(32).toString('hex'),
          sessionSecret: parsed.sessionSecret || crypto.randomBytes(32).toString('hex'),
          categories:
            Array.isArray(parsed.categories) && parsed.categories.length > 0
              ? parsed.categories
              : structuredClone(DEFAULT_CATEGORIES),
          effectsCatalog: parsed.effectsCatalog ?? {},
          boardHexes: parsed.boardHexes,
          discoveredHexKeys: parsed.discoveredHexKeys ?? [],
          discoveredHexKeysByPlayer: byPlayer,
          ingredients: parsed.ingredients.map((ing) => ({
            ...ing,
            pattern: ing.pattern ?? patternFromDirs(ing.dirs ?? [0, 1]),
          })),
          players,
          masterRecipeBook: parsed.masterRecipeBook ?? [],
          masterRecipeFolders: parsed.masterRecipeFolders ?? [],
          potions: parsed.potions ?? [],
          processedActionIds: Array.isArray(parsed.processedActionIds)
            ? parsed.processedActionIds.slice(-400)
            : [],
        };
      }
    } catch {
      // Fallback to clean DB
    }
  }

  const fresh: AlchemyDatabase = {
    masterCodeHash: null,
    roomCode: generateRelayRoomCode(),
    lookupSalt: crypto.randomBytes(16).toString('hex'),
    vaultKeyHex: crypto.randomBytes(32).toString('hex'),
    sessionSecret: crypto.randomBytes(32).toString('hex'),
    categories: structuredClone(DEFAULT_CATEGORIES),
    effectsCatalog: {},
    boardHexes: structuredClone(INITIAL_BOARD_HEXES),
    discoveredHexKeys: [],
    discoveredHexKeysByPlayer: {},
    ingredients: [],
    players: [],
    masterRecipeBook: [],
    masterRecipeFolders: [],
    potions: [],
    processedActionIds: [],
  };
  writeDbSync(fresh);
  return fresh;
}

function writeDbSync(data: AlchemyDatabase): void {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
  const tmpPath = `${DB_PATH}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(data, null, 2), 'utf8');
  fs.renameSync(tmpPath, DB_PATH);
}

let saveTimer: ReturnType<typeof setTimeout> | null = null;
function saveDb(data: AlchemyDatabase): void {
  if (saveTimer) clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    saveTimer = null;
    try {
      writeDbSync(data);
    } catch (err) {
      console.error('Failed to save DB:', err);
    }
  }, 80);
}

const db: AlchemyDatabase = ensureDb();
if (!db.roomCode || !/^[A-Z0-9-]{4,16}$/.test(db.roomCode)) {
  db.roomCode = generateRelayRoomCode();
  writeDbSync(db);
}
const SESSION_SECRET = process.env.SESSION_SECRET || db.sessionSecret || crypto.randomBytes(32).toString('hex');
if (!db.sessionSecret) {
  db.sessionSecret = SESSION_SECRET;
  writeDbSync(db);
}

function encryptAccessCode(plain: string): string {
  const key = Buffer.from(db.vaultKeyHex, 'hex');
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const enc = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${iv.toString('hex')}:${tag.toString('hex')}:${enc.toString('hex')}`;
}

function decryptAccessCode(payload: string | undefined): string {
  if (!payload) return '';
  const parts = payload.split(':');
  if (parts.length !== 3) return '';
  try {
    const key = Buffer.from(db.vaultKeyHex, 'hex');
    const iv = Buffer.from(parts[0], 'hex');
    const tag = Buffer.from(parts[1], 'hex');
    const enc = Buffer.from(parts[2], 'hex');
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(enc), decipher.final()]).toString('utf8');
  } catch {
    return '';
  }
}

function normalizeCode(raw: string): string {
  return raw.trim();
}

function hashSecret(secret: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(secret, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

function verifySecret(secret: string, storedHash: string): boolean {
  const parts = storedHash.split(':');
  if (parts.length !== 2) return false;
  const [salt, hex] = parts;
  const expected = Buffer.from(hex, 'hex');
  const actual = crypto.scryptSync(secret, salt, 64);
  if (expected.length !== actual.length) return false;
  return crypto.timingSafeEqual(expected, actual);
}

function computeLookup(code: string): string {
  return crypto.createHmac('sha256', db.lookupSalt).update(code).digest('hex');
}

function verifyEnvMasterCode(candidate: string): boolean {
  const envCode = (process.env.MASTER_CODE || '').trim();
  if (!envCode) return false;
  const a = crypto.createHash('sha256').update(candidate).digest();
  const b = crypto.createHash('sha256').update(envCode).digest();
  return crypto.timingSafeEqual(a, b);
}

function needsMasterSetup(): boolean {
  const envCode = (process.env.MASTER_CODE || '').trim();
  return !envCode && !db.masterCodeHash;
}

function signToken(payload: SessionPayload): string {
  const encoded = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = crypto.createHmac('sha256', SESSION_SECRET).update(encoded).digest('base64url');
  return `${encoded}.${sig}`;
}

function verifyToken(token: string): SessionPayload | null {
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [encoded, sig] = parts;
  const expectedSig = crypto.createHmac('sha256', SESSION_SECRET).update(encoded).digest();
  let actualSig: Buffer;
  try {
    actualSig = Buffer.from(sig, 'base64url');
  } catch {
    return null;
  }
  if (expectedSig.length !== actualSig.length || !crypto.timingSafeEqual(expectedSig, actualSig)) {
    return null;
  }
  try {
    const parsed = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8')) as SessionPayload;
    if (!parsed || typeof parsed.exp !== 'number' || parsed.exp < Date.now()) {
      return null;
    }
    if (parsed.role !== 'master' && parsed.role !== 'player') return null;
    return parsed;
  } catch {
    return null;
  }
}

function generatePlayerCode(): string {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let suffix = '';
  const bytes = crypto.randomBytes(6);
  for (let i = 0; i < 6; i++) {
    suffix += alphabet[bytes[i] % alphabet.length];
  }
  return `ALC-${suffix.slice(0, 3)}${suffix.slice(3)}`;
}

function sanitizeRecipeForViewer(
  rec: SavedRecipePreset,
  includeSecrets: boolean,
  player?: Pick<StoredPlayer, 'alchemistLevel' | 'toxicityModifier'>
): SavedRecipePreset {
  return sanitizeRecipeViewerShared(rec, includeSecrets, {
    potions: db.potions,
    boardHexes: db.boardHexes,
    effectsCatalog: db.effectsCatalog,
    ingredients: db.ingredients,
    categories: db.categories,
    alchemistLevel: player?.alchemistLevel,
    toxicityModifier: player?.toxicityModifier,
  });
}

function toPlayerSummary(p: StoredPlayer, includeMasterFields: boolean): PlayerSummary {
  const summary: PlayerSummary = {
    id: p.id,
    name: p.name,
    alchemistLevel: p.alchemistLevel,
    toxicityModifier: p.toxicityModifier,
    inventory: { ...p.inventory },
    bagItems: [...(p.bagItems ?? [])],
    recipeBook: p.recipeBook.map((r) => sanitizeRecipeForViewer(r, includeMasterFields, p)),
    recipeFolders: [...(p.recipeFolders ?? [])],
    createdAt: p.createdAt,
  };
  if (includeMasterFields) {
    summary.accessCode = decryptAccessCode(p.encryptedCode);
  }
  return summary;
}

function sanitizePotion(
  p: BrewedPotion,
  includeSecrets: boolean,
  matchedRecipe?: SavedRecipePreset
): PublicBrewedPotion {
  return sanitizePotionForViewer(p, includeSecrets, {
    effectsCatalog: db.effectsCatalog,
    boardHexes: db.boardHexes,
    ingredients: db.ingredients,
    matchedRecipe,
  });
}

function getPlayerDiscoveredKeys(playerId: string | undefined | null): string[] {
  if (!playerId) return [];
  return db.discoveredHexKeysByPlayer[playerId] ?? [];
}

function buildStateForViewer(
  role: 'master' | 'player',
  playerId?: string | null
): ClientGameState {
  if (role === 'master') {
    const activePlayer = playerId ? db.players.find((p) => p.id === playerId) ?? null : null;
    const discoveredForActive = activePlayer ? getPlayerDiscoveredKeys(activePlayer.id) : [];
    return {
      role: 'master',
      player: activePlayer ? toPlayerSummary(activePlayer, true) : null,
      allPlayers: db.players.map((p) => toPlayerSummary(p, true)),
      categories: db.categories,
      masterRecipeBook: db.masterRecipeBook,
      masterRecipeFolders: db.masterRecipeFolders,
      boardHexes: db.boardHexes,
      discoveredHexKeys: discoveredForActive,
      discoveredHexKeysByPlayer: db.discoveredHexKeysByPlayer,
      effectsCatalog: db.effectsCatalog,
      ingredients: db.ingredients,
      potions: db.potions.map((pot) => sanitizePotion(pot, true)),
    };
  }

  const player = db.players.find((p) => p.id === playerId) ?? null;
  const playerDiscovered = getPlayerDiscoveredKeys(player?.id);
  const discoveredSet = new Set(playerDiscovered);
  const visibleBoard: Record<string, BoardHexEntry> = {};
  const visibleEffects: Record<string, CustomEffectDefinition> = {};

  for (const [k, entry] of Object.entries(db.boardHexes)) {
    const isDiscovered = discoveredSet.has(k);
    const isVisibleSolvent = entry.kind === 'solvent' && entry.visibleToPlayers !== false;
    if (isDiscovered || isVisibleSolvent) {
      visibleBoard[k] = entry;
      if (entry.kind === 'effect' && entry.effectId && db.effectsCatalog[entry.effectId]) {
        visibleEffects[entry.effectId] = db.effectsCatalog[entry.effectId];
      }
    }
  }

  const playerPotions = player
    ? db.potions
        .filter((pot) => pot.playerId === player.id)
        .map((pot) => {
          const matchedRecipe = findDuplicateRecipe(
            player.recipeBook,
            pot.startSolventHexKey,
            pot.steps
          );
          return sanitizePotion(pot, false, matchedRecipe);
        })
    : [];

  return {
    role: 'player',
    player: player ? toPlayerSummary(player, false) : null,
    allPlayers: [],
    categories: db.categories,
    masterRecipeBook: [],
    masterRecipeFolders: [],
    boardHexes: visibleBoard,
    discoveredHexKeys: [...playerDiscovered],
    effectsCatalog: visibleEffects,
    ingredients: db.ingredients,
    potions: playerPotions,
  };
}

const sockets = new Set<AuthedSocket>();

let onBridgeBroadcastHook: (() => void) | null = null;

function broadcastState(): void {
  for (const client of sockets) {
    if (client.ws.readyState !== WebSocket.OPEN) continue;
    const targetPlayerId = client.role === 'master' ? client.viewAsPlayerId : client.playerId;
    const state = buildStateForViewer(client.role, targetPlayerId);
    client.ws.send(JSON.stringify({ type: 'state', state }));
  }
  onBridgeBroadcastHook?.();
}

const app = express();
app.set('trust proxy', 1);
app.use('/api', (req, res, next) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PATCH, PUT, DELETE, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
  if (req.method === 'OPTIONS') {
    res.sendStatus(204);
    return;
  }
  next();
});
app.use(express.json({ limit: '2mb' }));

interface AuthedRequest extends express.Request {
  auth?: SessionPayload;
}

function authenticate(req: AuthedRequest, res: express.Response, next: express.NextFunction): void {
  const header = req.headers.authorization || '';
  if (!header.startsWith('Bearer ')) {
    res.status(401).json({ error: 'Требуется авторизация' });
    return;
  }
  const token = header.slice(7).trim();
  const payload = verifyToken(token);
  if (!payload) {
    res.status(401).json({ error: 'Сессия истекла или недействительна' });
    return;
  }
  if (payload.role === 'player') {
    const exists = db.players.some((p) => p.id === payload.playerId);
    if (!exists) {
      res.status(401).json({ error: 'Игрок не найден' });
      return;
    }
  }
  req.auth = payload;
  next();
}

function requireMaster(req: AuthedRequest, res: express.Response, next: express.NextFunction): void {
  if (!req.auth || req.auth.role !== 'master') {
    res.status(403).json({ error: 'Доступно только Мастеру' });
    return;
  }
  next();
}

// --- Health Check ---
app.get('/api/health', (_req, res) => {
  res.json({ ok: true });
});

// --- Standalone Zero-Install Single-File HTML Download ---
app.get('/download/alchemy-crucible.html', (_req, res) => {
  const standalonePath = path.resolve(process.cwd(), 'dist-standalone', 'index.html');
  if (!fs.existsSync(standalonePath)) {
    res.status(404).json({ error: 'Автономная HTML-сборка ещё не сформирована' });
    return;
  }
  res.setHeader(
    'Content-Disposition',
    'attachment; filename="Alchemy-Crucible-DnD.html"; filename*=UTF-8\'\'%D0%90%D0%BB%D1%85%D0%B8%D0%BC%D0%B8%D1%87%D0%B5%D1%81%D0%BA%D0%B8%D0%B9%20%D1%82%D0%B8%D0%B3%D0%B5%D0%BB%D1%8C%20D%26D.html'
  );
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.sendFile(standalonePath);
});

// --- Auth Routes ---
app.get('/api/auth/status', (_req, res) => {
  res.json({ needsMasterSetup: needsMasterSetup() });
});

app.post('/api/auth/claim-master', (req, res) => {
  if (!needsMasterSetup()) {
    res.status(409).json({ error: 'Код Мастера уже установлен' });
    return;
  }
  const code = typeof req.body?.code === 'string' ? normalizeCode(req.body.code) : '';
  if (code.length < 3 || code.length > 64) {
    res.status(400).json({ error: 'Код должен содержать от 3 до 64 символов' });
    return;
  }
  db.masterCodeHash = hashSecret(code);
  saveDb(db);
  const token = signToken({ role: 'master', exp: Date.now() + 7 * 24 * 60 * 60 * 1000 });
  res.json({ token, role: 'master' });
});

app.post('/api/auth/login', (req, res) => {
  const code = typeof req.body?.code === 'string' ? normalizeCode(req.body.code) : '';
  if (!code) {
    res.status(400).json({ error: 'Введите код доступа' });
    return;
  }

  const hasEnv = Boolean((process.env.MASTER_CODE || '').trim());
  const isMaster = hasEnv
    ? verifyEnvMasterCode(code)
    : Boolean(db.masterCodeHash && verifySecret(code, db.masterCodeHash));

  if (isMaster) {
    const token = signToken({ role: 'master', exp: Date.now() + 7 * 24 * 60 * 60 * 1000 });
    res.json({ token, role: 'master' });
    return;
  }

  const lookup = computeLookup(code);
  const candidate = db.players.find((p) => p.codeLookup === lookup);
  if (candidate && verifySecret(code, candidate.codeHash)) {
    const token = signToken({
      role: 'player',
      playerId: candidate.id,
      exp: Date.now() + 7 * 24 * 60 * 60 * 1000,
    });
    res.json({ token, role: 'player', playerId: candidate.id });
    return;
  }

  res.status(401).json({ error: 'Неверный код доступа' });
});

// --- Shared State ---
app.get('/api/state', authenticate, (req: AuthedRequest, res) => {
  const auth = req.auth!;
  const viewAs =
    auth.role === 'master' && typeof req.query.viewAsPlayerId === 'string'
      ? req.query.viewAsPlayerId
      : auth.playerId;
  res.json(buildStateForViewer(auth.role, viewAs));
});

// --- Master Custom Categories (Ingredient Types) ---
app.post('/api/master/categories', authenticate, requireMaster, (req, res) => {
  const name = typeof req.body?.name === 'string' ? req.body.name.trim().slice(0, 32) : '';
  const singularLabel =
    typeof req.body?.singularLabel === 'string' && req.body.singularLabel.trim()
      ? req.body.singularLabel.trim().slice(0, 32)
      : name;
  const accent = typeof req.body?.accent === 'string' ? req.body.accent.trim() : '#D9A441';
  const rawIcon = req.body?.icon as EffectSymbolId | undefined;
  const icon = rawIcon && EFFECT_SYMBOLS.some((s) => s.id === rawIcon) ? rawIcon : undefined;

  if (name.length < 2) {
    res.status(400).json({ error: 'Укажите название типа (от 2 символов)' });
    return;
  }

  const created: CustomCategoryDefinition = {
    id: `cat_${crypto.randomUUID().slice(0, 8)}`,
    name,
    singularLabel,
    accent: /^#[0-9A-Fa-f]{6}$/.test(accent) ? accent : '#D9A441',
    icon,
  };

  db.categories.push(created);
  saveDb(db);
  broadcastState();
  res.status(201).json({ category: created });
});

app.patch('/api/master/categories/:id', authenticate, requireMaster, (req, res) => {
  const cat = db.categories.find((c) => c.id === req.params.id);
  if (!cat) {
    res.status(404).json({ error: 'Тип не найден' });
    return;
  }
  if (typeof req.body?.name === 'string' && req.body.name.trim().length >= 2) {
    cat.name = req.body.name.trim().slice(0, 32);
  }
  if (typeof req.body?.singularLabel === 'string' && req.body.singularLabel.trim()) {
    cat.singularLabel = req.body.singularLabel.trim().slice(0, 32);
  }
  if (typeof req.body?.accent === 'string' && /^#[0-9A-Fa-f]{6}$/.test(req.body.accent.trim())) {
    cat.accent = req.body.accent.trim();
  }
  if (typeof req.body?.icon === 'string' && EFFECT_SYMBOLS.some((s) => s.id === req.body.icon)) {
    cat.icon = req.body.icon as EffectSymbolId;
  }
  saveDb(db);
  broadcastState();
  res.json({ category: cat });
});

app.delete('/api/master/categories/:id', authenticate, requireMaster, (req, res) => {
  const cat = db.categories.find((c) => c.id === req.params.id);
  if (!cat) {
    res.status(404).json({ error: 'Тип не найден' });
    return;
  }
  if (cat.isDefault) {
    res.status(400).json({ error: 'Базовые типы нельзя удалить' });
    return;
  }
  db.categories = db.categories.filter((c) => c.id !== req.params.id);
  saveDb(db);
  broadcastState();
  res.json({ ok: true });
});

// --- Master Custom Effects ---
app.post('/api/master/effects', authenticate, requireMaster, (req, res) => {
  const name = typeof req.body?.name === 'string' ? req.body.name.trim() : '';
  const shortDesc = typeof req.body?.shortDesc === 'string' ? req.body.shortDesc.trim() : '';
  const effectTemplate =
    typeof req.body?.effectTemplate === 'string'
      ? req.body.effectTemplate.trim().slice(0, 300)
      : '';
  const symbol = (req.body?.symbol as EffectSymbolId) || 'drop';
  const color = typeof req.body?.color === 'string' ? req.body.color.trim() : EFFECT_COLORS[0];
  const rawLevels = Array.isArray(req.body?.levelDescriptions) ? req.body.levelDescriptions : [];
  const imageUrl = isValidImageDataUrl(req.body?.imageUrl) ? req.body.imageUrl : undefined;

  if (name.length < 2 || name.length > 40) {
    res.status(400).json({ error: 'Название эффекта: от 2 до 40 символов' });
    return;
  }
  if (!EFFECT_SYMBOLS.some((s) => s.id === symbol)) {
    res.status(400).json({ error: 'Выберите иконку эффекта' });
    return;
  }

  const levelDescriptions: [string, string, string, string, string] = [
    String(rawLevels[0] ?? '').trim().slice(0, 140),
    String(rawLevels[1] ?? '').trim().slice(0, 140),
    String(rawLevels[2] ?? '').trim().slice(0, 140),
    String(rawLevels[3] ?? '').trim().slice(0, 140),
    String(rawLevels[4] ?? '').trim().slice(0, 140),
  ];

  const id = `eff_${crypto.randomUUID().slice(0, 8)}`;
  const created: CustomEffectDefinition = {
    id,
    name,
    shortDesc,
    effectTemplate: effectTemplate || undefined,
    symbol,
    color: /^#[0-9A-Fa-f]{6}$/.test(color) ? color : EFFECT_COLORS[0],
    imageUrl,
    levelDescriptions,
  };

  db.effectsCatalog[id] = created;
  saveDb(db);
  broadcastState();
  res.status(201).json({ effect: created });
});

app.patch('/api/master/effects/:id', authenticate, requireMaster, (req, res) => {
  const id = req.params.id;
  const eff = db.effectsCatalog[id];
  if (!eff) {
    res.status(404).json({ error: 'Эффект не найден' });
    return;
  }
  if (typeof req.body?.name === 'string') {
    const trimmed = req.body.name.trim();
    if (trimmed.length < 2 || trimmed.length > 40) {
      res.status(400).json({ error: 'Название эффекта: от 2 до 40 символов' });
      return;
    }
    eff.name = trimmed;
  }
  if (typeof req.body?.shortDesc === 'string') {
    eff.shortDesc = req.body.shortDesc.trim();
  }
  if (typeof req.body?.effectTemplate === 'string') {
    const tpl = req.body.effectTemplate.trim().slice(0, 300);
    eff.effectTemplate = tpl || undefined;
  }
  if (typeof req.body?.symbol === 'string' && EFFECT_SYMBOLS.some((s) => s.id === req.body.symbol)) {
    eff.symbol = req.body.symbol as EffectSymbolId;
  }
  if (typeof req.body?.color === 'string' && /^#[0-9A-Fa-f]{6}$/.test(req.body.color.trim())) {
    eff.color = req.body.color.trim();
  }
  if (req.body?.imageUrl === null) {
    eff.imageUrl = undefined;
  } else if (isValidImageDataUrl(req.body?.imageUrl)) {
    eff.imageUrl = req.body.imageUrl;
  }
  if (Array.isArray(req.body?.levelDescriptions)) {
    const rawLevels = req.body.levelDescriptions;
    eff.levelDescriptions = [
      String(rawLevels[0] ?? '').trim().slice(0, 140),
      String(rawLevels[1] ?? '').trim().slice(0, 140),
      String(rawLevels[2] ?? '').trim().slice(0, 140),
      String(rawLevels[3] ?? '').trim().slice(0, 140),
      String(rawLevels[4] ?? '').trim().slice(0, 140),
    ];
  }
  saveDb(db);
  broadcastState();
  res.json({ effect: eff });
});

app.delete('/api/master/effects/:id', authenticate, requireMaster, (req, res) => {
  const id = req.params.id;
  if (!db.effectsCatalog[id]) {
    res.status(404).json({ error: 'Эффект не найден' });
    return;
  }
  delete db.effectsCatalog[id];
  for (const [hexKey, entry] of Object.entries(db.boardHexes)) {
    if (entry.kind === 'effect' && entry.effectId === id) {
      delete db.boardHexes[hexKey];
      for (const pId of Object.keys(db.discoveredHexKeysByPlayer)) {
        db.discoveredHexKeysByPlayer[pId] = db.discoveredHexKeysByPlayer[pId].filter(
          (k) => k !== hexKey
        );
      }
    }
  }
  saveDb(db);
  broadcastState();
  res.json({ ok: true });
});

// --- Master Players ---
app.post('/api/master/players', authenticate, requireMaster, (req, res) => {
  const name = typeof req.body?.name === 'string' ? req.body.name.trim() : '';
  if (name.length < 1 || name.length > 48) {
    res.status(400).json({ error: 'Укажите имя игрока (1–48 символов)' });
    return;
  }

  const customCode =
    typeof req.body?.customCode === 'string' && req.body.customCode.trim().length > 0
      ? normalizeCode(req.body.customCode)
      : generatePlayerCode();

  if (customCode.length < 3 || customCode.length > 64) {
    res.status(400).json({ error: 'Код должен быть от 3 до 64 символов' });
    return;
  }

  const lookup = computeLookup(customCode);
  if (
    verifyEnvMasterCode(customCode) ||
    (db.masterCodeHash && verifySecret(customCode, db.masterCodeHash)) ||
    db.players.some((p) => p.codeLookup === lookup)
  ) {
    res.status(409).json({ error: 'Этот код уже используется' });
    return;
  }

  const levelRaw = Number(req.body?.alchemistLevel);
  const alchemistLevel = Number.isFinite(levelRaw)
    ? Math.min(5, Math.max(1, Math.round(levelRaw)))
    : 1;
  const modRaw = Number(req.body?.toxicityModifier);
  const toxicityModifier = Number.isFinite(modRaw)
    ? Math.min(20, Math.max(-10, Math.round(modRaw)))
    : 0;

  const player: StoredPlayer = {
    id: crypto.randomUUID(),
    name,
    codeHash: hashSecret(customCode),
    codeLookup: lookup,
    encryptedCode: encryptAccessCode(customCode),
    alchemistLevel,
    toxicityModifier,
    inventory: {},
    bagItems: [],
    recipeBook: [],
    recipeFolders: [],
    createdAt: new Date().toISOString(),
  };

  db.players.push(player);
  db.discoveredHexKeysByPlayer[player.id] = [];
  saveDb(db);
  broadcastState();

  res.status(201).json({
    player: toPlayerSummary(player, true),
    plainCode: customCode,
  });
});

app.post('/api/master/players/:id/reset-code', authenticate, requireMaster, (req, res) => {
  const player = db.players.find((p) => p.id === req.params.id);
  if (!player) {
    res.status(404).json({ error: 'Игрок не найден' });
    return;
  }
  const customCode =
    typeof req.body?.customCode === 'string' && req.body.customCode.trim().length > 0
      ? normalizeCode(req.body.customCode)
      : generatePlayerCode();

  if (customCode.length < 3 || customCode.length > 64) {
    res.status(400).json({ error: 'Код должен быть от 3 до 64 символов' });
    return;
  }

  const lookup = computeLookup(customCode);
  if (
    verifyEnvMasterCode(customCode) ||
    (db.masterCodeHash && verifySecret(customCode, db.masterCodeHash)) ||
    db.players.some((p) => p.id !== player.id && p.codeLookup === lookup)
  ) {
    res.status(409).json({ error: 'Этот код уже используется' });
    return;
  }

  player.codeHash = hashSecret(customCode);
  player.codeLookup = lookup;
  player.encryptedCode = encryptAccessCode(customCode);
  saveDb(db);
  broadcastState();

  res.json({ plainCode: customCode, player: toPlayerSummary(player, true) });
});

app.patch('/api/master/players/:id', authenticate, requireMaster, (req, res) => {
  const player = db.players.find((p) => p.id === req.params.id);
  if (!player) {
    res.status(404).json({ error: 'Игрок не найден' });
    return;
  }

  if (typeof req.body?.name === 'string' && req.body.name.trim().length > 0) {
    player.name = req.body.name.trim().slice(0, 48);
  }
  if (req.body?.alchemistLevel !== undefined) {
    const lvl = Number(req.body.alchemistLevel);
    if (Number.isFinite(lvl)) {
      player.alchemistLevel = Math.min(5, Math.max(1, Math.round(lvl)));
    }
  }
  if (req.body?.toxicityModifier !== undefined) {
    const mod = Number(req.body.toxicityModifier);
    if (Number.isFinite(mod)) {
      player.toxicityModifier = Math.min(20, Math.max(-10, Math.round(mod)));
    }
  }

  saveDb(db);
  broadcastState();
  res.json({ player: toPlayerSummary(player, true) });
});

app.post('/api/master/players/:id/inventory', authenticate, requireMaster, (req, res) => {
  const player = db.players.find((p) => p.id === req.params.id);
  if (!player) {
    res.status(404).json({ error: 'Игрок не найден' });
    return;
  }
  const ingredientId = typeof req.body?.ingredientId === 'string' ? req.body.ingredientId : '';
  if (!db.ingredients.some((i) => i.id === ingredientId)) {
    res.status(400).json({ error: 'Ингредиент не найден' });
    return;
  }

  if (req.body?.quantity !== undefined) {
    const qty = Math.max(0, Math.min(999, Math.round(Number(req.body.quantity) || 0)));
    if (qty === 0) delete player.inventory[ingredientId];
    else player.inventory[ingredientId] = qty;
  } else {
    const delta = Math.round(Number(req.body?.delta) || 0);
    const next = Math.max(0, Math.min(999, (player.inventory[ingredientId] ?? 0) + delta));
    if (next === 0) delete player.inventory[ingredientId];
    else player.inventory[ingredientId] = next;
  }

  saveDb(db);
  broadcastState();
  res.json({ player: toPlayerSummary(player, true) });
});

// Master add/update/remove arbitrary backpack items
app.post('/api/master/players/:id/bag-items', authenticate, requireMaster, (req, res) => {
  const player = db.players.find((p) => p.id === req.params.id);
  if (!player) {
    res.status(404).json({ error: 'Игрок не найден' });
    return;
  }
  const name = typeof req.body?.name === 'string' ? req.body.name.trim().slice(0, 64) : '';
  const notes = typeof req.body?.notes === 'string' ? req.body.notes.trim().slice(0, 160) : '';
  const quantity = Math.max(1, Math.min(999, Math.round(Number(req.body?.quantity) || 1)));
  const itemId = typeof req.body?.itemId === 'string' ? req.body.itemId : '';

  if (itemId) {
    const existing = player.bagItems.find((b) => b.id === itemId);
    if (!existing) {
      res.status(404).json({ error: 'Предмет не найден' });
      return;
    }
    if (req.body?.delta !== undefined) {
      const next = existing.quantity + Math.round(Number(req.body.delta) || 0);
      if (next <= 0) {
        player.bagItems = player.bagItems.filter((b) => b.id !== itemId);
      } else {
        existing.quantity = Math.min(999, next);
      }
    } else {
      if (name) existing.name = name;
      existing.quantity = quantity;
      if (typeof req.body?.notes === 'string') existing.notes = notes;
    }
    saveDb(db);
    broadcastState();
    res.json({ player: toPlayerSummary(player, true) });
    return;
  }

  if (name.length < 1) {
    res.status(400).json({ error: 'Укажите название предмета' });
    return;
  }

  const created: BagItem = {
    id: `item_${crypto.randomUUID().slice(0, 8)}`,
    name,
    quantity,
    notes: notes || undefined,
  };
  player.bagItems.push(created);
  saveDb(db);
  broadcastState();
  res.status(201).json({ item: created });
});

app.delete('/api/master/players/:id/bag-items/:itemId', authenticate, requireMaster, (req, res) => {
  const player = db.players.find((p) => p.id === req.params.id);
  if (!player) {
    res.status(404).json({ error: 'Игрок не найден' });
    return;
  }
  player.bagItems = player.bagItems.filter((b) => b.id !== req.params.itemId);
  saveDb(db);
  broadcastState();
  res.json({ ok: true });
});

app.delete('/api/master/potions/:id', authenticate, requireMaster, (req, res) => {
  const idx = db.potions.findIndex((p) => p.id === req.params.id);
  if (idx === -1) {
    res.status(404).json({ error: 'Зелье не найдено' });
    return;
  }
  db.potions.splice(idx, 1);
  saveDb(db);
  broadcastState();
  res.json({ ok: true });
});

app.delete('/api/master/players/:id', authenticate, requireMaster, (req, res) => {
  const idx = db.players.findIndex((p) => p.id === req.params.id);
  if (idx === -1) {
    res.status(404).json({ error: 'Игрок не найден' });
    return;
  }
  const removedId = db.players[idx].id;
  db.players.splice(idx, 1);
  delete db.discoveredHexKeysByPlayer[removedId];
  saveDb(db);
  broadcastState();
  res.json({ ok: true });
});

// --- Master Board Hex Editor ---
app.put('/api/master/board/hex', authenticate, requireMaster, (req, res) => {
  const q = Math.round(Number(req.body?.q));
  const r = Math.round(Number(req.body?.r));
  if (!Number.isFinite(q) || !Number.isFinite(r)) {
    res.status(400).json({ error: 'Некорректные координаты гексагона' });
    return;
  }
  const key = `${q},${r}`;
  const kind = req.body?.kind;

  if (kind === 'empty') {
    delete db.boardHexes[key];
    for (const pId of Object.keys(db.discoveredHexKeysByPlayer)) {
      db.discoveredHexKeysByPlayer[pId] = db.discoveredHexKeysByPlayer[pId].filter(
        (k) => k !== key
      );
    }
    saveDb(db);
    broadcastState();
    res.json({ ok: true });
    return;
  }

  if (kind === 'effect') {
    const effectId = typeof req.body?.effectId === 'string' ? req.body.effectId : '';
    if (!effectId || !db.effectsCatalog[effectId]) {
      res.status(400).json({ error: 'Сначала создайте или выберите эффект' });
      return;
    }
    db.boardHexes[key] = {
      q,
      r,
      key,
      kind: 'effect',
      effectId,
    };
    saveDb(db);
    broadcastState();
    res.json({ hex: db.boardHexes[key] });
    return;
  }

  if (kind === 'solvent') {
    const solventName =
      typeof req.body?.solventName === 'string' && req.body.solventName.trim().length > 0
        ? req.body.solventName.trim().slice(0, 32)
        : 'Растворитель';
    const solventImageUrl = isValidImageDataUrl(req.body?.solventImageUrl)
      ? req.body.solventImageUrl
      : undefined;
    const rawCap =
      req.body?.toxicityCapacity !== undefined &&
      req.body?.toxicityCapacity !== null &&
      req.body?.toxicityCapacity !== ''
        ? Number(req.body.toxicityCapacity)
        : NaN;
    const cap = Number.isFinite(rawCap) ? Math.max(0, Math.min(30, Math.round(rawCap))) : 3;
    const visibleToPlayers = req.body?.visibleToPlayers !== false;
    db.boardHexes[key] = {
      q,
      r,
      key,
      kind: 'solvent',
      solventName,
      solventImageUrl,
      toxicityCapacity: cap,
      visibleToPlayers,
    };
    saveDb(db);
    broadcastState();
    res.json({ hex: db.boardHexes[key] });
    return;
  }

  res.status(400).json({ error: 'Неизвестный тип гексагона' });
});

app.post('/api/master/board/discover', authenticate, requireMaster, (req, res) => {
  const hexKey = typeof req.body?.hexKey === 'string' ? req.body.hexKey : '';
  const discovered = Boolean(req.body?.discovered);
  const playerId = typeof req.body?.playerId === 'string' ? req.body.playerId : '';
  const allPlayersFlag = Boolean(req.body?.allPlayers);

  if (!db.boardHexes[hexKey]) {
    res.status(404).json({ error: 'Гексагон не найден' });
    return;
  }

  const targetIds = allPlayersFlag
    ? db.players.map((p) => p.id)
    : playerId
    ? [playerId]
    : [];

  for (const pid of targetIds) {
    const list = db.discoveredHexKeysByPlayer[pid] ?? [];
    if (discovered) {
      if (!list.includes(hexKey)) list.push(hexKey);
      db.discoveredHexKeysByPlayer[pid] = list;
    } else {
      db.discoveredHexKeysByPlayer[pid] = list.filter((k) => k !== hexKey);
    }
  }

  saveDb(db);
  broadcastState();
  res.json({ discoveredHexKeysByPlayer: db.discoveredHexKeysByPlayer });
});

// --- Validate & Sanitize Pattern Payload ---
function parsePatternPayload(raw: unknown): IngredientPattern | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Partial<IngredientPattern>;
  if (!Array.isArray(obj.segments) || !Array.isArray(obj.benzeneRings)) return null;
  if (!Array.isArray(obj.starts) || !Array.isArray(obj.finishes)) return null;

  const segments: PatternSegment[] = [];
  for (const s of obj.segments.slice(0, 30)) {
    if (!s || !s.a || !s.b) continue;
    const ax = Math.round(Number(s.a.vx));
    const ay = Math.round(Number(s.a.vy));
    const bx = Math.round(Number(s.b.vx));
    const by = Math.round(Number(s.b.vy));
    if (![ax, ay, bx, by].every(Number.isFinite)) continue;
    const va = makeVertex(ax, ay);
    const vb = makeVertex(bx, by);
    if (va.key === vb.key) continue;
    const kind = s.kind === 'gap' || s.kind === 'wavy' ? s.kind : 'normal';
    const isHexEdge = directionBetweenVertices(va, vb) !== null;
    if (kind === 'wavy' && !isHexEdge) continue; // wavy is always 1 hex edge
    segments.push({
      id: typeof s.id === 'string' && s.id ? s.id : `seg_${crypto.randomUUID().slice(0, 6)}`,
      a: va,
      b: vb,
      kind,
      dashed: Boolean(s.dashed),
      isHexEdge,
    });
  }

  const benzeneRings: PatternBenzeneRing[] = [];
  for (const r of obj.benzeneRings.slice(0, 8)) {
    if (!r) continue;
    const q = Math.round(Number(r.q));
    const rv = Math.round(Number(r.r));
    if (!Number.isFinite(q) || !Number.isFinite(rv)) continue;
    benzeneRings.push({
      id: typeof r.id === 'string' && r.id ? r.id : `benz_${crypto.randomUUID().slice(0, 6)}`,
      q,
      r: rv,
      dashed: Boolean(r.dashed),
    });
  }

  if (segments.length === 0 && benzeneRings.length === 0) return null;

  const starts = obj.starts
    .slice(0, 16)
    .filter((v) => v && Number.isFinite(Number(v.vx)) && Number.isFinite(Number(v.vy)))
    .map((v) => makeVertex(Math.round(Number(v.vx)), Math.round(Number(v.vy))));

  const finishes = obj.finishes
    .slice(0, 16)
    .filter((v) => v && Number.isFinite(Number(v.vx)) && Number.isFinite(Number(v.vy)))
    .map((v) => makeVertex(Math.round(Number(v.vx)), Math.round(Number(v.vy))));

  if (starts.length < 1 || finishes.length < 1) return null;

  return { segments, benzeneRings, starts, finishes };
}

// --- Master Custom Ingredients ---
app.post('/api/master/ingredients', authenticate, requireMaster, (req, res) => {
  const name = typeof req.body?.name === 'string' ? req.body.name.trim() : '';
  const category = typeof req.body?.category === 'string' ? req.body.category.trim() : '';
  const description = typeof req.body?.description === 'string' ? req.body.description.trim() : '';
  const toxicity = Math.max(0, Math.min(20, Math.round(Number(req.body?.toxicity) || 0)));
  const rawPreps = Array.isArray(req.body?.supportedPreps) ? req.body.supportedPreps : [];
  const mandatoryPrep = req.body?.mandatoryPrep as PrepType | undefined;
  const imageUrl = isValidImageDataUrl(req.body?.imageUrl) ? req.body.imageUrl : undefined;

  if (name.length < 2 || name.length > 48) {
    res.status(400).json({ error: 'Название ингредиента: от 2 до 48 символов' });
    return;
  }
  const catDef = db.categories.find((c) => c.id === category);
  if (!catDef) {
    res.status(400).json({ error: 'Некорректный тип ингредиента' });
    return;
  }

  let pattern: IngredientPattern | null = parsePatternPayload(req.body?.pattern);
  if (!pattern && Array.isArray(req.body?.dirs)) {
    const dirs: Direction[] = req.body.dirs
      .map((d: unknown) => Number(d))
      .filter((d: number): d is Direction => Number.isInteger(d) && d >= 0 && d <= 5);
    if (dirs.length >= 1) {
      pattern = patternFromDirs(dirs);
    }
  }
  if (!pattern) {
    res.status(400).json({
      error: 'Нарисуйте схему и отметьте хотя бы 1 Старт и 1 Финиш',
    });
    return;
  }

  const supportedPreps: PrepType[] = rawPreps.filter(
    (p: unknown): p is PrepType => p === 'mortar' || p === 'dry' || p === 'ether'
  );
  if (mandatoryPrep && !supportedPreps.includes(mandatoryPrep)) {
    supportedPreps.push(mandatoryPrep);
  }

  const created: IngredientDefinition = {
    id: `ing_${crypto.randomUUID().slice(0, 8)}`,
    name,
    category,
    categoryLabel: catDef.singularLabel,
    description: description || '',
    imageUrl,
    pattern,
    toxicity,
    supportedPreps,
    mandatoryPrep,
  };

  db.ingredients.push(created);
  saveDb(db);
  broadcastState();
  res.status(201).json({ ingredient: created });
});

app.patch('/api/master/ingredients/:id', authenticate, requireMaster, (req, res) => {
  const ing = db.ingredients.find((i) => i.id === req.params.id);
  if (!ing) {
    res.status(404).json({ error: 'Ингредиент не найден' });
    return;
  }
  if (typeof req.body?.name === 'string' && req.body.name.trim().length >= 2) {
    ing.name = req.body.name.trim().slice(0, 48);
  }
  if (typeof req.body?.category === 'string') {
    const catDef = db.categories.find((c) => c.id === req.body.category);
    if (catDef) {
      ing.category = catDef.id;
      ing.categoryLabel = catDef.singularLabel;
    }
  }
  if (typeof req.body?.description === 'string') {
    ing.description = req.body.description.trim();
  }
  if (req.body?.toxicity !== undefined) {
    ing.toxicity = Math.max(0, Math.min(20, Math.round(Number(req.body.toxicity) || 0)));
  }
  if (req.body?.imageUrl === null) {
    ing.imageUrl = undefined;
  } else if (isValidImageDataUrl(req.body?.imageUrl)) {
    ing.imageUrl = req.body.imageUrl;
  }
  if (req.body?.pattern) {
    const parsed = parsePatternPayload(req.body.pattern);
    if (parsed) ing.pattern = parsed;
  }
  if (Array.isArray(req.body?.supportedPreps)) {
    ing.supportedPreps = req.body.supportedPreps.filter(
      (p: unknown): p is PrepType => p === 'mortar' || p === 'dry' || p === 'ether'
    );
  }
  if (req.body?.mandatoryPrep !== undefined) {
    const mp = req.body.mandatoryPrep as PrepType | '';
    ing.mandatoryPrep = mp === 'mortar' || mp === 'dry' || mp === 'ether' ? mp : undefined;
    if (ing.mandatoryPrep && !ing.supportedPreps.includes(ing.mandatoryPrep)) {
      ing.supportedPreps.push(ing.mandatoryPrep);
    }
  }

  saveDb(db);
  broadcastState();
  res.json({ ingredient: ing });
});

app.delete('/api/master/ingredients/:id', authenticate, requireMaster, (req, res) => {
  const idx = db.ingredients.findIndex((i) => i.id === req.params.id);
  if (idx === -1) {
    res.status(404).json({ error: 'Ингредиент не найден' });
    return;
  }
  db.ingredients.splice(idx, 1);
  saveDb(db);
  broadcastState();
  res.json({ ok: true });
});

// --- Master Recipe Book & Folders ---
app.post('/api/master/recipes/folders', authenticate, requireMaster, (req, res) => {
  const name = typeof req.body?.name === 'string' ? req.body.name.trim().slice(0, 32) : '';
  if (!name) {
    res.status(400).json({ error: 'Укажите название папки' });
    return;
  }
  const folder: RecipeFolder = {
    id: `mfld_${crypto.randomUUID().slice(0, 8)}`,
    name,
  };
  db.masterRecipeFolders.push(folder);
  saveDb(db);
  broadcastState();
  res.status(201).json({ folder });
});

app.delete('/api/master/recipes/folders/:id', authenticate, requireMaster, (req, res) => {
  db.masterRecipeFolders = db.masterRecipeFolders.filter((f) => f.id !== req.params.id);
  for (const r of db.masterRecipeBook) {
    if (r.folderId === req.params.id) r.folderId = null;
  }
  saveDb(db);
  broadcastState();
  res.json({ ok: true });
});

app.post('/api/master/recipes', authenticate, requireMaster, (req, res) => {
  const name = typeof req.body?.name === 'string' ? req.body.name.trim() : '';
  const notes = typeof req.body?.notes === 'string' ? req.body.notes.trim().slice(0, 300) : '';
  const folderId = typeof req.body?.folderId === 'string' ? req.body.folderId : null;
  const startSolventHexKey =
    typeof req.body?.startSolventHexKey === 'string' ? req.body.startSolventHexKey : '';
  const steps = Array.isArray(req.body?.steps) ? (req.body.steps as RecipePresetStep[]) : [];

  if (name.length < 1 || steps.length === 0) {
    res.status(400).json({ error: 'Укажите название и шаги рецепта' });
    return;
  }

  const existingMasterRec = findDuplicateRecipe(db.masterRecipeBook, startSolventHexKey, steps);
  if (existingMasterRec) {
    res.status(200).json({ recipe: existingMasterRec, duplicate: true });
    return;
  }

  const solventEntry = db.boardHexes[startSolventHexKey];
  const startSolventName = solventEntry?.solventName || 'Растворитель';
  const ingredientNames = steps.map(
    (s) => db.ingredients.find((i) => i.id === s.ingredientId)?.name ?? s.ingredientId
  );

  let revealedEffects: PotionEffectResult[] | undefined;
  let revealedSolvent: PotionSolventResult | null | undefined;
  if (solventEntry && solventEntry.kind === 'solvent') {
    const startHex = buildHexCell(solventEntry.q, solventEntry.r, db.boardHexes);
    const placedSteps: PlacedIngredient[] = [];
    let allValid = true;
    for (let i = 0; i < steps.length; i++) {
      const ing = db.ingredients.find((x) => x.id === steps[i].ingredientId);
      if (!ing) {
        allValid = false;
        break;
      }
      const check = validatePatternPlacement(
        ing,
        steps[i].prep,
        steps[i].startVertex,
        placedSteps,
        startHex,
        steps[i].chosenStartIndex ?? 0,
        steps[i].chosenRouteIndex ?? 0,
        steps[i].chosenDashedIds
      );
      if (!check.valid) {
        allValid = false;
        break;
      }
      placedSteps.push({
        stepIndex: i,
        ingredientId: ing.id,
        startVertex: check.startVertex,
        endVertex: check.endVertex,
        finishVertices: check.finishVertices,
        anchorFromEndpointKey: check.anchorFromEndpointKey,
        anchorFromWavyEdgeKey: check.anchorFromWavyEdgeKey,
        chosenStartIndex: steps[i].chosenStartIndex ?? 0,
        chosenRouteIndex: steps[i].chosenRouteIndex ?? 0,
        segments: check.segments,
        benzeneRings: check.benzeneRings,
        vertices: check.vertices,
        edgeKeys: check.edgeKeys,
        wavyEdgeKeys: check.wavyEdgeKeys,
        gapEdgeKeys: check.gapEdgeKeys,
        blockedHexKeys: check.blockedHexKeys,
        prep: steps[i].prep,
        toxicity: ing.toxicity,
        color: getCategoryStyle(ing.category, db.categories).accent,
      });
    }
    if (allValid) {
      const cs = computeChainState(placedSteps, startHex);
      const ev = evaluateActiveHexes(
        cs.touchedHexCoords,
        db.boardHexes,
        db.effectsCatalog,
        cs.occupiedEdges,
        cs.openEndpoints,
        startHex.key,
        cs.benzeneHexKeys,
        cs.blockedHexKeys
      );
      revealedEffects = ev.effects
        .filter((e) => e.level > 0)
        .map((e) => ({
          hexKey: e.hexKey,
          effectId: e.effect.id,
          name: e.effect.name,
          symbol: e.effect.symbol,
          color: e.effect.color,
          imageUrl: e.effect.imageUrl,
          level: e.level,
          occupiedEdges: e.occupiedEdges,
          shortDesc: e.effect.shortDesc,
          description: formatEffectText(e.effect, e.level),
        }));
      const s = ev.endSolvents.find((x) => x.level > 0);
      revealedSolvent = s
        ? { hexKey: s.hexKey, name: s.name, level: s.level, occupiedEdges: s.occupiedEdges }
        : null;
    }
  }

  const rec: SavedRecipePreset = {
    id: `mrec_${crypto.randomUUID().slice(0, 8)}`,
    name: name.slice(0, 48),
    notes,
    folderId,
    isFavorite: false,
    startSolventHexKey,
    startSolventName,
    steps,
    ingredientNames,
    revealedEffects,
    revealedSolvent,
    createdAt: new Date().toISOString(),
  };

  db.masterRecipeBook.unshift(rec);
  saveDb(db);
  broadcastState();
  res.status(201).json({ recipe: rec });
});

app.post('/api/master/potions/:id/save-to-book', authenticate, requireMaster, (req, res) => {
  const pot = db.potions.find((p) => p.id === req.params.id);
  if (!pot) {
    res.status(404).json({ error: 'Зелье не найдено' });
    return;
  }
  const existing = findDuplicateRecipe(db.masterRecipeBook, pot.startSolventHexKey, pot.steps);
  if (existing) {
    res.status(200).json({ recipe: existing, duplicate: true });
    return;
  }
  const rec: SavedRecipePreset = {
    id: `mrec_${crypto.randomUUID().slice(0, 8)}`,
    name: pot.title.slice(0, 48),
    notes: `Сварено игроком ${pot.playerName}`,
    folderId: null,
    isFavorite: false,
    startSolventHexKey: pot.startSolventHexKey,
    startSolventName: pot.startSolventName,
    steps: pot.steps,
    ingredientNames: pot.ingredientNames,
    revealedEffects: pot.effects,
    revealedSolvent: pot.transmutedSolvent,
    isPurePoison: pot.isPurePoison,
    createdAt: new Date().toISOString(),
  };
  db.masterRecipeBook.unshift(rec);
  saveDb(db);
  broadcastState();
  res.status(201).json({ recipe: rec });
});

app.patch('/api/master/recipes/:id', authenticate, requireMaster, (req, res) => {
  const rec = db.masterRecipeBook.find((r) => r.id === req.params.id);
  if (!rec) {
    res.status(404).json({ error: 'Рецепт не найден' });
    return;
  }
  if (typeof req.body?.name === 'string' && req.body.name.trim()) {
    rec.name = req.body.name.trim().slice(0, 48);
  }
  if (typeof req.body?.notes === 'string') {
    rec.notes = req.body.notes.trim().slice(0, 300);
  }
  if (typeof req.body?.isFavorite === 'boolean') {
    rec.isFavorite = req.body.isFavorite;
  }
  if (req.body?.folderId !== undefined) {
    rec.folderId = typeof req.body.folderId === 'string' ? req.body.folderId : null;
  }
  saveDb(db);
  broadcastState();
  res.json({ recipe: rec });
});

app.delete('/api/master/recipes/:id', authenticate, requireMaster, (req, res) => {
  const before = db.masterRecipeBook.length;
  db.masterRecipeBook = db.masterRecipeBook.filter((r) => r.id !== req.params.id);
  if (db.masterRecipeBook.length === before) {
    res.status(404).json({ error: 'Рецепт не найден' });
    return;
  }
  saveDb(db);
  broadcastState();
  res.json({ ok: true });
});

app.post('/api/master/recipes/:id/grant', authenticate, requireMaster, (req, res) => {
  const rec = db.masterRecipeBook.find((r) => r.id === req.params.id);
  if (!rec) {
    res.status(404).json({ error: 'Рецепт не найден в книге Мастера' });
    return;
  }
  const playerId = typeof req.body?.playerId === 'string' ? req.body.playerId : '';
  const player = db.players.find((p) => p.id === playerId);
  if (!player) {
    res.status(404).json({ error: 'Игрок не найден' });
    return;
  }

  const existing = findDuplicateRecipe(player.recipeBook, rec.startSolventHexKey, rec.steps);
  if (existing) {
    res.status(200).json({ recipe: existing, duplicate: true });
    return;
  }

  const copy: SavedRecipePreset = {
    ...structuredClone(rec),
    id: `rec_${crypto.randomUUID().slice(0, 8)}`,
    folderId: null,
    isFavorite: false,
    createdAt: new Date().toISOString(),
  };
  player.recipeBook.unshift(copy);

  if (isRecipeRevealed(copy)) {
    const grantSig = buildRecipeSignature(copy.startSolventHexKey, copy.steps);
    const nowIso = new Date().toISOString();
    for (const pot of db.potions) {
      if (
        pot.playerId === player.id &&
        !pot.applied &&
        buildRecipeSignature(pot.startSolventHexKey, pot.steps) === grantSig
      ) {
        pot.revealedAt = pot.revealedAt || nowIso;
        pot.title = resolveKnownPotionTitle(copy.name, pot.title);
      }
    }
  }

  saveDb(db);
  broadcastState();
  res.status(201).json({ recipe: copy });
});

app.post('/api/master/players/:playerId/recipes/:recipeId/reveal', authenticate, requireMaster, (req, res) => {
  const player = db.players.find((p) => p.id === req.params.playerId);
  if (!player) {
    res.status(404).json({ error: 'Игрок не найден' });
    return;
  }
  const rec = player.recipeBook.find((r) => r.id === req.params.recipeId);
  if (!rec) {
    res.status(404).json({ error: 'Рецепт не найден' });
    return;
  }

  const nowIso = new Date().toISOString();
  const recipeSig = buildRecipeSignature(rec.startSolventHexKey, rec.steps);
  const linked = rec.linkedPotionId
    ? db.potions.find((p) => p.id === rec.linkedPotionId)
    : db.potions.find(
        (p) =>
          p.playerId === player.id &&
          buildRecipeSignature(p.startSolventHexKey, p.steps) === recipeSig
      );

  let isPurePoison = false;
  let effects: PotionEffectResult[] = [];
  let transmutedSolvent: PotionSolventResult | null = null;
  let collectedHexKeys: string[] = [];

  if (linked) {
    isPurePoison = linked.isPurePoison;
    effects = linked.isPurePoison ? [] : structuredClone(linked.effects);
    transmutedSolvent = linked.isPurePoison ? null : structuredClone(linked.transmutedSolvent);
    collectedHexKeys = [...linked.collectedHexKeys];
  } else {
    const evaluated = evaluateRecipeOutcome({
      startSolventHexKey: rec.startSolventHexKey,
      steps: rec.steps,
      boardHexes: db.boardHexes,
      effectsCatalog: db.effectsCatalog,
      ingredients: db.ingredients,
      categories: db.categories,
      alchemistLevel: player.alchemistLevel,
      toxicityModifier: player.toxicityModifier,
    });
    if (!evaluated.valid) {
      res.status(400).json({ error: 'Не удалось вычислить эффекты рецепта на текущем поле' });
      return;
    }
    isPurePoison = evaluated.isPurePoison;
    effects = evaluated.effects;
    transmutedSolvent = evaluated.transmutedSolvent;
    collectedHexKeys = evaluated.collectedHexKeys;
  }

  rec.revealedEffects = isPurePoison ? [] : structuredClone(effects);
  rec.revealedSolvent = isPurePoison ? null : structuredClone(transmutedSolvent);
  rec.isPurePoison = isPurePoison;
  rec.linkedPotionId = undefined;

  const pDiscovered = db.discoveredHexKeysByPlayer[player.id] ?? [];
  for (const hexKey of collectedHexKeys) {
    if (!pDiscovered.includes(hexKey)) {
      pDiscovered.push(hexKey);
    }
  }
  db.discoveredHexKeysByPlayer[player.id] = pDiscovered;

  for (const pot of db.potions) {
    if (
      pot.playerId === player.id &&
      !pot.applied &&
      (pot.id === linked?.id || buildRecipeSignature(pot.startSolventHexKey, pot.steps) === recipeSig)
    ) {
      pot.revealedAt = pot.revealedAt || nowIso;
      pot.title = resolveKnownPotionTitle(rec.name, pot.title);
    }
  }

  saveDb(db);
  broadcastState();
  res.json({ recipe: sanitizeRecipeForViewer(rec, true, player) });
});

app.post('/api/master/potions/:id/reveal', authenticate, requireMaster, (req, res) => {
  const potion = db.potions.find((p) => p.id === req.params.id);
  if (!potion) {
    res.status(404).json({ error: 'Зелье не найдено' });
    return;
  }

  const nowIso = new Date().toISOString();
  potion.revealedAt = potion.revealedAt || nowIso;

  const pDiscovered = db.discoveredHexKeysByPlayer[potion.playerId] ?? [];
  for (const hexKey of potion.collectedHexKeys) {
    if (!pDiscovered.includes(hexKey)) {
      pDiscovered.push(hexKey);
    }
  }
  db.discoveredHexKeysByPlayer[potion.playerId] = pDiscovered;

  const potionRecipeSig = buildRecipeSignature(potion.startSolventHexKey, potion.steps);
  const owner = db.players.find((pl) => pl.id === potion.playerId);
  if (owner) {
    for (const r of owner.recipeBook) {
      if (
        r.linkedPotionId === potion.id ||
        buildRecipeSignature(r.startSolventHexKey, r.steps) === potionRecipeSig
      ) {
        r.revealedEffects = potion.isPurePoison ? [] : structuredClone(potion.effects);
        r.revealedSolvent = potion.isPurePoison
          ? null
          : structuredClone(potion.transmutedSolvent);
        r.isPurePoison = potion.isPurePoison;
        if (r.linkedPotionId === potion.id) {
          r.linkedPotionId = undefined;
        }
      }
    }
  }

  saveDb(db);
  broadcastState();
  res.json({ potion: sanitizePotion(potion, true) });
});

// --- Player Gameplay & Recipe Book Routes ---
function resolveTargetPlayer(req: AuthedRequest): StoredPlayer | null {
  const auth = req.auth!;
  if (auth.role === 'player') {
    return db.players.find((p) => p.id === auth.playerId) ?? null;
  }
  const targetId =
    typeof req.body?.playerId === 'string'
      ? req.body.playerId
      : typeof req.query.playerId === 'string'
      ? req.query.playerId
      : null;
  if (!targetId) return null;
  return db.players.find((p) => p.id === targetId) ?? null;
}

app.post('/api/potions/brew', authenticate, (req: AuthedRequest, res) => {
  const isMasterCraft = req.auth!.role === 'master' && req.body?.masterCraft === true;
  const player = isMasterCraft ? null : resolveTargetPlayer(req);
  if (!isMasterCraft && !player) {
    res.status(400).json({ error: 'Игрок не выбран или не найден' });
    return;
  }

  const startSolventHexKey =
    typeof req.body?.startSolventHexKey === 'string' ? req.body.startSolventHexKey : '';
  const solventEntry = db.boardHexes[startSolventHexKey];
  if (!solventEntry || solventEntry.kind !== 'solvent') {
    res.status(400).json({ error: 'Некорректный стартовый растворитель' });
    return;
  }
  if (!isMasterCraft && player) {
    const playerDiscovered = getPlayerDiscoveredKeys(player.id);
    if (
      req.auth!.role === 'player' &&
      solventEntry.visibleToPlayers === false &&
      !playerDiscovered.includes(startSolventHexKey)
    ) {
      res.status(403).json({ error: 'Этот растворитель ещё не открыт' });
      return;
    }
  }

  const rawSteps = Array.isArray(req.body?.steps) ? (req.body.steps as RecipePresetStep[]) : [];
  if (rawSteps.length === 0) {
    res.status(400).json({ error: 'Добавьте хотя бы один ингредиент на поле' });
    return;
  }

  const usageCounts: Record<string, number> = {};
  for (const s of rawSteps) {
    usageCounts[s.ingredientId] = (usageCounts[s.ingredientId] ?? 0) + 1;
  }
  if (!isMasterCraft && player) {
    for (const [ingId, needed] of Object.entries(usageCounts)) {
      const owned = player.inventory[ingId] ?? 0;
      if (owned < needed) {
        const ingName = db.ingredients.find((i) => i.id === ingId)?.name ?? ingId;
        res
          .status(400)
          .json({ error: `Недостаточно ингредиента «${ingName}» (есть ${owned}, нужно ${needed})` });
        return;
      }
    }
  }

  const startSolventHex = buildHexCell(solventEntry.q, solventEntry.r, db.boardHexes);
  const placedSteps: PlacedIngredient[] = [];

  for (let i = 0; i < rawSteps.length; i++) {
    const step = rawSteps[i];
    const ing = db.ingredients.find((x) => x.id === step.ingredientId);
    if (!ing) {
      res.status(400).json({ error: 'Неизвестный ингредиент' });
      return;
    }
    const prep: PrepState = step.prep ?? { mortarTrim: null, dry: false, ether: false, order: [] };
    const startIdx = step.chosenStartIndex ?? 0;
    const routeIdx = step.chosenRouteIndex ?? 0;
    const check = validatePatternPlacement(
      ing,
      prep,
      step.startVertex,
      placedSteps,
      startSolventHex,
      startIdx,
      routeIdx,
      step.chosenDashedIds
    );
    if (!check.valid) {
      res.status(400).json({ error: check.reasonText || `Ошибка на шаге ${i + 1}` });
      return;
    }
    placedSteps.push({
      stepIndex: i,
      ingredientId: ing.id,
      startVertex: check.startVertex,
      endVertex: check.endVertex,
      finishVertices: check.finishVertices,
      anchorFromEndpointKey: check.anchorFromEndpointKey,
      anchorFromWavyEdgeKey: check.anchorFromWavyEdgeKey,
      chosenStartIndex: startIdx,
      chosenRouteIndex: routeIdx,
      segments: check.segments,
      benzeneRings: check.benzeneRings,
      vertices: check.vertices,
      edgeKeys: check.edgeKeys,
      wavyEdgeKeys: check.wavyEdgeKeys,
      gapEdgeKeys: check.gapEdgeKeys,
      blockedHexKeys: check.blockedHexKeys,
      prep,
      toxicity: ing.toxicity,
      color: getCategoryStyle(ing.category, db.categories).accent,
    });
  }

  const chainState = computeChainState(placedSteps, startSolventHex);
  const { effects, endSolvents } = evaluateActiveHexes(
    chainState.touchedHexCoords,
    db.boardHexes,
    db.effectsCatalog,
    chainState.occupiedEdges,
    chainState.openEndpoints,
    startSolventHex.key,
    chainState.benzeneHexKeys,
    chainState.blockedHexKeys
  );

  const activeEffects: PotionEffectResult[] = effects
    .filter((e) => e.level > 0)
    .sort((a, b) => b.level - a.level)
    .map((e) => ({
      hexKey: e.hexKey,
      effectId: e.effect.id,
      name: e.effect.name,
      symbol: e.effect.symbol,
      color: e.effect.color,
      imageUrl: e.effect.imageUrl,
      level: e.level,
      occupiedEdges: e.occupiedEdges,
      shortDesc: e.effect.shortDesc,
      description: formatEffectText(e.effect, e.level),
    }));

  const activeEndSolvent = endSolvents.find((s) => s.level > 0) ?? null;
  const transmutedSolvent: PotionSolventResult | null = activeEndSolvent
    ? {
        hexKey: activeEndSolvent.hexKey,
        name: activeEndSolvent.name,
        level: activeEndSolvent.level,
        occupiedEdges: activeEndSolvent.occupiedEdges,
      }
    : null;

  const baseSolventCap = solventEntry.toxicityCapacity ?? 3;
  const rawMasterLvl = Number(req.body?.alchemistLevel);
  const effectiveLevel = player
    ? player.alchemistLevel
    : Number.isFinite(rawMasterLvl)
    ? Math.max(0, Math.min(5, Math.round(rawMasterLvl)))
    : 0;
  const effectiveToxMod = player
    ? player.toxicityModifier
    : Math.round(Number(req.body?.toxicityModifier) || 0);
  const maxCapacity = Math.max(0, baseSolventCap + effectiveLevel + effectiveToxMod);
  const totalToxicity = chainState.totalToxicity;
  const isPurePoison = totalToxicity > maxCapacity;

  let title = 'Пустой отвар';
  if (isPurePoison) {
    title = `Чистый яд (${totalToxicity}d6)`;
  } else if (activeEffects.length > 0) {
    const topLvl = activeEffects[0].level;
    const prefix =
      topLvl >= 5
        ? 'Легендарный эликсир'
        : topLvl === 4
        ? 'Высшее зелье'
        : topLvl === 3
        ? 'Великое зелье'
        : topLvl === 2
        ? 'Усиленное зелье'
        : 'Малое зелье';
    title = `${prefix}: ${activeEffects.map((e) => e.name.toLowerCase()).join(' и ')}`;
    if (transmutedSolvent) {
      title += ` (${transmutedSolvent.name})`;
    }
  } else if (transmutedSolvent) {
    title = `Трансмутация: ${transmutedSolvent.name} (Ур. ${transmutedSolvent.level})`;
  }

  const collectedHexKeys: string[] = [];
  if (!isPurePoison) {
    for (const e of activeEffects) collectedHexKeys.push(e.hexKey);
    if (transmutedSolvent) collectedHexKeys.push(transmutedSolvent.hexKey);
  }

  if (!isMasterCraft && player) {
    for (const [ingId, needed] of Object.entries(usageCounts)) {
      const next = (player.inventory[ingId] ?? 0) - needed;
      if (next <= 0) delete player.inventory[ingId];
      else player.inventory[ingId] = next;
    }
  }

  const ingredientNames = placedSteps.map(
    (s) => db.ingredients.find((ing) => ing.id === s.ingredientId)?.name ?? s.ingredientId
  );
  const nowIso = new Date().toISOString();
  const recipeSig = buildRecipeSignature(startSolventHex.key, rawSteps);
  const existingPlayerRecipe =
    !isMasterCraft && player
      ? findDuplicateRecipe(player.recipeBook, startSolventHex.key, rawSteps)
      : undefined;
  const isKnownPlayerRecipe = Boolean(existingPlayerRecipe && isRecipeRevealed(existingPlayerRecipe));
  if (isKnownPlayerRecipe && existingPlayerRecipe) {
    title = resolveKnownPotionTitle(existingPlayerRecipe.name, title);
  }

  const candidatePotion: BrewedPotion = {
    id: crypto.randomUUID(),
    playerId: player ? player.id : 'master',
    playerName: player ? player.name : 'Мастер',
    title,
    quantity: 1,
    startSolventName: solventEntry.solventName || 'Растворитель',
    ingredientNames,
    ingredientIds: placedSteps.map((s) => s.ingredientId),
    steps: rawSteps,
    startSolventHexKey: startSolventHex.key,
    totalToxicity,
    maxCapacity,
    isPurePoison,
    effects: isPurePoison ? [] : activeEffects,
    transmutedSolvent: isPurePoison ? null : transmutedSolvent,
    collectedHexKeys,
    applied: isMasterCraft,
    createdAt: nowIso,
    revealedAt: isMasterCraft || isKnownPlayerRecipe ? nowIso : undefined,
  };

  let resultPotion: BrewedPotion = candidatePotion;
  let addedToMasterBook = false;
  let duplicateInMasterBook = false;

  if (isMasterCraft) {
    const existingMaster = findDuplicateRecipe(db.masterRecipeBook, startSolventHex.key, rawSteps);
    if (existingMaster) {
      duplicateInMasterBook = true;
    } else {
      const autoMasterRecipe: SavedRecipePreset = {
        id: `mrec_${crypto.randomUUID().slice(0, 8)}`,
        name: title.slice(0, 48),
        notes: 'Создано Мастером (безлимитная варка)',
        folderId: null,
        isFavorite: false,
        startSolventHexKey: startSolventHex.key,
        startSolventName: solventEntry.solventName || 'Растворитель',
        steps: rawSteps,
        ingredientNames,
        revealedEffects: isPurePoison ? [] : activeEffects,
        revealedSolvent: isPurePoison ? null : transmutedSolvent,
        isPurePoison,
        createdAt: nowIso,
      };
      db.masterRecipeBook.unshift(autoMasterRecipe);
      addedToMasterBook = true;
    }
  } else {
    // Stack identical player potions (matching player, applied state, recipe & outcome)
    const existingStack = db.potions.find(
      (p) =>
        p.playerId === candidatePotion.playerId &&
        p.applied === candidatePotion.applied &&
        buildRecipeSignature(p.startSolventHexKey, p.steps) === recipeSig &&
        buildPotionOutcomeSignature(p) === buildPotionOutcomeSignature(candidatePotion)
    );

    if (existingStack) {
      existingStack.quantity = Math.max(1, existingStack.quantity ?? 1) + 1;
      existingStack.createdAt = nowIso;
      if (isKnownPlayerRecipe) {
        existingStack.revealedAt = existingStack.revealedAt || nowIso;
        existingStack.title = title;
      }
      resultPotion = existingStack;
    } else {
      db.potions.unshift(candidatePotion);
      resultPotion = candidatePotion;
    }

    if (player) {
      if (!existingPlayerRecipe) {
        // Record in Recipe Book blind; if revealed later as empty, it gets auto-removed!
        const playerBatchNum = player.recipeBook.length + 1;
        const autoRecipe: SavedRecipePreset = {
          id: `rec_${crypto.randomUUID().slice(0, 8)}`,
          name: `Отвар №${playerBatchNum} (${solventEntry.solventName || 'Основа'})`,
          notes: '',
          folderId: null,
          isFavorite: false,
          startSolventHexKey: startSolventHex.key,
          startSolventName: solventEntry.solventName || 'Растворитель',
          steps: rawSteps,
          ingredientNames,
          linkedPotionId: resultPotion.id,
          createdAt: nowIso,
        };
        player.recipeBook.unshift(autoRecipe);
      } else if (
        !existingPlayerRecipe.linkedPotionId &&
        !isRecipeRevealed(existingPlayerRecipe)
      ) {
        existingPlayerRecipe.linkedPotionId = resultPotion.id;
      }
    }
  }

  saveDb(db);
  broadcastState();

  res.status(201).json({
    potion: sanitizePotion(resultPotion, req.auth!.role === 'master', existingPlayerRecipe),
    savedToMasterBook: addedToMasterBook,
    duplicateInMasterBook,
  });
});

app.post('/api/potions/:id/apply', authenticate, (req: AuthedRequest, res) => {
  const potion = db.potions.find((p) => p.id === req.params.id);
  if (!potion) {
    res.status(404).json({ error: 'Зелье не найдено' });
    return;
  }
  if (req.auth!.role === 'player' && potion.playerId !== req.auth!.playerId) {
    res.status(403).json({ error: 'Нельзя применить чужое зелье' });
    return;
  }

  const nowIso = new Date().toISOString();
  const currentQty = Math.max(1, potion.quantity ?? 1);
  const potionRecipeSig = buildRecipeSignature(potion.startSolventHexKey, potion.steps);

  // Discover collected hexes specifically for this player
  const pDiscovered = db.discoveredHexKeysByPlayer[potion.playerId] ?? [];
  for (const hexKey of potion.collectedHexKeys) {
    if (!pDiscovered.includes(hexKey)) {
      pDiscovered.push(hexKey);
    }
  }
  db.discoveredHexKeysByPlayer[potion.playerId] = pDiscovered;

  const isEmpty =
    !potion.isPurePoison && potion.effects.length === 0 && !potion.transmutedSolvent;
  const owner = db.players.find((pl) => pl.id === potion.playerId);

  if (isEmpty) {
    // Empty brew: remove from Recipe Book
    if (owner) {
      owner.recipeBook = owner.recipeBook.filter(
        (r) =>
          r.linkedPotionId !== potion.id &&
          buildRecipeSignature(r.startSolventHexKey, r.steps) !== potionRecipeSig
      );
    }
    db.masterRecipeBook = db.masterRecipeBook.filter(
      (r) => r.linkedPotionId !== potion.id
    );
  } else {
    // Persist revealed properties permanently into linked/matching recipes before consuming the bottle
    if (owner) {
      for (const r of owner.recipeBook) {
        if (
          r.linkedPotionId === potion.id ||
          buildRecipeSignature(r.startSolventHexKey, r.steps) === potionRecipeSig
        ) {
          r.revealedEffects = potion.isPurePoison ? [] : structuredClone(potion.effects);
          r.revealedSolvent = potion.isPurePoison
            ? null
            : structuredClone(potion.transmutedSolvent);
          r.isPurePoison = potion.isPurePoison;
          if (r.linkedPotionId === potion.id) {
            r.linkedPotionId = undefined;
          }
        }
      }
    }
    for (const r of db.masterRecipeBook) {
      if (r.linkedPotionId === potion.id) {
        r.revealedEffects = potion.isPurePoison ? [] : structuredClone(potion.effects);
        r.revealedSolvent = potion.isPurePoison
          ? null
          : structuredClone(potion.transmutedSolvent);
        r.isPurePoison = potion.isPurePoison;
        r.linkedPotionId = undefined;
      }
    }
  }

  // Applying in-game consumes 1 bottle (removes it if quantity reaches 0)
  const remainingQuantity = Math.max(0, currentQty - 1);
  if (remainingQuantity > 0) {
    potion.quantity = remainingQuantity;
  } else {
    db.potions = db.potions.filter((p) => p.id !== potion.id);
  }

  const revealedSnapshot: BrewedPotion = {
    ...structuredClone(potion),
    quantity: 1,
    applied: true,
    revealedAt: nowIso,
  };

  saveDb(db);
  broadcastState();

  res.json({
    potion: sanitizePotion(revealedSnapshot, true),
    remainingQuantity,
    removedEmptyFromBook: isEmpty,
  });
});

app.delete('/api/potions/:id', authenticate, (req: AuthedRequest, res) => {
  const potion = db.potions.find((p) => p.id === req.params.id);
  if (!potion) {
    res.status(404).json({ error: 'Зелье не найдено' });
    return;
  }
  if (req.auth!.role === 'player' && potion.playerId !== req.auth!.playerId) {
    res.status(403).json({ error: 'Нельзя удалить чужое зелье' });
    return;
  }

  db.potions = db.potions.filter((p) => p.id !== potion.id);
  const owner = db.players.find((pl) => pl.id === potion.playerId);
  if (owner) {
    for (const r of owner.recipeBook) {
      if (r.linkedPotionId === potion.id) {
        r.linkedPotionId = undefined;
      }
    }
  }
  for (const r of db.masterRecipeBook) {
    if (r.linkedPotionId === potion.id) {
      r.linkedPotionId = undefined;
    }
  }

  saveDb(db);
  broadcastState();
  res.json({ ok: true });
});

app.post('/api/recipes/folders', authenticate, (req: AuthedRequest, res) => {
  const player = resolveTargetPlayer(req);
  if (!player) {
    res.status(400).json({ error: 'Игрок не найден' });
    return;
  }
  const name = typeof req.body?.name === 'string' ? req.body.name.trim().slice(0, 32) : '';
  if (!name) {
    res.status(400).json({ error: 'Укажите название папки' });
    return;
  }
  const folder: RecipeFolder = {
    id: `fld_${crypto.randomUUID().slice(0, 8)}`,
    name,
  };
  player.recipeFolders.push(folder);
  saveDb(db);
  broadcastState();
  res.status(201).json({ folder });
});

app.delete('/api/recipes/folders/:id', authenticate, (req: AuthedRequest, res) => {
  const player = resolveTargetPlayer(req);
  if (!player) {
    res.status(400).json({ error: 'Игрок не найден' });
    return;
  }
  player.recipeFolders = player.recipeFolders.filter((f) => f.id !== req.params.id);
  for (const r of player.recipeBook) {
    if (r.folderId === req.params.id) r.folderId = null;
  }
  saveDb(db);
  broadcastState();
  res.json({ ok: true });
});

app.post('/api/recipes', authenticate, (req: AuthedRequest, res) => {
  const player = resolveTargetPlayer(req);
  if (!player) {
    res.status(400).json({ error: 'Игрок не найден' });
    return;
  }
  const name = typeof req.body?.name === 'string' ? req.body.name.trim() : '';
  const notes = typeof req.body?.notes === 'string' ? req.body.notes.trim().slice(0, 300) : '';
  const folderId = typeof req.body?.folderId === 'string' ? req.body.folderId : null;
  const startSolventHexKey =
    typeof req.body?.startSolventHexKey === 'string' ? req.body.startSolventHexKey : '';
  const steps = Array.isArray(req.body?.steps) ? (req.body.steps as RecipePresetStep[]) : [];

  if (name.length < 1 || name.length > 48 || steps.length === 0) {
    res.status(400).json({ error: 'Укажите название рецепта и хотя бы один шаг' });
    return;
  }

  const existing = findDuplicateRecipe(player.recipeBook, startSolventHexKey, steps);
  if (existing) {
    res.status(200).json({ recipe: existing, duplicate: true });
    return;
  }

  const solventEntry = db.boardHexes[startSolventHexKey];
  const recipe: SavedRecipePreset = {
    id: `rec_${crypto.randomUUID().slice(0, 8)}`,
    name,
    notes,
    folderId,
    isFavorite: false,
    startSolventHexKey,
    startSolventName: solventEntry?.solventName || 'Растворитель',
    steps,
    ingredientNames: steps.map(
      (s) => db.ingredients.find((i) => i.id === s.ingredientId)?.name ?? s.ingredientId
    ),
    createdAt: new Date().toISOString(),
  };

  player.recipeBook.unshift(recipe);
  saveDb(db);
  broadcastState();
  res.status(201).json({ recipe });
});

app.patch('/api/recipes/:id', authenticate, (req: AuthedRequest, res) => {
  const player = resolveTargetPlayer(req);
  if (!player) {
    res.status(400).json({ error: 'Игрок не найден' });
    return;
  }
  const recipe = player.recipeBook.find((r) => r.id === req.params.id);
  if (!recipe) {
    res.status(404).json({ error: 'Рецепт не найден' });
    return;
  }
  if (typeof req.body?.name === 'string' && req.body.name.trim()) {
    recipe.name = req.body.name.trim().slice(0, 48);
  }
  if (typeof req.body?.notes === 'string') {
    recipe.notes = req.body.notes.trim().slice(0, 300);
  }
  if (typeof req.body?.isFavorite === 'boolean') {
    recipe.isFavorite = req.body.isFavorite;
  }
  if (req.body?.folderId !== undefined) {
    recipe.folderId = typeof req.body.folderId === 'string' ? req.body.folderId : null;
  }
  saveDb(db);
  broadcastState();
  res.json({ recipe });
});

app.delete('/api/recipes/:id', authenticate, (req: AuthedRequest, res) => {
  const player = resolveTargetPlayer(req);
  if (!player) {
    res.status(400).json({ error: 'Игрок не найден' });
    return;
  }
  const before = player.recipeBook.length;
  player.recipeBook = player.recipeBook.filter((r) => r.id !== req.params.id);
  if (player.recipeBook.length === before) {
    res.status(404).json({ error: 'Рецепт не найден' });
    return;
  }
  saveDb(db);
  broadcastState();
  res.json({ ok: true });
});

// --- Master DB Export / Import (Backup & Migration) ---
app.get('/api/master/backup', authenticate, requireMaster, (_req, res) => {
  res.setHeader('Content-Disposition', 'attachment; filename="alchemy-db-backup.json"');
  res.json(db);
});

app.post('/api/master/restore', authenticate, requireMaster, (req: AuthedRequest, res) => {
  const incoming = req.body as Partial<AlchemyDatabase> | undefined;
  if (
    !incoming ||
    typeof incoming !== 'object' ||
    !incoming.boardHexes ||
    typeof incoming.boardHexes !== 'object' ||
    !Array.isArray(incoming.ingredients) ||
    !Array.isArray(incoming.players)
  ) {
    res.status(400).json({ error: 'Некорректный файл резервной копии alchemy-db.json' });
    return;
  }

  db.categories =
    Array.isArray(incoming.categories) && incoming.categories.length > 0
      ? incoming.categories
      : db.categories;
  db.effectsCatalog = incoming.effectsCatalog ?? {};
  db.boardHexes = incoming.boardHexes;
  db.discoveredHexKeys = Array.isArray(incoming.discoveredHexKeys) ? incoming.discoveredHexKeys : [];
  db.discoveredHexKeysByPlayer = incoming.discoveredHexKeysByPlayer ?? {};
  db.ingredients = incoming.ingredients;
  db.players = incoming.players;
  db.masterRecipeBook = Array.isArray(incoming.masterRecipeBook) ? incoming.masterRecipeBook : [];
  db.masterRecipeFolders = Array.isArray(incoming.masterRecipeFolders)
    ? incoming.masterRecipeFolders
    : [];
  db.potions = Array.isArray(incoming.potions) ? incoming.potions : [];
  if (incoming.lookupSalt) db.lookupSalt = incoming.lookupSalt;
  if (incoming.vaultKeyHex) db.vaultKeyHex = incoming.vaultKeyHex;

  writeDbSync(db);
  broadcastState();
  res.json({ ok: true, players: db.players.length, ingredients: db.ingredients.length });
});

app.post('/api/master/import-smart', authenticate, requireMaster, (req: AuthedRequest, res) => {
  const summary = {
    categories: 0,
    effects: 0,
    ingredients: 0,
    boardHexes: 0,
    recipes: 0,
    players: 0,
    fullRestore: false,
  };

  const mergeCategories = (rawCats: unknown[]) => {
    for (const c of rawCats) {
      if (!c || typeof c !== 'object') continue;
      const obj = c as Partial<CustomCategoryDefinition>;
      const name = typeof obj.name === 'string' ? obj.name.trim().slice(0, 32) : '';
      if (name.length < 2) continue;
      const id =
        typeof obj.id === 'string' && obj.id
          ? obj.id
          : `cat_${crypto.randomUUID().slice(0, 8)}`;
      const entry: CustomCategoryDefinition = {
        id,
        name,
        singularLabel:
          typeof obj.singularLabel === 'string' && obj.singularLabel.trim()
            ? obj.singularLabel.trim().slice(0, 32)
            : name,
        accent:
          typeof obj.accent === 'string' && /^#[0-9A-Fa-f]{6}$/.test(obj.accent)
            ? obj.accent
            : '#D9A441',
        icon:
          typeof obj.icon === 'string' && EFFECT_SYMBOLS.some((s) => s.id === obj.icon)
            ? (obj.icon as EffectSymbolId)
            : undefined,
        isDefault: Boolean(obj.isDefault),
      };
      const idx = db.categories.findIndex((x) => x.id === id);
      if (idx >= 0) db.categories[idx] = entry;
      else db.categories.push(entry);
      summary.categories += 1;
    }
  };

  const mergeEffects = (rawEffs: unknown) => {
    const list: Array<[string, Partial<CustomEffectDefinition>]> = Array.isArray(rawEffs)
      ? rawEffs
          .filter((e): e is Partial<CustomEffectDefinition> => Boolean(e && typeof e === 'object'))
          .map((e) => [
            typeof e.id === 'string' && e.id ? e.id : `eff_${crypto.randomUUID().slice(0, 8)}`,
            e,
          ])
      : rawEffs && typeof rawEffs === 'object'
      ? Object.entries(rawEffs as Record<string, Partial<CustomEffectDefinition>>).map(([k, v]) => [
          typeof v?.id === 'string' && v.id ? v.id : k,
          v,
        ])
      : [];
    for (const [id, eff] of list) {
      if (!eff || typeof eff.name !== 'string' || eff.name.trim().length < 2) continue;
      const sym = EFFECT_SYMBOLS.some((s) => s.id === eff.symbol) ? eff.symbol! : 'drop';
      const rawLvls = Array.isArray(eff.levelDescriptions) ? eff.levelDescriptions : [];
      const created: CustomEffectDefinition = {
        id,
        name: eff.name.trim().slice(0, 40),
        shortDesc: typeof eff.shortDesc === 'string' ? eff.shortDesc.trim() : '',
        effectTemplate:
          typeof eff.effectTemplate === 'string'
            ? eff.effectTemplate.trim().slice(0, 300)
            : undefined,
        symbol: sym,
        color:
          typeof eff.color === 'string' && /^#[0-9A-Fa-f]{6}$/.test(eff.color)
            ? eff.color
            : EFFECT_COLORS[0],
        imageUrl: isValidImageDataUrl(eff.imageUrl) ? eff.imageUrl : undefined,
        levelDescriptions: [
          String(rawLvls[0] ?? '').slice(0, 140),
          String(rawLvls[1] ?? '').slice(0, 140),
          String(rawLvls[2] ?? '').slice(0, 140),
          String(rawLvls[3] ?? '').slice(0, 140),
          String(rawLvls[4] ?? '').slice(0, 140),
        ],
      };
      db.effectsCatalog[id] = created;
      summary.effects += 1;
    }
  };

  const mergeIngredients = (rawIngs: unknown[]) => {
    for (const item of rawIngs) {
      if (!item || typeof item !== 'object') continue;
      const ing = item as Partial<IngredientDefinition>;
      const name = typeof ing.name === 'string' ? ing.name.trim().slice(0, 48) : '';
      if (name.length < 2) continue;
      const pat =
        parsePatternPayload(ing.pattern) ??
        (Array.isArray(ing.dirs) ? patternFromDirs(ing.dirs) : null);
      if (!pat) continue;
      const catId =
        typeof ing.category === 'string' ? ing.category : db.categories[0]?.id ?? 'herbs';
      const catDef = db.categories.find((c) => c.id === catId) ?? db.categories[0];
      const supportedPreps: PrepType[] = Array.isArray(ing.supportedPreps)
        ? ing.supportedPreps.filter(
            (p): p is PrepType => p === 'mortar' || p === 'dry' || p === 'ether'
          )
        : [];
      const mandatoryPrep =
        ing.mandatoryPrep === 'mortar' ||
        ing.mandatoryPrep === 'dry' ||
        ing.mandatoryPrep === 'ether'
          ? ing.mandatoryPrep
          : undefined;
      if (mandatoryPrep && !supportedPreps.includes(mandatoryPrep)) {
        supportedPreps.push(mandatoryPrep);
      }
      const id =
        typeof ing.id === 'string' && ing.id
          ? ing.id
          : `ing_${crypto.randomUUID().slice(0, 8)}`;
      const created: IngredientDefinition = {
        id,
        name,
        category: catDef?.id ?? catId,
        categoryLabel: ing.categoryLabel || catDef?.singularLabel || catId,
        description: typeof ing.description === 'string' ? ing.description.trim() : '',
        imageUrl: isValidImageDataUrl(ing.imageUrl) ? ing.imageUrl : undefined,
        pattern: pat,
        toxicity: Math.max(0, Math.min(20, Math.round(Number(ing.toxicity) || 0))),
        supportedPreps,
        mandatoryPrep,
      };
      const idx = db.ingredients.findIndex((x) => x.id === id);
      if (idx >= 0) db.ingredients[idx] = created;
      else db.ingredients.push(created);
      summary.ingredients += 1;
    }
  };

  const mergeBoardHexes = (rawBoard: unknown) => {
    if (!rawBoard || typeof rawBoard !== 'object' || Array.isArray(rawBoard)) return;
    for (const [k, v] of Object.entries(rawBoard as Record<string, Partial<BoardHexEntry>>)) {
      if (!v || typeof v !== 'object') continue;
      const q = Math.round(Number(v.q));
      const r = Math.round(Number(v.r));
      if (!Number.isFinite(q) || !Number.isFinite(r)) continue;
      const key = typeof v.key === 'string' && v.key ? v.key : k || `${q},${r}`;
      if (v.kind === 'solvent') {
        db.boardHexes[key] = {
          q,
          r,
          key,
          kind: 'solvent',
          solventName: typeof v.solventName === 'string' ? v.solventName : 'Растворитель',
          solventImageUrl: isValidImageDataUrl(v.solventImageUrl) ? v.solventImageUrl : undefined,
          toxicityCapacity: (() => {
            const rawCap =
              v.toxicityCapacity != null && String(v.toxicityCapacity).trim() !== ''
                ? Number(v.toxicityCapacity)
                : NaN;
            return Number.isFinite(rawCap) ? Math.max(0, Math.min(30, Math.round(rawCap))) : 3;
          })(),
          visibleToPlayers: v.visibleToPlayers !== false,
        };
        summary.boardHexes += 1;
      } else if (v.kind === 'effect' && typeof v.effectId === 'string') {
        db.boardHexes[key] = {
          q,
          r,
          key,
          kind: 'effect',
          effectId: v.effectId,
        };
        summary.boardHexes += 1;
      }
    }
  };

  const mergeRecipes = (rawRecipes: unknown[], rawFolders?: unknown[]) => {
    if (Array.isArray(rawFolders)) {
      for (const f of rawFolders) {
        if (!f || typeof f !== 'object') continue;
        const fld = f as Partial<RecipeFolder>;
        if (typeof fld.name !== 'string' || !fld.name.trim()) continue;
        const id =
          typeof fld.id === 'string' && fld.id
            ? fld.id
            : `mfld_${crypto.randomUUID().slice(0, 8)}`;
        if (!db.masterRecipeFolders.some((x) => x.id === id)) {
          db.masterRecipeFolders.push({ id, name: fld.name.trim().slice(0, 32) });
        }
      }
    }
    for (const item of rawRecipes) {
      if (!item || typeof item !== 'object') continue;
      const r = item as Partial<SavedRecipePreset>;
      if (typeof r.name !== 'string' || !Array.isArray(r.steps)) continue;
      const id =
        typeof r.id === 'string' && r.id
          ? r.id
          : `mrec_${crypto.randomUUID().slice(0, 8)}`;
      const rec: SavedRecipePreset = {
        id,
        name: r.name.trim().slice(0, 48),
        notes: typeof r.notes === 'string' ? r.notes.slice(0, 300) : '',
        folderId: typeof r.folderId === 'string' ? r.folderId : null,
        isFavorite: Boolean(r.isFavorite),
        startSolventHexKey: typeof r.startSolventHexKey === 'string' ? r.startSolventHexKey : '',
        startSolventName: typeof r.startSolventName === 'string' ? r.startSolventName : 'Растворитель',
        steps: r.steps,
        ingredientNames: Array.isArray(r.ingredientNames) ? r.ingredientNames : [],
        revealedEffects: r.revealedEffects,
        revealedSolvent: r.revealedSolvent,
        isPurePoison: r.isPurePoison,
        createdAt: typeof r.createdAt === 'string' ? r.createdAt : new Date().toISOString(),
      };
      const idx = db.masterRecipeBook.findIndex((x) => x.id === id);
      if (idx >= 0) db.masterRecipeBook[idx] = rec;
      else db.masterRecipeBook.unshift(rec);
      summary.recipes += 1;
    }
  };

  const mergePlayers = (rawPlayers: unknown[]) => {
    for (const item of rawPlayers) {
      if (!item || typeof item !== 'object') continue;
      const p = item as Partial<StoredPlayer> & { plainCode?: string };
      if (typeof p.name !== 'string' || !p.name.trim()) continue;
      const id = typeof p.id === 'string' && p.id ? p.id : crypto.randomUUID();
      const plain = normalizeCode(p.plainCode || p.accessCode || generatePlayerCode());
      const created: StoredPlayer = {
        id,
        name: p.name.trim().slice(0, 48),
        alchemistLevel: Math.min(5, Math.max(1, Math.round(Number(p.alchemistLevel) || 1))),
        toxicityModifier: Math.min(20, Math.max(-10, Math.round(Number(p.toxicityModifier) || 0))),
        inventory: p.inventory && typeof p.inventory === 'object' ? p.inventory : {},
        bagItems: Array.isArray(p.bagItems) ? p.bagItems : [],
        recipeBook: Array.isArray(p.recipeBook) ? p.recipeBook : [],
        recipeFolders: Array.isArray(p.recipeFolders) ? p.recipeFolders : [],
        createdAt: typeof p.createdAt === 'string' ? p.createdAt : new Date().toISOString(),
        codeHash: hashSecret(plain),
        codeLookup: computeLookup(plain),
        encryptedCode: encryptAccessCode(plain),
      };
      const idx = db.players.findIndex((x) => x.id === id);
      if (idx >= 0) db.players[idx] = created;
      else {
        db.players.push(created);
        if (!db.discoveredHexKeysByPlayer[id]) db.discoveredHexKeysByPlayer[id] = [];
      }
      summary.players += 1;
    }
  };

  const payload = req.body as unknown;
  if (Array.isArray(payload)) {
    const sample = payload[0] as Record<string, unknown> | undefined;
    if (!sample || typeof sample !== 'object') {
      res.status(400).json({ error: 'Пустой или неподдерживаемый JSON-массив' });
      return;
    }
    if ('pattern' in sample || 'dirs' in sample || 'toxicity' in sample) {
      mergeIngredients(payload);
    } else if ('levelDescriptions' in sample || 'symbol' in sample) {
      mergeEffects(payload);
    } else if ('singularLabel' in sample && 'accent' in sample) {
      mergeCategories(payload);
    } else if ('steps' in sample && 'startSolventHexKey' in sample) {
      mergeRecipes(payload);
    } else if ('alchemistLevel' in sample || 'inventory' in sample) {
      mergePlayers(payload);
    } else {
      res.status(400).json({ error: 'Не удалось распознать тип данных в JSON' });
      return;
    }
  } else if (payload && typeof payload === 'object') {
    const obj = payload as Record<string, unknown>;
    const isFullDb =
      Boolean(obj.boardHexes && typeof obj.boardHexes === 'object') &&
      Array.isArray(obj.ingredients) &&
      Array.isArray(obj.players) &&
      !obj.kind;

    if (isFullDb) {
      const incoming = obj as Partial<AlchemyDatabase>;
      if (Array.isArray(incoming.categories) && incoming.categories.length > 0) {
        db.categories = incoming.categories;
        summary.categories = incoming.categories.length;
      }
      if (incoming.effectsCatalog) {
        db.effectsCatalog = incoming.effectsCatalog;
        summary.effects = Object.keys(incoming.effectsCatalog).length;
      }
      if (incoming.boardHexes) {
        db.boardHexes = incoming.boardHexes;
        summary.boardHexes = Object.keys(incoming.boardHexes).length;
      }
      db.discoveredHexKeys = Array.isArray(incoming.discoveredHexKeys) ? incoming.discoveredHexKeys : [];
      db.discoveredHexKeysByPlayer = incoming.discoveredHexKeysByPlayer ?? {};
      if (Array.isArray(incoming.ingredients)) {
        db.ingredients = incoming.ingredients;
        summary.ingredients = incoming.ingredients.length;
      }
      if (Array.isArray(incoming.players)) {
        db.players = incoming.players;
        summary.players = incoming.players.length;
      }
      db.masterRecipeBook = Array.isArray(incoming.masterRecipeBook) ? incoming.masterRecipeBook : [];
      summary.recipes = db.masterRecipeBook.length;
      db.masterRecipeFolders = Array.isArray(incoming.masterRecipeFolders)
        ? incoming.masterRecipeFolders
        : [];
      db.potions = Array.isArray(incoming.potions) ? incoming.potions : [];
      summary.fullRestore = true;
    } else {
      if (Array.isArray(obj.categories)) mergeCategories(obj.categories);
      if (obj.effectsCatalog) mergeEffects(obj.effectsCatalog);
      if (Array.isArray(obj.effects)) mergeEffects(obj.effects);
      if (Array.isArray(obj.ingredients)) mergeIngredients(obj.ingredients);
      if (obj.boardHexes) mergeBoardHexes(obj.boardHexes);
      if (Array.isArray(obj.masterRecipeBook)) {
        mergeRecipes(
          obj.masterRecipeBook,
          Array.isArray(obj.masterRecipeFolders) ? obj.masterRecipeFolders : undefined
        );
      } else if (Array.isArray(obj.recipes)) {
        mergeRecipes(obj.recipes);
      }
      if (Array.isArray(obj.players)) mergePlayers(obj.players);

      const totalMatched =
        summary.categories +
        summary.effects +
        summary.ingredients +
        summary.boardHexes +
        summary.recipes +
        summary.players;
      if (totalMatched === 0) {
        if ('pattern' in obj || 'dirs' in obj) {
          mergeIngredients([obj]);
        } else if ('levelDescriptions' in obj || 'symbol' in obj) {
          mergeEffects([obj]);
        } else if ('steps' in obj && 'startSolventHexKey' in obj) {
          mergeRecipes([obj]);
        } else {
          const vals = Object.values(obj);
          const firstVal = vals[0] as Record<string, unknown> | undefined;
          if (firstVal && typeof firstVal === 'object') {
            if ('levelDescriptions' in firstVal || 'symbol' in firstVal) {
              mergeEffects(obj);
            } else if ('kind' in firstVal && 'q' in firstVal && 'r' in firstVal) {
              mergeBoardHexes(obj);
            }
          }
        }
      }
    }
  }

  const total =
    summary.categories +
    summary.effects +
    summary.ingredients +
    summary.boardHexes +
    summary.recipes +
    summary.players;
  if (total === 0 && !summary.fullRestore) {
    res.status(400).json({ error: 'Не удалось распознать алхимические данные в файле' });
    return;
  }

  writeDbSync(db);
  broadcastState();
  res.json({ ok: true, summary });
});

// --- Built-in Public Internet Tunnel Manager (Master PC -> Players Anywhere) ---
type TunnelProvider = 'cloudflared' | 'localhostrun';
type TunnelStatus = 'idle' | 'downloading' | 'starting' | 'running' | 'error';

interface TunnelPublicState {
  status: TunnelStatus;
  provider: TunnelProvider | null;
  url: string | null;
  error: string | null;
  startedAt: string | null;
}

const TOOLS_DIR = path.resolve(process.cwd(), 'tools');
let tunnelChild: ChildProcess | null = null;
let tunnelStartTimeout: ReturnType<typeof setTimeout> | null = null;
let tunnelOperationId = 0;

const tunnelState: TunnelPublicState = {
  status: 'idle',
  provider: null,
  url: null,
  error: null,
  startedAt: null,
};

function getTunnelSnapshot(): TunnelPublicState {
  return { ...tunnelState };
}

function stripAnsi(input: string): string {
  return input.replace(/\x1b\[[0-9;]*[A-Za-z]/g, '');
}

function stopActiveTunnel(resetStatus = true): void {
  tunnelOperationId += 1;
  if (tunnelStartTimeout) {
    clearTimeout(tunnelStartTimeout);
    tunnelStartTimeout = null;
  }
  if (tunnelChild) {
    const proc = tunnelChild;
    tunnelChild = null;
    try {
      proc.kill('SIGTERM');
    } catch {
      try {
        proc.kill();
      } catch {
        // ignore
      }
    }
  }
  if (resetStatus) {
    tunnelState.status = 'idle';
    tunnelState.provider = null;
    tunnelState.url = null;
    tunnelState.error = null;
    tunnelState.startedAt = null;
  }
}

function checkCommandExists(cmd: string): Promise<string | null> {
  return new Promise((resolve) => {
    const checker = process.platform === 'win32' ? 'where' : 'which';
    const proc = spawn(checker, [cmd], { shell: false, stdio: ['ignore', 'pipe', 'ignore'] });
    let out = '';
    proc.stdout?.on('data', (chunk) => {
      out += String(chunk);
    });
    proc.on('error', () => resolve(null));
    proc.on('close', (code) => {
      if (code === 0) {
        const firstLine = out.split(/\r?\n/).find((l) => l.trim().length > 0)?.trim();
        resolve(firstLine || cmd);
      } else {
        resolve(null);
      }
    });
  });
}

function getCloudflaredAssetInfo(): { url: string; binaryName: string; isTgz: boolean } | null {
  const base = 'https://github.com/cloudflare/cloudflared/releases/latest/download';
  const { platform, arch } = process;
  if (platform === 'win32') {
    if (arch === 'x64') return { url: `${base}/cloudflared-windows-amd64.exe`, binaryName: 'cloudflared.exe', isTgz: false };
    if (arch === 'ia32') return { url: `${base}/cloudflared-windows-386.exe`, binaryName: 'cloudflared.exe', isTgz: false };
    return null;
  }
  if (platform === 'linux') {
    if (arch === 'x64') return { url: `${base}/cloudflared-linux-amd64`, binaryName: 'cloudflared', isTgz: false };
    if (arch === 'arm64') return { url: `${base}/cloudflared-linux-arm64`, binaryName: 'cloudflared', isTgz: false };
    if (arch === 'arm') return { url: `${base}/cloudflared-linux-arm`, binaryName: 'cloudflared', isTgz: false };
    return null;
  }
  if (platform === 'darwin') {
    if (arch === 'arm64') return { url: `${base}/cloudflared-darwin-arm64.tgz`, binaryName: 'cloudflared', isTgz: true };
    if (arch === 'x64') return { url: `${base}/cloudflared-darwin-amd64.tgz`, binaryName: 'cloudflared', isTgz: true };
    return null;
  }
  return null;
}

async function ensureCloudflaredBinary(opId: number): Promise<string> {
  const asset = getCloudflaredAssetInfo();
  const localBinName = process.platform === 'win32' ? 'cloudflared.exe' : 'cloudflared';
  const localBinPath = path.resolve(TOOLS_DIR, localBinName);

  if (fs.existsSync(localBinPath)) {
    return localBinPath;
  }

  const systemPath = await checkCommandExists('cloudflared');
  if (systemPath) {
    return systemPath;
  }

  if (!asset) {
    throw new Error(`Автоскачивание Cloudflare Tunnel не поддерживается для ${process.platform}/${process.arch}. Используйте резервный SSH-туннель.`);
  }

  tunnelState.status = 'downloading';
  if (!fs.existsSync(TOOLS_DIR)) {
    fs.mkdirSync(TOOLS_DIR, { recursive: true });
  }

  const response = await fetch(asset.url, {
    redirect: 'follow',
    signal: AbortSignal.timeout(90_000),
  });
  if (!response.ok) {
    throw new Error(`Не удалось скачать cloudflared (HTTP ${response.status}). Попробуйте резервный SSH-туннель.`);
  }
  const buf = Buffer.from(await response.arrayBuffer());
  if (opId !== tunnelOperationId) {
    throw new Error('Операция отменена');
  }

  if (asset.isTgz) {
    const tgzPath = path.resolve(TOOLS_DIR, 'cloudflared.tgz');
    fs.writeFileSync(tgzPath, buf);
    await new Promise<void>((resolve, reject) => {
      const tarProc = spawn('tar', ['-xzf', tgzPath, '-C', TOOLS_DIR], { shell: false });
      tarProc.on('error', reject);
      tarProc.on('close', (code) => (code === 0 ? resolve() : reject(new Error(`tar exited with ${code}`))));
    });
    try {
      fs.unlinkSync(tgzPath);
    } catch {
      // ignore
    }
  } else {
    const tmpBin = `${localBinPath}.tmp`;
    fs.writeFileSync(tmpBin, buf);
    fs.renameSync(tmpBin, localBinPath);
  }

  if (process.platform !== 'win32' && fs.existsSync(localBinPath)) {
    fs.chmodSync(localBinPath, 0o755);
  }

  return localBinPath;
}

async function startPublicTunnel(provider: TunnelProvider): Promise<void> {
  stopActiveTunnel(false);
  const opId = tunnelOperationId;

  tunnelState.provider = provider;
  tunnelState.url = null;
  tunnelState.error = null;
  tunnelState.startedAt = null;
  tunnelState.status = 'starting';

  try {
    let bin: string;
    let args: string[];

    if (provider === 'cloudflared') {
      bin = await ensureCloudflaredBinary(opId);
      if (opId !== tunnelOperationId) return;
      tunnelState.status = 'starting';
      args = [
        'tunnel',
        '--no-autoupdate',
        '--protocol',
        'http2',
        '--url',
        `http://127.0.0.1:${PORT}`,
      ];
    } else {
      const sshBin = await checkCommandExists('ssh');
      if (!sshBin) {
        throw new Error('OpenSSH (ssh) не найден в системе. Используйте Cloudflare Tunnel.');
      }
      bin = sshBin;
      args = [
        '-o',
        'StrictHostKeyChecking=no',
        '-o',
        process.platform === 'win32' ? 'UserKnownHostsFile=NUL' : 'UserKnownHostsFile=/dev/null',
        '-o',
        'ExitOnForwardFailure=yes',
        '-o',
        'ServerAliveInterval=30',
        '-R',
        `80:127.0.0.1:${PORT}`,
        'nokey@localhost.run',
      ];
    }

    if (opId !== tunnelOperationId) return;

    const proc = spawn(bin, args, {
      shell: false,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    tunnelChild = proc;

    let recentLogs = '';
    const urlPattern =
      provider === 'cloudflared'
        ? /https:\/\/[a-zA-Z0-9-]+\.trycloudflare\.com/
        : /https:\/\/[a-zA-Z0-9-]+\.(?:lhr\.life|localhost\.run)/;

    const handleChunk = (chunk: Buffer) => {
      if (opId !== tunnelOperationId) return;
      const clean = stripAnsi(chunk.toString('utf8'));
      recentLogs = (recentLogs + clean).slice(-3000);

      if (!tunnelState.url) {
        const match = clean.match(urlPattern);
        if (match && !match[0].includes('admin.localhost.run')) {
          tunnelState.url = match[0];
          tunnelState.status = 'running';
          tunnelState.error = null;
          tunnelState.startedAt = new Date().toISOString();
          if (tunnelStartTimeout) {
            clearTimeout(tunnelStartTimeout);
            tunnelStartTimeout = null;
          }
          console.log(`\n[Public Tunnel] Players can connect at: ${tunnelState.url}\n`);
        }
      }
    };

    proc.stdout?.on('data', handleChunk);
    proc.stderr?.on('data', handleChunk);

    tunnelStartTimeout = setTimeout(() => {
      if (opId !== tunnelOperationId) return;
      if (!tunnelState.url) {
        stopActiveTunnel(false);
        tunnelState.status = 'error';
        tunnelState.error =
          provider === 'cloudflared'
            ? 'Не удалось получить ссылку от Cloudflare за 35 сек. Попробуйте резервный SSH-туннель или проверьте интернет/брандмауэр.'
            : 'Не удалось получить ссылку от localhost.run за 35 сек. Попробуйте Cloudflare Tunnel.';
      }
    }, 35_000);

    proc.on('error', (err) => {
      if (opId !== tunnelOperationId) return;
      if (tunnelStartTimeout) {
        clearTimeout(tunnelStartTimeout);
        tunnelStartTimeout = null;
      }
      tunnelChild = null;
      tunnelState.status = 'error';
      tunnelState.url = null;
      tunnelState.error = `Ошибка запуска туннеля: ${err.message}`;
    });

    proc.on('close', (code) => {
      if (opId !== tunnelOperationId) return;
      if (tunnelStartTimeout) {
        clearTimeout(tunnelStartTimeout);
        tunnelStartTimeout = null;
      }
      tunnelChild = null;
      if (tunnelState.status !== 'idle') {
        const hadUrl = Boolean(tunnelState.url);
        tunnelState.url = null;
        tunnelState.status = 'error';
        const tailLine = recentLogs
          .split(/\r?\n/)
          .map((l) => l.trim())
          .filter(Boolean)
          .slice(-1)[0];
        tunnelState.error = hadUrl
          ? `Туннель закрылся (код ${code ?? 0}). Нажмите кнопку ниже, чтобы открыть новую ссылку.`
          : tailLine
          ? `Туннель завершился (код ${code ?? 0}): ${tailLine.slice(0, 140)}`
          : `Туннель завершился с кодом ${code ?? 0}.`;
      }
    });
  } catch (err) {
    if (opId !== tunnelOperationId) return;
    stopActiveTunnel(false);
    tunnelState.status = 'error';
    tunnelState.url = null;
    tunnelState.error = err instanceof Error ? err.message : 'Не удалось запустить туннель';
  }
}

app.get('/api/master/tunnel/status', authenticate, requireMaster, (_req, res) => {
  res.json(getTunnelSnapshot());
});

app.post('/api/master/tunnel/start', authenticate, requireMaster, (req, res) => {
  const rawProvider = req.body?.provider;
  const provider: TunnelProvider =
    rawProvider === 'localhostrun' ? 'localhostrun' : 'cloudflared';
  void startPublicTunnel(provider);
  res.json(getTunnelSnapshot());
});

app.post('/api/master/tunnel/stop', authenticate, requireMaster, (_req, res) => {
  stopActiveTunnel(true);
  res.json(getTunnelSnapshot());
});

// --- Built-in Encrypted Room Code Bridge (allows GitHub Pages players on 4G/VPN to join this Node server without open ports) ---
interface ServerBridgeSession {
  clientId: string;
  role: 'master' | 'player';
  playerId?: string;
  viewAsPlayerId?: string | null;
  authed: boolean;
  lastSeen: number;
}

const SNAPSHOT_MQTT_CHUNK_LIMIT = 20_000;
let bridgeBus: MultiRelaySignalingBus | null = null;
let bridgeOnline = false;
let bridgeSnapshotTimer: ReturnType<typeof setTimeout> | null = null;
let bridgeRepublishTimer: ReturnType<typeof setInterval> | null = null;
let bridgeLastSnapHash = '';
const bridgeSessions = new Map<string, ServerBridgeSession>();
const bridgeRpcCache = new Map<string, { ts: number; status: number; data: unknown }>();
const offlinePlayerHashCache = new Map<string, string>();
const processedActionSet = new Set<string>(db.processedActionIds ?? []);

function getPlayerOfflineCodeHash(p: StoredPlayer): string {
  const cacheKey = `${p.id}:${p.codeHash}`;
  const cached = offlinePlayerHashCache.get(cacheKey);
  if (cached) return cached;
  const plain = decryptAccessCode(p.encryptedCode);
  const salt = sha256Hex(`off:${db.lookupSalt}:${p.id}`).slice(0, 24);
  const computed = plain ? `${salt}:${sha256Hex(`${salt}:${plain}`)}` : p.codeHash;
  offlinePlayerHashCache.set(cacheKey, computed);
  return computed;
}

function buildPublicSnapshotFromServerDb(): PublicRoomSnapshot {
  return {
    v: 2,
    roomCode: db.roomCode!,
    updatedAt: Date.now(),
    categories: structuredClone(db.categories),
    effectsCatalog: structuredClone(db.effectsCatalog),
    boardHexes: structuredClone(db.boardHexes),
    discoveredHexKeysByPlayer: structuredClone(db.discoveredHexKeysByPlayer),
    ingredients: structuredClone(db.ingredients),
    masterRecipeFolders: structuredClone(db.masterRecipeFolders),
    potions: structuredClone(db.potions.filter((p) => p.playerId !== 'master')),
    players: db.players.map((p) => ({
      id: p.id,
      name: p.name,
      alchemistLevel: p.alchemistLevel,
      toxicityModifier: p.toxicityModifier,
      inventory: structuredClone(p.inventory),
      bagItems: structuredClone(p.bagItems ?? []),
      recipeBook: structuredClone(p.recipeBook ?? []),
      recipeFolders: structuredClone(p.recipeFolders ?? []),
      createdAt: p.createdAt,
      codeHash: getPlayerOfflineCodeHash(p),
    })),
    recentProcessedActionIds: Array.from(processedActionSet).slice(-300),
  };
}

function executeLoopbackApi(
  method: string,
  urlPath: string,
  body: unknown,
  authHeader?: string
): Promise<{ status: number; data: unknown }> {
  return new Promise((resolve) => {
    if (!urlPath.startsWith('/api/')) {
      resolve({ status: 404, data: { error: 'Not found' } });
      return;
    }
    const bodyText = body !== undefined && method !== 'GET' ? JSON.stringify(body) : undefined;
    const headers: Record<string, string> = {};
    if (bodyText !== undefined) {
      headers['Content-Type'] = 'application/json';
      headers['Content-Length'] = String(Buffer.byteLength(bodyText, 'utf8'));
    }
    if (authHeader) {
      headers['Authorization'] = authHeader;
    }
    const req = http.request(
      {
        hostname: '127.0.0.1',
        port: PORT,
        path: urlPath,
        method,
        headers,
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (c: Buffer) => chunks.push(c));
        res.on('end', () => {
          const text = Buffer.concat(chunks).toString('utf8');
          let parsed: unknown = null;
          try {
            parsed = text ? JSON.parse(text) : {};
          } catch {
            parsed = { raw: text };
          }
          resolve({ status: res.statusCode ?? 200, data: parsed });
        });
      }
    );
    req.on('error', () => {
      resolve({ status: 500, data: { error: 'Внутренняя ошибка сервера' } });
    });
    req.setTimeout(12_000, () => {
      req.destroy();
      resolve({ status: 504, data: { error: 'Таймаут обработки запроса' } });
    });
    if (bodyText !== undefined) req.write(bodyText);
    req.end();
  });
}

async function publishBridgeEncrypted(topic: string, data: unknown): Promise<void> {
  if (!bridgeBus || !db.roomCode) return;
  const envStr = await encodeEncryptedEnvelopeString(db.roomCode, data);
  if (!bridgeBus) return;
  for (const frame of splitMqttLargeText(envStr)) {
    bridgeBus.publishRaw(topic, frame, false);
  }
}

async function publishBridgeSnapshotNow(targetRelayName?: string): Promise<void> {
  if (!bridgeBus || !bridgeBus.isOnline() || !db.roomCode) return;
  const snap = buildPublicSnapshotFromServerDb();
  const { enc, payload } = await encodePayloadForRelay(db.roomCode, snap);
  if (!bridgeBus || !bridgeBus.isOnline() || !db.roomCode) return;

  const hash = sha256Hex(payload).slice(0, 16);
  if (!targetRelayName && hash === bridgeLastSnapHash) return;
  bridgeLastSnapHash = hash;

  const topicBase = getRoomTopicBase(db.roomCode);
  const total = Math.max(1, Math.ceil(payload.length / SNAPSHOT_MQTT_CHUNK_LIMIT));
  const sendFn = (topic: string, data: string, retain: boolean) => {
    if (!bridgeBus) return;
    if (targetRelayName) bridgeBus.publishRawToRelay(targetRelayName, topic, data, retain);
    else bridgeBus.publishRaw(topic, data, retain);
  };

  for (let idx = 0; idx < total; idx++) {
    const part = payload.slice(idx * SNAPSHOT_MQTT_CHUNK_LIMIT, (idx + 1) * SNAPSHOT_MQTT_CHUNK_LIMIT);
    sendFn(`${topicBase}/snap/c/${idx}`, JSON.stringify({ hash, idx, part }), true);
  }
  sendFn(
    `${topicBase}/snap/meta`,
    JSON.stringify({ v: 2, ts: snap.updatedAt, total, hash, enc }),
    true
  );
}

function scheduleBridgeSnapshotPublish(delayMs = 450): void {
  if (bridgeSnapshotTimer) clearTimeout(bridgeSnapshotTimer);
  bridgeSnapshotTimer = setTimeout(() => {
    bridgeSnapshotTimer = null;
    void publishBridgeSnapshotNow();
  }, delayMs);
}

async function applyBridgeOfflineAction(action: OfflinePlayerAction): Promise<boolean> {
  if (!action || typeof action.actionId !== 'string' || typeof action.playerId !== 'string') {
    return false;
  }
  if (processedActionSet.has(action.actionId)) return false;
  const player = db.players.find((p) => p.id === action.playerId);
  if (!player) return false;
  const allowed =
    action.path === '/api/potions/brew' ||
    action.path.startsWith('/api/potions/') ||
    action.path.startsWith('/api/recipes');
  if (!allowed) return false;

  const tok = signToken({ role: 'player', playerId: player.id, exp: Date.now() + 60_000 });
  const res = await executeLoopbackApi(action.method, action.path, action.body, `Bearer ${tok}`);
  processedActionSet.add(action.actionId);
  db.processedActionIds = Array.from(processedActionSet).slice(-400);
  saveDb(db);
  return res.status >= 200 && res.status < 300;
}

function stopServerRoomBridge(): void {
  onBridgeBroadcastHook = null;
  if (bridgeSnapshotTimer) {
    clearTimeout(bridgeSnapshotTimer);
    bridgeSnapshotTimer = null;
  }
  if (bridgeRepublishTimer) {
    clearInterval(bridgeRepublishTimer);
    bridgeRepublishTimer = null;
  }
  if (bridgeBus) {
    bridgeBus.close();
    bridgeBus = null;
  }
  bridgeOnline = false;
  bridgeSessions.clear();
  bridgeRpcCache.clear();
}

function startServerRoomBridge(): void {
  stopServerRoomBridge();
  const roomCode = normalizeRoomCode(db.roomCode || generateRelayRoomCode());
  db.roomCode = roomCode;
  bridgeLastSnapHash = '';

  const topicBase = getRoomTopicBase(roomCode);
  const toHostTopic = `${topicBase}/to-host`;
  const inboxWildcard = `${topicBase}/inbox/#`;
  const rpcReqWildcard = `${topicBase}/rpc/req/#`;

  const handleRpc = async (clientId: string, fullText: string) => {
    const rpc = await decodeEncryptedEnvelopeString<{
      type?: string;
      reqId?: string;
      method?: string;
      path?: string;
      body?: unknown;
      authHeader?: string;
      token?: string;
      viewAsPlayerId?: string | null;
      action?: OfflinePlayerAction;
    }>(roomCode, fullText);
    if (!rpc || typeof rpc !== 'object' || !bridgeBus) return;
    const resTopic = `${topicBase}/rpc/res/${clientId}`;
    const stateTopic = `${topicBase}/state/${clientId}`;

    if (rpc.type === 'auth' && typeof rpc.token === 'string') {
      const payload = verifyToken(rpc.token);
      if (!payload || (payload.role === 'player' && !db.players.some((p) => p.id === payload.playerId))) {
        await publishBridgeEncrypted(stateTopic, { type: 'auth_error' });
        return;
      }
      const viewAs = payload.role === 'master' ? (rpc.viewAsPlayerId ?? null) : payload.playerId;
      bridgeSessions.set(clientId, {
        clientId,
        role: payload.role,
        playerId: payload.playerId,
        viewAsPlayerId: payload.role === 'master' ? (rpc.viewAsPlayerId ?? null) : null,
        authed: true,
        lastSeen: Date.now(),
      });
      const state = buildStateForViewer(payload.role, viewAs);
      await publishBridgeEncrypted(stateTopic, { type: 'state', state });
      await publishBridgeEncrypted(stateTopic, {
        type: 'snapshot',
        snapshot: buildPublicSnapshotFromServerDb(),
      });
      return;
    }

    if (rpc.type === 'offline_action' && rpc.action) {
      const changed = await applyBridgeOfflineAction(rpc.action);
      if (changed) scheduleBridgeSnapshotPublish(250);
      await publishBridgeEncrypted(resTopic, {
        type: 'offline_action_ack',
        actionId: rpc.action.actionId,
      });
      return;
    }

    if (rpc.type === 'api' && rpc.reqId && rpc.method && rpc.path) {
      const existing = bridgeSessions.get(clientId);
      if (existing) existing.lastSeen = Date.now();

      const cached = bridgeRpcCache.get(rpc.reqId);
      if (cached && Date.now() - cached.ts < 30_000) {
        await publishBridgeEncrypted(resTopic, {
          type: 'api_res',
          reqId: rpc.reqId,
          status: cached.status,
          data: cached.data,
        });
        return;
      }

      const apiRes = await executeLoopbackApi(rpc.method, rpc.path, rpc.body, rpc.authHeader);
      bridgeRpcCache.set(rpc.reqId, { ts: Date.now(), status: apiRes.status, data: apiRes.data });
      if (bridgeRpcCache.size > 200) {
        const cutoff = Date.now() - 30_000;
        for (const [k, v] of bridgeRpcCache.entries()) {
          if (v.ts < cutoff) bridgeRpcCache.delete(k);
        }
      }

      if (rpc.path === '/api/auth/login' && apiRes.status === 200) {
        const d = apiRes.data as { role?: 'master' | 'player'; playerId?: string; token?: string };
        if (d?.token) {
          bridgeSessions.set(clientId, {
            clientId,
            role: d.role === 'master' ? 'master' : 'player',
            playerId: d.playerId,
            authed: true,
            lastSeen: Date.now(),
          });
          await publishBridgeEncrypted(stateTopic, {
            type: 'snapshot',
            snapshot: buildPublicSnapshotFromServerDb(),
          });
        }
      }

      await publishBridgeEncrypted(resTopic, {
        type: 'api_res',
        reqId: rpc.reqId,
        status: apiRes.status,
        data: apiRes.data,
      });
    }
  };

  const rpcAssembler = createMqttTextAssembler((topic, fullText) => {
    const prefix = `${topicBase}/rpc/req/`;
    if (!topic.startsWith(prefix)) return;
    const clientId = topic.slice(prefix.length);
    if (clientId) void handleRpc(clientId, fullText);
  });

  bridgeBus = new MultiRelaySignalingBus(
    [toHostTopic, inboxWildcard, rpcReqWildcard],
    (msg: SignalingEnvelope) => {
      if (!bridgeBus) return;
      if (msg.kind === 'ping' && msg.from) {
        bridgeBus.publish(`${topicBase}/to-client/${msg.from}`, { kind: 'pong', from: 'host' });
      } else if (msg.kind === 'player_action' && msg.action) {
        void applyBridgeOfflineAction(msg.action as OfflinePlayerAction).then((changed) => {
          if (changed) scheduleBridgeSnapshotPublish(250);
        });
      }
    },
    (online) => {
      bridgeOnline = online;
    },
    (topic, rawPayload) => {
      if (topic.startsWith(`${topicBase}/rpc/req/`)) {
        rpcAssembler(topic, rawPayload);
        return;
      }
      if (topic.startsWith(`${topicBase}/inbox/`)) {
        try {
          const parsed = JSON.parse(rawPayload) as { actions?: OfflinePlayerAction[] };
          if (Array.isArray(parsed?.actions)) {
            void Promise.all(parsed.actions.map((a) => applyBridgeOfflineAction(a))).then(
              (results) => {
                if (results.some(Boolean)) scheduleBridgeSnapshotPublish(250);
              }
            );
          }
        } catch {
          // ignore
        }
      }
    },
    {
      wsFactory: (url, proto) =>
        new WebSocket(url, proto) as unknown as globalThis.WebSocket,
      onRelayReady: (relayName) => {
        bridgeOnline = true;
        void publishBridgeSnapshotNow(relayName);
      },
    }
  );

  onBridgeBroadcastHook = () => {
    const cutoff = Date.now() - 2 * 3600_000;
    for (const [cid, s] of bridgeSessions.entries()) {
      if (s.lastSeen < cutoff) {
        bridgeSessions.delete(cid);
        continue;
      }
      if (!s.authed) continue;
      const targetId = s.role === 'master' ? (s.viewAsPlayerId ?? null) : s.playerId;
      const state = buildStateForViewer(s.role, targetId);
      void publishBridgeEncrypted(`${topicBase}/state/${cid}`, { type: 'state', state });
    }
    scheduleBridgeSnapshotPublish(450);
  };

  bridgeRepublishTimer = setInterval(() => {
    if (bridgeOnline) {
      bridgeLastSnapHash = '';
      void publishBridgeSnapshotNow();
    }
  }, 4 * 60_000);

  console.log(`  Room Code (for GitHub Pages / remote players): ${roomCode}`);
}

app.get('/api/master/room-bridge', authenticate, requireMaster, (_req, res) => {
  const cutoff = Date.now() - 15 * 60_000;
  const activeIds = new Set<string>();
  for (const s of bridgeSessions.values()) {
    if (s.authed && s.lastSeen >= cutoff && s.playerId) activeIds.add(s.playerId);
  }
  res.json({
    roomCode: db.roomCode || '',
    online: bridgeOnline,
    connectedPlayers: activeIds.size,
  });
});

app.post('/api/master/room-bridge/regenerate', authenticate, requireMaster, (_req, res) => {
  db.roomCode = generateRelayRoomCode();
  saveDb(db);
  startServerRoomBridge();
  res.json({ roomCode: db.roomCode, online: bridgeOnline });
});

// --- HTTP + WebSocket Server ---
const httpServer = http.createServer(app);
const wss = new WebSocketServer({ noServer: true });

httpServer.on('upgrade', (req, socket, head) => {
  const pathname = (req.url || '').split('?')[0];
  if (pathname === '/ws') {
    wss.handleUpgrade(req, socket, head, (ws) => {
      wss.emit('connection', ws, req);
    });
  }
});

wss.on('connection', (ws) => {
  const client: AuthedSocket = { ws, role: 'player', playerId: undefined, viewAsPlayerId: null };
  let authed = false;

  ws.on('message', (raw) => {
    try {
      const msg = JSON.parse(String(raw)) as {
        type?: string;
        token?: string;
        viewAsPlayerId?: string | null;
      };
      if (msg.type === 'auth' && typeof msg.token === 'string') {
        const payload = verifyToken(msg.token);
        if (!payload) {
          ws.send(JSON.stringify({ type: 'auth_error' }));
          return;
        }
        client.role = payload.role;
        client.playerId = payload.playerId;
        client.viewAsPlayerId =
          payload.role === 'master' ? (msg.viewAsPlayerId ?? null) : null;
        if (!authed) {
          authed = true;
          sockets.add(client);
        }
        const state = buildStateForViewer(
          client.role,
          client.role === 'master' ? client.viewAsPlayerId : client.playerId
        );
        ws.send(JSON.stringify({ type: 'state', state }));
      }
    } catch {
      // ignore
    }
  });

  ws.on('close', () => {
    sockets.delete(client);
  });
});

async function startServer() {
  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr:
          process.env.DISABLE_HMR === 'true'
            ? false
            : { server: httpServer, path: '/vite-hmr' },
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.resolve(distDir, 'index.html'));
    });
  }

  httpServer.on('error', (err: NodeJS.ErrnoException) => {
    if (err.code === 'EADDRINUSE') {
      console.error(`\n[ERROR] Port ${PORT} is already in use! Close the other server or run with PORT=3001.\n`);
    } else {
      console.error('\n[ERROR] Server failed to start:', err);
    }
    process.exit(1);
  });

  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(`\nAlchemy Master Server running!`);
    console.log(`  Local:   http://localhost:${PORT}`);
    const nets = os.networkInterfaces();
    for (const ifaceList of Object.values(nets)) {
      for (const net of ifaceList ?? []) {
        if (net.family === 'IPv4' && !net.internal) {
          console.log(`  Network: http://${net.address}:${PORT}`);
        }
      }
    }
    console.log(`  Data DB: ${DB_PATH}`);
    startServerRoomBridge();
    console.log('');
    if (process.env.AUTO_TUNNEL === 'true' || process.argv.includes('--tunnel')) {
      void startPublicTunnel('cloudflared');
    }
  });
}

function handleShutdownSignal(): void {
  stopServerRoomBridge();
  stopActiveTunnel(true);
  process.exit(0);
}
process.on('SIGINT', handleShutdownSignal);
process.on('SIGTERM', handleShutdownSignal);
process.on('uncaughtException', (err) => {
  console.error('[uncaughtException]', err?.message || err);
});
process.on('unhandledRejection', (reason) => {
  console.error('[unhandledRejection]', reason);
});

startServer();
