import {
  DEFAULT_CATEGORIES,
  EFFECT_COLORS,
  EFFECT_SYMBOLS,
  getCategoryStyle,
  INITIAL_BOARD_HEXES,
} from '../constants/alchemyDefaults.ts';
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
} from '../types/alchemy.ts';
import {
  buildHexCell,
  computeChainState,
  directionBetweenVertices,
  evaluateActiveHexes,
  makeVertex,
  patternFromDirs,
  validatePatternPlacement,
} from '../utils/hexGrid.ts';

import { formatEffectText } from '../utils/effectFormat.ts';
import {
  buildPotionOutcomeSignature,
  buildRecipeSignature,
  evaluateRecipeOutcome,
  findDuplicateRecipe,
  isRecipeRevealed,
  resolveKnownPotionTitle,
  sanitizePotionForViewer,
  sanitizeRecipeForViewer as sanitizeRecipeViewerShared,
} from '../utils/recipeEval.ts';
import { sha256Hex } from '../utils/relayCrypto.ts';

export { sha256Hex };

export interface StoredPlayer extends PlayerSummary {
  codeHash: string;
  plainCode: string;
}

export interface LocalAlchemyDatabase {
  masterCodeHash: string | null;
  categories: CustomCategoryDefinition[];
  effectsCatalog: Record<string, CustomEffectDefinition>;
  boardHexes: Record<string, BoardHexEntry>;
  discoveredHexKeys: string[];
  discoveredHexKeysByPlayer: Record<string, string[]>;
  ingredients: IngredientDefinition[];
  players: StoredPlayer[];
  masterRecipeBook: SavedRecipePreset[];
  masterRecipeFolders: RecipeFolder[];
  potions: BrewedPotion[];
}

export interface PublicRoomSnapshot {
  v: 2;
  roomCode: string;
  updatedAt: number;
  categories: CustomCategoryDefinition[];
  effectsCatalog: Record<string, CustomEffectDefinition>;
  boardHexes: Record<string, BoardHexEntry>;
  discoveredHexKeysByPlayer: Record<string, string[]>;
  ingredients: IngredientDefinition[];
  masterRecipeFolders: RecipeFolder[];
  potions: BrewedPotion[];
  players: Array<Omit<StoredPlayer, 'plainCode'>>;
  recentProcessedActionIds?: string[];
}

export interface OfflinePlayerAction {
  actionId: string;
  playerId: string;
  method: string;
  path: string;
  body?: unknown;
  createdAt: number;
}

export interface LocalSessionInfo {
  role: 'master' | 'player';
  playerId?: string;
  exp: number;
}

const DB_STORAGE_KEY = 'alchemy_crucible_p2p_db_v1';
const SESSIONS_STORAGE_KEY = 'alchemy_crucible_p2p_sessions_v1';
const ROOM_CODE_STORAGE_KEY = 'alchemy_crucible_p2p_room_code_v1';
const PROCESSED_ACTIONS_KEY = 'alchemy_crucible_processed_actions_v1';

function safeRandomHex(bytesLen: number): string {
  if (typeof globalThis.crypto !== 'undefined' && globalThis.crypto.getRandomValues) {
    const arr = new Uint8Array(bytesLen);
    globalThis.crypto.getRandomValues(arr);
    return Array.from(arr, (b) => b.toString(16).padStart(2, '0')).join('');
  }
  let out = '';
  for (let i = 0; i < bytesLen * 2; i++) {
    out += Math.floor(Math.random() * 16).toString(16);
  }
  return out;
}

function safeId(prefix?: string): string {
  const raw =
    typeof globalThis.crypto !== 'undefined' && typeof globalThis.crypto.randomUUID === 'function'
      ? globalThis.crypto.randomUUID()
      : `${safeRandomHex(4)}-${safeRandomHex(2)}-${safeRandomHex(2)}-${safeRandomHex(2)}-${safeRandomHex(6)}`;
  return prefix ? `${prefix}_${raw.slice(0, 8)}` : raw;
}

function hashSecret(secret: string): string {
  const salt = safeRandomHex(12);
  return `${salt}:${sha256Hex(`${salt}:${secret}`)}`;
}

function verifySecret(secret: string, storedHash: string): boolean {
  const parts = storedHash.split(':');
  if (parts.length !== 2) return false;
  const [salt, hex] = parts;
  return sha256Hex(`${salt}:${secret}`) === hex;
}

function generateRoomCode(): string {
  const consonants = 'BCDFGHJKLMNPQRSTVWXZ';
  const digits = '23456789';
  const b = safeRandomHex(6);
  const c1 = consonants[parseInt(b.slice(0, 2), 16) % consonants.length];
  const d1 = digits[parseInt(b.slice(2, 4), 16) % digits.length];
  const c2 = consonants[parseInt(b.slice(4, 6), 16) % consonants.length];
  const d2 = digits[parseInt(b.slice(6, 8), 16) % digits.length];
  const c3 = consonants[parseInt(b.slice(8, 10), 16) % consonants.length];
  const d3 = digits[parseInt(b.slice(10, 12), 16) % digits.length];
  return `${c1}${d1}${c2}-${d2}${c3}${d3}`;
}

function generatePlayerCode(): string {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const hex = safeRandomHex(6);
  let suffix = '';
  for (let i = 0; i < 6; i++) {
    suffix += alphabet[parseInt(hex.slice(i * 2, i * 2 + 2), 16) % alphabet.length];
  }
  return `ALC-${suffix}`;
}

function isValidImageDataUrl(val: unknown): val is string {
  if (typeof val !== 'string') return false;
  if (val.length === 0 || val.length > 350_000) return false;
  return /^data:image\/(png|jpeg|webp|gif);base64,[A-Za-z0-9+/=]+$/.test(val);
}

function createFreshDb(): LocalAlchemyDatabase {
  return {
    masterCodeHash: null,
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
  };
}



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
    if (kind === 'wavy' && !isHexEdge) continue;
    segments.push({
      id: typeof s.id === 'string' && s.id ? s.id : safeId('seg'),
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
      id: typeof r.id === 'string' && r.id ? r.id : safeId('benz'),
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

export class LocalHostEngine {
  private db: LocalAlchemyDatabase;
  private sessions: Record<string, LocalSessionInfo> = {};
  private listeners = new Set<() => void>();
  private dbStorageKey: string;
  private sessionsStorageKey: string;
  private isEphemeralOffline: boolean;
  private processedActionIds = new Set<string>();

  constructor(opts?: { dbStorageKey?: string; sessionsStorageKey?: string; isOffline?: boolean }) {
    this.dbStorageKey = opts?.dbStorageKey ?? DB_STORAGE_KEY;
    this.sessionsStorageKey = opts?.sessionsStorageKey ?? SESSIONS_STORAGE_KEY;
    this.isEphemeralOffline = Boolean(opts?.isOffline);
    this.db = this.loadDb();
    this.sessions = this.loadSessions();
    if (!this.isEphemeralOffline) {
      try {
        const raw = localStorage.getItem(PROCESSED_ACTIONS_KEY);
        if (raw) {
          const arr = JSON.parse(raw) as string[];
          if (Array.isArray(arr)) {
            for (const id of arr.slice(-500)) this.processedActionIds.add(id);
          }
        }
      } catch {
        // ignore
      }
    }
  }

  private loadDb(): LocalAlchemyDatabase {
    try {
      const raw = localStorage.getItem(this.dbStorageKey);
      if (raw) {
        const parsed = JSON.parse(raw) as Partial<LocalAlchemyDatabase>;
        if (parsed && parsed.boardHexes && parsed.ingredients && parsed.players) {
          const players = (parsed.players ?? []).map((p) => ({
            ...p,
            bagItems: Array.isArray(p.bagItems) ? p.bagItems : [],
            recipeFolders: Array.isArray(p.recipeFolders) ? p.recipeFolders : [],
            recipeBook: Array.isArray(p.recipeBook) ? p.recipeBook : [],
            inventory: p.inventory ?? {},
            codeHash: p.codeHash || hashSecret(p.plainCode || generatePlayerCode()),
            plainCode: p.plainCode || p.accessCode || '',
          }));
          return {
            masterCodeHash: parsed.masterCodeHash ?? null,
            categories:
              Array.isArray(parsed.categories) && parsed.categories.length > 0
                ? parsed.categories
                : structuredClone(DEFAULT_CATEGORIES),
            effectsCatalog: parsed.effectsCatalog ?? {},
            boardHexes: parsed.boardHexes,
            discoveredHexKeys: parsed.discoveredHexKeys ?? [],
            discoveredHexKeysByPlayer: parsed.discoveredHexKeysByPlayer ?? {},
            ingredients: parsed.ingredients.map((ing) => ({
              ...ing,
              pattern: ing.pattern ?? patternFromDirs(ing.dirs ?? [0, 1]),
            })),
            players,
            masterRecipeBook: parsed.masterRecipeBook ?? [],
            masterRecipeFolders: parsed.masterRecipeFolders ?? [],
            potions: parsed.potions ?? [],
          };
        }
      }
    } catch {
      // ignore corrupt storage
    }
    const fresh = createFreshDb();
    this.persistDb(fresh);
    return fresh;
  }

  private persistDb(data: LocalAlchemyDatabase = this.db): void {
    try {
      localStorage.setItem(this.dbStorageKey, JSON.stringify(data));
    } catch {
      // ignore quota errors
    }
  }

  private loadSessions(): Record<string, LocalSessionInfo> {
    try {
      const raw = localStorage.getItem(this.sessionsStorageKey);
      if (!raw) return {};
      const parsed = JSON.parse(raw) as Record<string, LocalSessionInfo>;
      const now = Date.now();
      const valid: Record<string, LocalSessionInfo> = {};
      for (const [tok, s] of Object.entries(parsed)) {
        if (s && typeof s.exp === 'number' && s.exp > now) {
          valid[tok] = s;
        }
      }
      return valid;
    } catch {
      return {};
    }
  }

  private persistSessions(): void {
    try {
      localStorage.setItem(this.sessionsStorageKey, JSON.stringify(this.sessions));
    } catch {
      // ignore
    }
  }

  private notify(): void {
    this.persistDb();
    for (const cb of this.listeners) {
      cb();
    }
  }

  public subscribe(cb: () => void): () => void {
    this.listeners.add(cb);
    return () => {
      this.listeners.delete(cb);
    };
  }

  public exportPublicRoomSnapshot(): PublicRoomSnapshot {
    return {
      v: 2,
      roomCode: this.getRoomCode(),
      updatedAt: Date.now(),
      categories: structuredClone(this.db.categories),
      effectsCatalog: structuredClone(this.db.effectsCatalog),
      boardHexes: structuredClone(this.db.boardHexes),
      discoveredHexKeysByPlayer: structuredClone(this.db.discoveredHexKeysByPlayer),
      ingredients: structuredClone(this.db.ingredients),
      masterRecipeFolders: structuredClone(this.db.masterRecipeFolders),
      potions: structuredClone(this.db.potions.filter((p) => p.playerId !== 'master')),
      players: this.db.players.map((p) => ({
        id: p.id,
        name: p.name,
        alchemistLevel: p.alchemistLevel,
        toxicityModifier: p.toxicityModifier,
        inventory: structuredClone(p.inventory),
        bagItems: structuredClone(p.bagItems ?? []),
        recipeBook: structuredClone(p.recipeBook ?? []),
        recipeFolders: structuredClone(p.recipeFolders ?? []),
        createdAt: p.createdAt,
        codeHash: p.codeHash,
      })),
      recentProcessedActionIds: Array.from(this.processedActionIds).slice(-300),
    };
  }

  public applyPublicRoomSnapshot(snapshot: PublicRoomSnapshot): void {
    this.db = {
      masterCodeHash: null,
      categories:
        Array.isArray(snapshot.categories) && snapshot.categories.length > 0
          ? structuredClone(snapshot.categories)
          : structuredClone(DEFAULT_CATEGORIES),
      effectsCatalog: structuredClone(snapshot.effectsCatalog ?? {}),
      boardHexes: structuredClone(snapshot.boardHexes ?? {}),
      discoveredHexKeys: [],
      discoveredHexKeysByPlayer: structuredClone(snapshot.discoveredHexKeysByPlayer ?? {}),
      ingredients: structuredClone(snapshot.ingredients ?? []).map((ing) => ({
        ...ing,
        pattern: ing.pattern ?? patternFromDirs(ing.dirs ?? [0, 1]),
      })),
      players: (snapshot.players ?? []).map((p) => ({
        ...structuredClone(p),
        plainCode: '',
      })),
      masterRecipeBook: [],
      masterRecipeFolders: structuredClone(snapshot.masterRecipeFolders ?? []),
      potions: structuredClone(snapshot.potions ?? []),
    };
    this.notify();
  }

  public applyIncomingOfflinePlayerAction(action: OfflinePlayerAction): boolean {
    if (!action || typeof action.actionId !== 'string' || typeof action.playerId !== 'string') {
      return false;
    }
    if (this.processedActionIds.has(action.actionId)) return false;
    const player = this.db.players.find((p) => p.id === action.playerId);
    if (!player) return false;
    // Allowed player gameplay mutations only
    const allowed =
      action.path === '/api/potions/brew' ||
      action.path.startsWith('/api/potions/') ||
      action.path.startsWith('/api/recipes');
    if (!allowed) return false;

    const fakeToken = this.issueToken('player', player.id);
    try {
      const res = this.handleRequest(action.method, action.path, action.body, `Bearer ${fakeToken}`);
      delete this.sessions[fakeToken];
      this.persistSessions();
      this.processedActionIds.add(action.actionId);
      try {
        const recent = Array.from(this.processedActionIds).slice(-500);
        localStorage.setItem(PROCESSED_ACTIONS_KEY, JSON.stringify(recent));
      } catch {
        // ignore
      }
      return res.status >= 200 && res.status < 300;
    } catch {
      delete this.sessions[fakeToken];
      return false;
    }
  }

  public getRoomCode(): string {
    try {
      const existing = localStorage.getItem(ROOM_CODE_STORAGE_KEY);
      if (existing && /^[A-Z0-9-]{4,16}$/.test(existing)) return existing;
    } catch {
      // ignore
    }
    const created = generateRoomCode();
    try {
      localStorage.setItem(ROOM_CODE_STORAGE_KEY, created);
    } catch {
      // ignore
    }
    return created;
  }

  public regenerateRoomCode(): string {
    const next = generateRoomCode();
    try {
      localStorage.setItem(ROOM_CODE_STORAGE_KEY, next);
    } catch {
      // ignore
    }
    return next;
  }

  public setRoomCode(code: string): string {
    const cleaned = code.trim().toUpperCase().replace(/[^A-Z0-9-]/g, '').slice(0, 16);
    if (cleaned.length < 4) return this.getRoomCode();
    try {
      localStorage.setItem(ROOM_CODE_STORAGE_KEY, cleaned);
    } catch {
      // ignore
    }
    return cleaned;
  }

  public verifyToken(token: string): LocalSessionInfo | null {
    const s = this.sessions[token];
    if (!s || s.exp < Date.now()) return null;
    if (s.role === 'player' && !this.db.players.some((p) => p.id === s.playerId)) {
      return null;
    }
    return s;
  }

  private issueToken(role: 'master' | 'player', playerId?: string): string {
    const token = `p2p_${safeRandomHex(24)}`;
    this.sessions[token] = {
      role,
      playerId,
      exp: Date.now() + 14 * 24 * 60 * 60 * 1000,
    };
    this.persistSessions();
    return token;
  }

  private getPlayerDiscoveredKeys(playerId: string | undefined | null): string[] {
    if (!playerId) return [];
    return this.db.discoveredHexKeysByPlayer[playerId] ?? [];
  }

  private sanitizeRecipeForViewer(
    rec: SavedRecipePreset,
    includeSecrets: boolean,
    player?: Pick<StoredPlayer, 'alchemistLevel' | 'toxicityModifier'>
  ): SavedRecipePreset {
    return sanitizeRecipeViewerShared(rec, includeSecrets, {
      potions: this.db.potions,
      boardHexes: this.db.boardHexes,
      effectsCatalog: this.db.effectsCatalog,
      ingredients: this.db.ingredients,
      categories: this.db.categories,
      alchemistLevel: player?.alchemistLevel,
      toxicityModifier: player?.toxicityModifier,
    });
  }

  private toPlayerSummary(p: StoredPlayer, includeMasterFields: boolean): PlayerSummary {
    const summary: PlayerSummary = {
      id: p.id,
      name: p.name,
      alchemistLevel: p.alchemistLevel,
      toxicityModifier: p.toxicityModifier,
      inventory: { ...p.inventory },
      bagItems: [...(p.bagItems ?? [])],
      recipeBook: p.recipeBook.map((r) =>
        this.sanitizeRecipeForViewer(r, includeMasterFields, p)
      ),
      recipeFolders: [...(p.recipeFolders ?? [])],
      createdAt: p.createdAt,
    };
    if (includeMasterFields) {
      summary.accessCode = p.plainCode;
    }
    return summary;
  }

  private sanitizePotion(
    p: BrewedPotion,
    includeSecrets: boolean,
    matchedRecipe?: SavedRecipePreset
  ): PublicBrewedPotion {
    return sanitizePotionForViewer(p, includeSecrets, {
      effectsCatalog: this.db.effectsCatalog,
      boardHexes: this.db.boardHexes,
      ingredients: this.db.ingredients,
      matchedRecipe,
    });
  }

  public buildStateForViewer(
    role: 'master' | 'player',
    playerId?: string | null
  ): ClientGameState {
    if (role === 'master') {
      const activePlayer = playerId ? this.db.players.find((p) => p.id === playerId) ?? null : null;
      const discoveredForActive = activePlayer ? this.getPlayerDiscoveredKeys(activePlayer.id) : [];
      return {
        role: 'master',
        player: activePlayer ? this.toPlayerSummary(activePlayer, true) : null,
        allPlayers: this.db.players.map((p) => this.toPlayerSummary(p, true)),
        categories: structuredClone(this.db.categories),
        masterRecipeBook: structuredClone(this.db.masterRecipeBook),
        masterRecipeFolders: structuredClone(this.db.masterRecipeFolders),
        boardHexes: structuredClone(this.db.boardHexes),
        discoveredHexKeys: [...discoveredForActive],
        discoveredHexKeysByPlayer: structuredClone(this.db.discoveredHexKeysByPlayer),
        effectsCatalog: structuredClone(this.db.effectsCatalog),
        ingredients: structuredClone(this.db.ingredients),
        potions: this.db.potions.map((pot) => this.sanitizePotion(pot, true)),
      };
    }

    const player = this.db.players.find((p) => p.id === playerId) ?? null;
    const playerDiscovered = this.getPlayerDiscoveredKeys(player?.id);
    const discoveredSet = new Set(playerDiscovered);
    const visibleBoard: Record<string, BoardHexEntry> = {};
    const visibleEffects: Record<string, CustomEffectDefinition> = {};

    for (const [k, entry] of Object.entries(this.db.boardHexes)) {
      const isDiscovered = discoveredSet.has(k);
      const isVisibleSolvent = entry.kind === 'solvent' && entry.visibleToPlayers !== false;
      if (isDiscovered || isVisibleSolvent) {
        visibleBoard[k] = structuredClone(entry);
        if (entry.kind === 'effect' && entry.effectId && this.db.effectsCatalog[entry.effectId]) {
          visibleEffects[entry.effectId] = structuredClone(this.db.effectsCatalog[entry.effectId]);
        }
      }
    }

    const playerPotions = player
      ? this.db.potions
          .filter((pot) => pot.playerId === player.id)
          .map((pot) => {
            const matchedRecipe = findDuplicateRecipe(
              player.recipeBook,
              pot.startSolventHexKey,
              pot.steps
            );
            return this.sanitizePotion(pot, false, matchedRecipe);
          })
      : [];

    return {
      role: 'player',
      player: player ? this.toPlayerSummary(player, false) : null,
      allPlayers: [],
      categories: structuredClone(this.db.categories),
      masterRecipeBook: [],
      masterRecipeFolders: [],
      boardHexes: visibleBoard,
      discoveredHexKeys: [...playerDiscovered],
      effectsCatalog: visibleEffects,
      ingredients: structuredClone(this.db.ingredients),
      potions: playerPotions,
    };
  }

  private resolveTargetPlayer(
    auth: LocalSessionInfo,
    body: Record<string, unknown>,
    query: URLSearchParams
  ): StoredPlayer | null {
    if (auth.role === 'player') {
      return this.db.players.find((p) => p.id === auth.playerId) ?? null;
    }
    const targetId =
      typeof body?.playerId === 'string'
        ? body.playerId
        : query.get('playerId');
    if (!targetId) return null;
    return this.db.players.find((p) => p.id === targetId) ?? null;
  }

  public handleRequest(
    methodRaw: string,
    fullPath: string,
    rawBody: unknown,
    authHeader?: string
  ): { status: number; data: unknown } {
    const method = methodRaw.toUpperCase();
    const [pathname, searchStr] = fullPath.split('?');
    const query = new URLSearchParams(searchStr || '');
    const body = (rawBody && typeof rawBody === 'object' ? rawBody : {}) as Record<string, unknown>;

    // Public routes
    if (method === 'GET' && pathname === '/api/health') {
      return { status: 200, data: { ok: true, mode: 'p2p' } };
    }

    if (method === 'GET' && pathname === '/api/auth/status') {
      return { status: 200, data: { needsMasterSetup: !this.db.masterCodeHash } };
    }

    if (method === 'POST' && pathname === '/api/auth/claim-master') {
      if (this.db.masterCodeHash) {
        return { status: 409, data: { error: 'Код Мастера уже установлен' } };
      }
      const code = typeof body.code === 'string' ? body.code.trim() : '';
      if (code.length < 3 || code.length > 64) {
        return { status: 400, data: { error: 'Код должен содержать от 3 до 64 символов' } };
      }
      this.db.masterCodeHash = hashSecret(code);
      this.persistDb();
      const token = this.issueToken('master');
      return { status: 200, data: { token, role: 'master', roomCode: this.getRoomCode() } };
    }

    if (method === 'POST' && pathname === '/api/auth/login') {
      const code = typeof body.code === 'string' ? body.code.trim() : '';
      if (!code) {
        return { status: 400, data: { error: 'Введите код доступа' } };
      }
      if (this.db.masterCodeHash && verifySecret(code, this.db.masterCodeHash)) {
        const token = this.issueToken('master');
        return { status: 200, data: { token, role: 'master', roomCode: this.getRoomCode() } };
      }
      const player = this.db.players.find((p) => verifySecret(code, p.codeHash));
      if (player) {
        const token = this.issueToken('player', player.id);
        return { status: 200, data: { token, role: 'player', playerId: player.id } };
      }
      return { status: 401, data: { error: 'Неверный код доступа' } };
    }

    // Auth check for all protected routes
    const hdr = authHeader || '';
    const token = hdr.startsWith('Bearer ') ? hdr.slice(7).trim() : '';
    const auth = token ? this.verifyToken(token) : null;
    if (!auth) {
      return { status: 401, data: { error: 'Требуется авторизация' } };
    }

    if (method === 'GET' && pathname === '/api/state') {
      const viewAs =
        auth.role === 'master' && query.get('viewAsPlayerId')
          ? query.get('viewAsPlayerId')
          : auth.playerId;
      return { status: 200, data: this.buildStateForViewer(auth.role, viewAs) };
    }

    // --- Master-only routes ---
    const isMasterRoute = pathname.startsWith('/api/master/');
    if (isMasterRoute && auth.role !== 'master') {
      return { status: 403, data: { error: 'Доступно только Мастеру' } };
    }

    if (method === 'GET' && pathname === '/api/master/backup') {
      return { status: 200, data: this.db };
    }

    if (method === 'POST' && pathname === '/api/master/restore') {
      const incoming = body as Partial<LocalAlchemyDatabase>;
      if (
        !incoming.boardHexes ||
        typeof incoming.boardHexes !== 'object' ||
        !Array.isArray(incoming.ingredients) ||
        !Array.isArray(incoming.players)
      ) {
        return { status: 400, data: { error: 'Некорректный файл резервной копии alchemy-db.json' } };
      }
      this.db.categories =
        Array.isArray(incoming.categories) && incoming.categories.length > 0
          ? incoming.categories
          : this.db.categories;
      this.db.effectsCatalog = incoming.effectsCatalog ?? {};
      this.db.boardHexes = incoming.boardHexes;
      this.db.discoveredHexKeys = Array.isArray(incoming.discoveredHexKeys)
        ? incoming.discoveredHexKeys
        : [];
      this.db.discoveredHexKeysByPlayer = incoming.discoveredHexKeysByPlayer ?? {};
      this.db.ingredients = incoming.ingredients;
      this.db.players = incoming.players.map((p) => {
        const plain = (p as StoredPlayer).plainCode || p.accessCode || generatePlayerCode();
        return {
          ...p,
          bagItems: Array.isArray(p.bagItems) ? p.bagItems : [],
          recipeFolders: Array.isArray(p.recipeFolders) ? p.recipeFolders : [],
          recipeBook: Array.isArray(p.recipeBook) ? p.recipeBook : [],
          inventory: p.inventory ?? {},
          plainCode: plain,
          codeHash: hashSecret(plain),
        };
      });
      this.db.masterRecipeBook = Array.isArray(incoming.masterRecipeBook)
        ? incoming.masterRecipeBook
        : [];
      this.db.masterRecipeFolders = Array.isArray(incoming.masterRecipeFolders)
        ? incoming.masterRecipeFolders
        : [];
      this.db.potions = Array.isArray(incoming.potions) ? incoming.potions : [];
      this.notify();
      return {
        status: 200,
        data: { ok: true, players: this.db.players.length, ingredients: this.db.ingredients.length },
      };
    }

    if (method === 'POST' && pathname === '/api/master/import-smart') {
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
          const id = typeof obj.id === 'string' && obj.id ? obj.id : safeId('cat');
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
          const idx = this.db.categories.findIndex((x) => x.id === id);
          if (idx >= 0) this.db.categories[idx] = entry;
          else this.db.categories.push(entry);
          summary.categories += 1;
        }
      };

      const mergeEffects = (rawEffs: unknown) => {
        const list: Array<[string, Partial<CustomEffectDefinition>]> = Array.isArray(rawEffs)
          ? rawEffs
              .filter((e): e is Partial<CustomEffectDefinition> => Boolean(e && typeof e === 'object'))
              .map((e) => [typeof e.id === 'string' && e.id ? e.id : safeId('eff'), e])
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
              typeof eff.effectTemplate === 'string' ? eff.effectTemplate.trim().slice(0, 300) : undefined,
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
          this.db.effectsCatalog[id] = created;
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
          const catId = typeof ing.category === 'string' ? ing.category : this.db.categories[0]?.id ?? 'herbs';
          const catDef = this.db.categories.find((c) => c.id === catId) ?? this.db.categories[0];
          const supportedPreps: PrepType[] = Array.isArray(ing.supportedPreps)
            ? ing.supportedPreps.filter(
                (p): p is PrepType => p === 'mortar' || p === 'dry' || p === 'ether'
              )
            : [];
          const mandatoryPrep =
            ing.mandatoryPrep === 'mortar' || ing.mandatoryPrep === 'dry' || ing.mandatoryPrep === 'ether'
              ? ing.mandatoryPrep
              : undefined;
          if (mandatoryPrep && !supportedPreps.includes(mandatoryPrep)) {
            supportedPreps.push(mandatoryPrep);
          }
          const id = typeof ing.id === 'string' && ing.id ? ing.id : safeId('ing');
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
          const idx = this.db.ingredients.findIndex((x) => x.id === id);
          if (idx >= 0) this.db.ingredients[idx] = created;
          else this.db.ingredients.push(created);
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
            this.db.boardHexes[key] = {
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
            this.db.boardHexes[key] = {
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
            const id = typeof fld.id === 'string' && fld.id ? fld.id : safeId('mfld');
            if (!this.db.masterRecipeFolders.some((x) => x.id === id)) {
              this.db.masterRecipeFolders.push({ id, name: fld.name.trim().slice(0, 32) });
            }
          }
        }
        for (const item of rawRecipes) {
          if (!item || typeof item !== 'object') continue;
          const r = item as Partial<SavedRecipePreset>;
          if (typeof r.name !== 'string' || !Array.isArray(r.steps)) continue;
          const id = typeof r.id === 'string' && r.id ? r.id : safeId('mrec');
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
          const idx = this.db.masterRecipeBook.findIndex((x) => x.id === id);
          if (idx >= 0) this.db.masterRecipeBook[idx] = rec;
          else this.db.masterRecipeBook.unshift(rec);
          summary.recipes += 1;
        }
      };

      const mergePlayers = (rawPlayers: unknown[]) => {
        for (const item of rawPlayers) {
          if (!item || typeof item !== 'object') continue;
          const p = item as Partial<StoredPlayer>;
          if (typeof p.name !== 'string' || !p.name.trim()) continue;
          const id = typeof p.id === 'string' && p.id ? p.id : safeId();
          const plain = (p as StoredPlayer).plainCode || p.accessCode || generatePlayerCode();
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
            plainCode: plain,
            codeHash: p.codeHash || hashSecret(plain),
          };
          const idx = this.db.players.findIndex((x) => x.id === id);
          if (idx >= 0) this.db.players[idx] = created;
          else {
            this.db.players.push(created);
            if (!this.db.discoveredHexKeysByPlayer[id]) this.db.discoveredHexKeysByPlayer[id] = [];
          }
          summary.players += 1;
        }
      };

      const payload = rawBody;
      if (Array.isArray(payload)) {
        // Auto-detect array element shape
        const sample = payload[0] as Record<string, unknown> | undefined;
        if (!sample || typeof sample !== 'object') {
          return { status: 400, data: { error: 'Пустой или неподдерживаемый JSON-массив' } };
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
          return { status: 400, data: { error: 'Не удалось распознать тип данных в JSON' } };
        }
      } else if (payload && typeof payload === 'object') {
        const obj = payload as Record<string, unknown>;
        const isFullDb =
          Boolean(obj.boardHexes && typeof obj.boardHexes === 'object') &&
          Array.isArray(obj.ingredients) &&
          Array.isArray(obj.players) &&
          !obj.kind;

        if (isFullDb) {
          const incoming = obj as Partial<LocalAlchemyDatabase>;
          if (Array.isArray(incoming.categories) && incoming.categories.length > 0) {
            this.db.categories = incoming.categories;
            summary.categories = incoming.categories.length;
          }
          if (incoming.effectsCatalog) {
            this.db.effectsCatalog = incoming.effectsCatalog;
            summary.effects = Object.keys(incoming.effectsCatalog).length;
          }
          if (incoming.boardHexes) {
            this.db.boardHexes = incoming.boardHexes;
            summary.boardHexes = Object.keys(incoming.boardHexes).length;
          }
          this.db.discoveredHexKeys = Array.isArray(incoming.discoveredHexKeys)
            ? incoming.discoveredHexKeys
            : [];
          this.db.discoveredHexKeysByPlayer = incoming.discoveredHexKeysByPlayer ?? {};
          if (Array.isArray(incoming.ingredients)) {
            this.db.ingredients = incoming.ingredients;
            summary.ingredients = incoming.ingredients.length;
          }
          if (Array.isArray(incoming.players)) {
            this.db.players = incoming.players.map((p) => {
              const plain = (p as StoredPlayer).plainCode || p.accessCode || generatePlayerCode();
              return {
                ...p,
                bagItems: Array.isArray(p.bagItems) ? p.bagItems : [],
                recipeFolders: Array.isArray(p.recipeFolders) ? p.recipeFolders : [],
                recipeBook: Array.isArray(p.recipeBook) ? p.recipeBook : [],
                inventory: p.inventory ?? {},
                plainCode: plain,
                codeHash: p.codeHash || hashSecret(plain),
              };
            });
            summary.players = this.db.players.length;
          }
          this.db.masterRecipeBook = Array.isArray(incoming.masterRecipeBook)
            ? incoming.masterRecipeBook
            : [];
          summary.recipes = this.db.masterRecipeBook.length;
          this.db.masterRecipeFolders = Array.isArray(incoming.masterRecipeFolders)
            ? incoming.masterRecipeFolders
            : [];
          this.db.potions = Array.isArray(incoming.potions) ? incoming.potions : [];
          summary.fullRestore = true;
        } else {
          // Partial or multi-section import (categories first so ingredients resolve cleanly)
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

          // Also detect single-record or plain keyed map (e.g., raw effectsCatalog / boardHexes)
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
        return { status: 400, data: { error: 'Не удалось распознать алхимические данные в файле' } };
      }
      this.notify();
      return { status: 200, data: { ok: true, summary } };
    }

    if (method === 'POST' && pathname === '/api/master/categories') {
      const name = typeof body.name === 'string' ? body.name.trim().slice(0, 32) : '';
      const singularLabel =
        typeof body.singularLabel === 'string' && body.singularLabel.trim()
          ? body.singularLabel.trim().slice(0, 32)
          : name;
      const accent = typeof body.accent === 'string' ? body.accent.trim() : '#D9A441';
      const rawIcon = body.icon as EffectSymbolId | undefined;
      const icon = rawIcon && EFFECT_SYMBOLS.some((s) => s.id === rawIcon) ? rawIcon : undefined;
      if (name.length < 2) {
        return { status: 400, data: { error: 'Укажите название типа (от 2 символов)' } };
      }
      const created: CustomCategoryDefinition = {
        id: safeId('cat'),
        name,
        singularLabel,
        accent: /^#[0-9A-Fa-f]{6}$/.test(accent) ? accent : '#D9A441',
        icon,
      };
      this.db.categories.push(created);
      this.notify();
      return { status: 201, data: { category: created } };
    }

    let m: RegExpMatchArray | null;

    if (method === 'PATCH' && (m = pathname.match(/^\/api\/master\/categories\/([^/]+)$/))) {
      const id = decodeURIComponent(m[1]);
      const cat = this.db.categories.find((c) => c.id === id);
      if (!cat) return { status: 404, data: { error: 'Тип не найден' } };
      if (typeof body.name === 'string' && body.name.trim().length >= 2) {
        cat.name = body.name.trim().slice(0, 32);
      }
      if (typeof body.singularLabel === 'string' && body.singularLabel.trim()) {
        cat.singularLabel = body.singularLabel.trim().slice(0, 32);
      }
      if (typeof body.accent === 'string' && /^#[0-9A-Fa-f]{6}$/.test(body.accent.trim())) {
        cat.accent = body.accent.trim();
      }
      if (typeof body.icon === 'string' && EFFECT_SYMBOLS.some((s) => s.id === body.icon)) {
        cat.icon = body.icon as EffectSymbolId;
      }
      this.notify();
      return { status: 200, data: { category: cat } };
    }

    if (method === 'DELETE' && (m = pathname.match(/^\/api\/master\/categories\/([^/]+)$/))) {
      const id = decodeURIComponent(m[1]);
      const cat = this.db.categories.find((c) => c.id === id);
      if (!cat) return { status: 404, data: { error: 'Тип не найден' } };
      if (cat.isDefault) return { status: 400, data: { error: 'Базовые типы нельзя удалить' } };
      this.db.categories = this.db.categories.filter((c) => c.id !== id);
      this.notify();
      return { status: 200, data: { ok: true } };
    }

    if (method === 'POST' && pathname === '/api/master/effects') {
      const name = typeof body.name === 'string' ? body.name.trim() : '';
      const shortDesc = typeof body.shortDesc === 'string' ? body.shortDesc.trim() : '';
      const effectTemplate =
        typeof body.effectTemplate === 'string' ? body.effectTemplate.trim().slice(0, 300) : '';
      const symbol = (body.symbol as EffectSymbolId) || 'drop';
      const color = typeof body.color === 'string' ? body.color.trim() : EFFECT_COLORS[0];
      const rawLevels = Array.isArray(body.levelDescriptions) ? body.levelDescriptions : [];
      const imageUrl = isValidImageDataUrl(body.imageUrl) ? body.imageUrl : undefined;
      if (name.length < 2 || name.length > 40) {
        return { status: 400, data: { error: 'Название эффекта: от 2 до 40 символов' } };
      }
      if (!EFFECT_SYMBOLS.some((s) => s.id === symbol)) {
        return { status: 400, data: { error: 'Выберите иконку эффекта' } };
      }
      const levelDescriptions: [string, string, string, string, string] = [
        String(rawLevels[0] ?? '').trim().slice(0, 140),
        String(rawLevels[1] ?? '').trim().slice(0, 140),
        String(rawLevels[2] ?? '').trim().slice(0, 140),
        String(rawLevels[3] ?? '').trim().slice(0, 140),
        String(rawLevels[4] ?? '').trim().slice(0, 140),
      ];
      const id = safeId('eff');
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
      this.db.effectsCatalog[id] = created;
      this.notify();
      return { status: 201, data: { effect: created } };
    }

    if (method === 'PATCH' && (m = pathname.match(/^\/api\/master\/effects\/([^/]+)$/))) {
      const id = decodeURIComponent(m[1]);
      const eff = this.db.effectsCatalog[id];
      if (!eff) {
        return { status: 404, data: { error: 'Эффект не найден' } };
      }
      if (typeof body.name === 'string') {
        const trimmed = body.name.trim();
        if (trimmed.length < 2 || trimmed.length > 40) {
          return { status: 400, data: { error: 'Название эффекта: от 2 до 40 символов' } };
        }
        eff.name = trimmed;
      }
      if (typeof body.shortDesc === 'string') {
        eff.shortDesc = body.shortDesc.trim();
      }
      if (typeof body.effectTemplate === 'string') {
        const tpl = body.effectTemplate.trim().slice(0, 300);
        eff.effectTemplate = tpl || undefined;
      }
      if (typeof body.symbol === 'string' && EFFECT_SYMBOLS.some((s) => s.id === body.symbol)) {
        eff.symbol = body.symbol as EffectSymbolId;
      }
      if (typeof body.color === 'string' && /^#[0-9A-Fa-f]{6}$/.test(body.color.trim())) {
        eff.color = body.color.trim();
      }
      if (body.imageUrl === null) {
        eff.imageUrl = undefined;
      } else if (isValidImageDataUrl(body.imageUrl)) {
        eff.imageUrl = body.imageUrl;
      }
      if (Array.isArray(body.levelDescriptions)) {
        const rawLevels = body.levelDescriptions;
        eff.levelDescriptions = [
          String(rawLevels[0] ?? '').trim().slice(0, 140),
          String(rawLevels[1] ?? '').trim().slice(0, 140),
          String(rawLevels[2] ?? '').trim().slice(0, 140),
          String(rawLevels[3] ?? '').trim().slice(0, 140),
          String(rawLevels[4] ?? '').trim().slice(0, 140),
        ];
      }
      this.notify();
      return { status: 200, data: { effect: eff } };
    }

    if (method === 'DELETE' && (m = pathname.match(/^\/api\/master\/effects\/([^/]+)$/))) {
      const id = decodeURIComponent(m[1]);
      if (!this.db.effectsCatalog[id]) {
        return { status: 404, data: { error: 'Эффект не найден' } };
      }
      delete this.db.effectsCatalog[id];
      for (const [hexKey, entry] of Object.entries(this.db.boardHexes)) {
        if (entry.kind === 'effect' && entry.effectId === id) {
          delete this.db.boardHexes[hexKey];
          for (const pId of Object.keys(this.db.discoveredHexKeysByPlayer)) {
            this.db.discoveredHexKeysByPlayer[pId] = this.db.discoveredHexKeysByPlayer[pId].filter(
              (k) => k !== hexKey
            );
          }
        }
      }
      this.notify();
      return { status: 200, data: { ok: true } };
    }

    if (method === 'POST' && pathname === '/api/master/players') {
      const name = typeof body.name === 'string' ? body.name.trim() : '';
      if (name.length < 1 || name.length > 48) {
        return { status: 400, data: { error: 'Укажите имя игрока (1–48 символов)' } };
      }
      const customCode =
        typeof body.customCode === 'string' && body.customCode.trim().length > 0
          ? body.customCode.trim()
          : generatePlayerCode();
      if (customCode.length < 3 || customCode.length > 64) {
        return { status: 400, data: { error: 'Код должен быть от 3 до 64 символов' } };
      }
      if (
        (this.db.masterCodeHash && verifySecret(customCode, this.db.masterCodeHash)) ||
        this.db.players.some((p) => verifySecret(customCode, p.codeHash))
      ) {
        return { status: 409, data: { error: 'Этот код уже используется' } };
      }
      const levelRaw = Number(body.alchemistLevel);
      const alchemistLevel = Number.isFinite(levelRaw)
        ? Math.min(5, Math.max(1, Math.round(levelRaw)))
        : 1;
      const modRaw = Number(body.toxicityModifier);
      const toxicityModifier = Number.isFinite(modRaw)
        ? Math.min(20, Math.max(-10, Math.round(modRaw)))
        : 0;
      const player: StoredPlayer = {
        id: safeId(),
        name,
        codeHash: hashSecret(customCode),
        plainCode: customCode,
        alchemistLevel,
        toxicityModifier,
        inventory: {},
        bagItems: [],
        recipeBook: [],
        recipeFolders: [],
        createdAt: new Date().toISOString(),
      };
      this.db.players.push(player);
      this.db.discoveredHexKeysByPlayer[player.id] = [];
      this.notify();
      return {
        status: 201,
        data: { player: this.toPlayerSummary(player, true), plainCode: customCode },
      };
    }

    if (method === 'POST' && (m = pathname.match(/^\/api\/master\/players\/([^/]+)\/reset-code$/))) {
      const player = this.db.players.find((p) => p.id === decodeURIComponent(m![1]));
      if (!player) return { status: 404, data: { error: 'Игрок не найден' } };
      const customCode =
        typeof body.customCode === 'string' && body.customCode.trim().length > 0
          ? body.customCode.trim()
          : generatePlayerCode();
      if (customCode.length < 3 || customCode.length > 64) {
        return { status: 400, data: { error: 'Код должен быть от 3 до 64 символов' } };
      }
      if (
        (this.db.masterCodeHash && verifySecret(customCode, this.db.masterCodeHash)) ||
        this.db.players.some((p) => p.id !== player.id && verifySecret(customCode, p.codeHash))
      ) {
        return { status: 409, data: { error: 'Этот код уже используется' } };
      }
      player.codeHash = hashSecret(customCode);
      player.plainCode = customCode;
      this.notify();
      return {
        status: 200,
        data: { plainCode: customCode, player: this.toPlayerSummary(player, true) },
      };
    }

    if (method === 'PATCH' && (m = pathname.match(/^\/api\/master\/players\/([^/]+)$/))) {
      const player = this.db.players.find((p) => p.id === decodeURIComponent(m![1]));
      if (!player) return { status: 404, data: { error: 'Игрок не найден' } };
      if (typeof body.name === 'string' && body.name.trim().length > 0) {
        player.name = body.name.trim().slice(0, 48);
      }
      if (body.alchemistLevel !== undefined) {
        const lvl = Number(body.alchemistLevel);
        if (Number.isFinite(lvl)) player.alchemistLevel = Math.min(5, Math.max(1, Math.round(lvl)));
      }
      if (body.toxicityModifier !== undefined) {
        const mod = Number(body.toxicityModifier);
        if (Number.isFinite(mod)) player.toxicityModifier = Math.min(20, Math.max(-10, Math.round(mod)));
      }
      this.notify();
      return { status: 200, data: { player: this.toPlayerSummary(player, true) } };
    }

    if (method === 'DELETE' && (m = pathname.match(/^\/api\/master\/players\/([^/]+)$/))) {
      const targetId = decodeURIComponent(m[1]);
      const idx = this.db.players.findIndex((p) => p.id === targetId);
      if (idx === -1) return { status: 404, data: { error: 'Игрок не найден' } };
      this.db.players.splice(idx, 1);
      delete this.db.discoveredHexKeysByPlayer[targetId];
      this.notify();
      return { status: 200, data: { ok: true } };
    }

    if (method === 'POST' && (m = pathname.match(/^\/api\/master\/players\/([^/]+)\/inventory$/))) {
      const player = this.db.players.find((p) => p.id === decodeURIComponent(m![1]));
      if (!player) return { status: 404, data: { error: 'Игрок не найден' } };
      const ingredientId = typeof body.ingredientId === 'string' ? body.ingredientId : '';
      if (!this.db.ingredients.some((i) => i.id === ingredientId)) {
        return { status: 400, data: { error: 'Ингредиент не найден' } };
      }
      if (body.quantity !== undefined) {
        const qty = Math.max(0, Math.min(999, Math.round(Number(body.quantity) || 0)));
        if (qty === 0) delete player.inventory[ingredientId];
        else player.inventory[ingredientId] = qty;
      } else {
        const delta = Math.round(Number(body.delta) || 0);
        const next = Math.max(0, Math.min(999, (player.inventory[ingredientId] ?? 0) + delta));
        if (next === 0) delete player.inventory[ingredientId];
        else player.inventory[ingredientId] = next;
      }
      this.notify();
      return { status: 200, data: { player: this.toPlayerSummary(player, true) } };
    }

    if (method === 'POST' && (m = pathname.match(/^\/api\/master\/players\/([^/]+)\/bag-items$/))) {
      const player = this.db.players.find((p) => p.id === decodeURIComponent(m![1]));
      if (!player) return { status: 404, data: { error: 'Игрок не найден' } };
      const name = typeof body.name === 'string' ? body.name.trim().slice(0, 64) : '';
      const notes = typeof body.notes === 'string' ? body.notes.trim().slice(0, 160) : '';
      const quantity = Math.max(1, Math.min(999, Math.round(Number(body.quantity) || 1)));
      const itemId = typeof body.itemId === 'string' ? body.itemId : '';
      if (itemId) {
        const existing = player.bagItems.find((b) => b.id === itemId);
        if (!existing) return { status: 404, data: { error: 'Предмет не найден' } };
        if (body.delta !== undefined) {
          const next = existing.quantity + Math.round(Number(body.delta) || 0);
          if (next <= 0) player.bagItems = player.bagItems.filter((b) => b.id !== itemId);
          else existing.quantity = Math.min(999, next);
        } else {
          if (name) existing.name = name;
          existing.quantity = quantity;
          if (typeof body.notes === 'string') existing.notes = notes;
        }
        this.notify();
        return { status: 200, data: { player: this.toPlayerSummary(player, true) } };
      }
      if (name.length < 1) return { status: 400, data: { error: 'Укажите название предмета' } };
      const created: BagItem = {
        id: safeId('item'),
        name,
        quantity,
        notes: notes || undefined,
      };
      player.bagItems.push(created);
      this.notify();
      return { status: 201, data: { item: created } };
    }

    if (
      method === 'DELETE' &&
      (m = pathname.match(/^\/api\/master\/players\/([^/]+)\/bag-items\/([^/]+)$/))
    ) {
      const player = this.db.players.find((p) => p.id === decodeURIComponent(m![1]));
      if (!player) return { status: 404, data: { error: 'Игрок не найден' } };
      const itemId = decodeURIComponent(m[2]);
      player.bagItems = player.bagItems.filter((b) => b.id !== itemId);
      this.notify();
      return { status: 200, data: { ok: true } };
    }

    if (method === 'DELETE' && (m = pathname.match(/^\/api\/master\/potions\/([^/]+)$/))) {
      const potId = decodeURIComponent(m[1]);
      const idx = this.db.potions.findIndex((p) => p.id === potId);
      if (idx === -1) return { status: 404, data: { error: 'Зелье не найдено' } };
      this.db.potions.splice(idx, 1);
      this.notify();
      return { status: 200, data: { ok: true } };
    }

    if (method === 'PUT' && pathname === '/api/master/board/hex') {
      const q = Math.round(Number(body.q));
      const r = Math.round(Number(body.r));
      if (!Number.isFinite(q) || !Number.isFinite(r)) {
        return { status: 400, data: { error: 'Некорректные координаты гексагона' } };
      }
      const key = `${q},${r}`;
      const kind = body.kind;
      if (kind === 'empty') {
        delete this.db.boardHexes[key];
        for (const pId of Object.keys(this.db.discoveredHexKeysByPlayer)) {
          this.db.discoveredHexKeysByPlayer[pId] = this.db.discoveredHexKeysByPlayer[pId].filter(
            (k) => k !== key
          );
        }
        this.notify();
        return { status: 200, data: { ok: true } };
      }
      if (kind === 'effect') {
        const effectId = typeof body.effectId === 'string' ? body.effectId : '';
        if (!effectId || !this.db.effectsCatalog[effectId]) {
          return { status: 400, data: { error: 'Сначала создайте или выберите эффект' } };
        }
        this.db.boardHexes[key] = { q, r, key, kind: 'effect', effectId };
        this.notify();
        return { status: 200, data: { hex: this.db.boardHexes[key] } };
      }
      if (kind === 'solvent') {
        const solventName =
          typeof body.solventName === 'string' && body.solventName.trim().length > 0
            ? body.solventName.trim().slice(0, 32)
            : 'Растворитель';
        const solventImageUrl = isValidImageDataUrl(body.solventImageUrl)
          ? body.solventImageUrl
          : undefined;
        const rawCap =
          body.toxicityCapacity !== undefined &&
          body.toxicityCapacity !== null &&
          body.toxicityCapacity !== ''
            ? Number(body.toxicityCapacity)
            : NaN;
        const cap = Number.isFinite(rawCap) ? Math.max(0, Math.min(30, Math.round(rawCap))) : 3;
        const visibleToPlayers = body.visibleToPlayers !== false;
        this.db.boardHexes[key] = {
          q,
          r,
          key,
          kind: 'solvent',
          solventName,
          solventImageUrl,
          toxicityCapacity: cap,
          visibleToPlayers,
        };
        this.notify();
        return { status: 200, data: { hex: this.db.boardHexes[key] } };
      }
      return { status: 400, data: { error: 'Неизвестный тип гексагона' } };
    }

    if (method === 'POST' && pathname === '/api/master/board/discover') {
      const hexKey = typeof body.hexKey === 'string' ? body.hexKey : '';
      const discovered = Boolean(body.discovered);
      const playerId = typeof body.playerId === 'string' ? body.playerId : '';
      const allPlayersFlag = Boolean(body.allPlayers);
      if (!this.db.boardHexes[hexKey]) {
        return { status: 404, data: { error: 'Гексагон не найден' } };
      }
      const targetIds = allPlayersFlag
        ? this.db.players.map((p) => p.id)
        : playerId
        ? [playerId]
        : [];
      for (const pid of targetIds) {
        const list = this.db.discoveredHexKeysByPlayer[pid] ?? [];
        if (discovered) {
          if (!list.includes(hexKey)) list.push(hexKey);
          this.db.discoveredHexKeysByPlayer[pid] = list;
        } else {
          this.db.discoveredHexKeysByPlayer[pid] = list.filter((k) => k !== hexKey);
        }
      }
      this.notify();
      return { status: 200, data: { discoveredHexKeysByPlayer: this.db.discoveredHexKeysByPlayer } };
    }

    if (method === 'POST' && pathname === '/api/master/ingredients') {
      const name = typeof body.name === 'string' ? body.name.trim() : '';
      const category = typeof body.category === 'string' ? body.category.trim() : '';
      const description = typeof body.description === 'string' ? body.description.trim() : '';
      const toxicity = Math.max(0, Math.min(20, Math.round(Number(body.toxicity) || 0)));
      const rawPreps = Array.isArray(body.supportedPreps) ? body.supportedPreps : [];
      const mandatoryPrep = body.mandatoryPrep as PrepType | undefined;
      const imageUrl = isValidImageDataUrl(body.imageUrl) ? body.imageUrl : undefined;
      if (name.length < 2 || name.length > 48) {
        return { status: 400, data: { error: 'Название ингредиента: от 2 до 48 символов' } };
      }
      const catDef = this.db.categories.find((c) => c.id === category);
      if (!catDef) {
        return { status: 400, data: { error: 'Некорректный тип ингредиента' } };
      }
      let pattern: IngredientPattern | null = parsePatternPayload(body.pattern);
      if (!pattern && Array.isArray(body.dirs)) {
        const dirs: Direction[] = body.dirs
          .map((d: unknown) => Number(d))
          .filter((d: number): d is Direction => Number.isInteger(d) && d >= 0 && d <= 5);
        if (dirs.length >= 1) pattern = patternFromDirs(dirs);
      }
      if (!pattern) {
        return {
          status: 400,
          data: { error: 'Нарисуйте схему и отметьте хотя бы 1 Старт и 1 Финиш' },
        };
      }
      const supportedPreps: PrepType[] = rawPreps.filter(
        (p: unknown): p is PrepType => p === 'mortar' || p === 'dry' || p === 'ether'
      );
      if (mandatoryPrep && !supportedPreps.includes(mandatoryPrep)) {
        supportedPreps.push(mandatoryPrep);
      }
      const created: IngredientDefinition = {
        id: safeId('ing'),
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
      this.db.ingredients.push(created);
      this.notify();
      return { status: 201, data: { ingredient: created } };
    }

    if (method === 'PATCH' && (m = pathname.match(/^\/api\/master\/ingredients\/([^/]+)$/))) {
      const ing = this.db.ingredients.find((i) => i.id === decodeURIComponent(m![1]));
      if (!ing) return { status: 404, data: { error: 'Ингредиент не найден' } };
      if (typeof body.name === 'string' && body.name.trim().length >= 2) {
        ing.name = body.name.trim().slice(0, 48);
      }
      if (typeof body.category === 'string') {
        const catDef = this.db.categories.find((c) => c.id === body.category);
        if (catDef) {
          ing.category = catDef.id;
          ing.categoryLabel = catDef.singularLabel;
        }
      }
      if (typeof body.description === 'string') ing.description = body.description.trim();
      if (body.toxicity !== undefined) {
        ing.toxicity = Math.max(0, Math.min(20, Math.round(Number(body.toxicity) || 0)));
      }
      if (body.imageUrl === null) ing.imageUrl = undefined;
      else if (isValidImageDataUrl(body.imageUrl)) ing.imageUrl = body.imageUrl;
      if (body.pattern) {
        const parsed = parsePatternPayload(body.pattern);
        if (parsed) ing.pattern = parsed;
      }
      if (Array.isArray(body.supportedPreps)) {
        ing.supportedPreps = body.supportedPreps.filter(
          (p: unknown): p is PrepType => p === 'mortar' || p === 'dry' || p === 'ether'
        );
      }
      if (body.mandatoryPrep !== undefined) {
        const mp = body.mandatoryPrep as PrepType | '';
        ing.mandatoryPrep = mp === 'mortar' || mp === 'dry' || mp === 'ether' ? mp : undefined;
        if (ing.mandatoryPrep && !ing.supportedPreps.includes(ing.mandatoryPrep)) {
          ing.supportedPreps.push(ing.mandatoryPrep);
        }
      }
      this.notify();
      return { status: 200, data: { ingredient: ing } };
    }

    if (method === 'DELETE' && (m = pathname.match(/^\/api\/master\/ingredients\/([^/]+)$/))) {
      const id = decodeURIComponent(m[1]);
      const idx = this.db.ingredients.findIndex((i) => i.id === id);
      if (idx === -1) return { status: 404, data: { error: 'Ингредиент не найден' } };
      this.db.ingredients.splice(idx, 1);
      this.notify();
      return { status: 200, data: { ok: true } };
    }

    if (method === 'POST' && pathname === '/api/master/recipes/folders') {
      const name = typeof body.name === 'string' ? body.name.trim().slice(0, 32) : '';
      if (!name) return { status: 400, data: { error: 'Укажите название папки' } };
      const folder: RecipeFolder = { id: safeId('mfld'), name };
      this.db.masterRecipeFolders.push(folder);
      this.notify();
      return { status: 201, data: { folder } };
    }

    if (method === 'DELETE' && (m = pathname.match(/^\/api\/master\/recipes\/folders\/([^/]+)$/))) {
      const fid = decodeURIComponent(m[1]);
      this.db.masterRecipeFolders = this.db.masterRecipeFolders.filter((f) => f.id !== fid);
      for (const r of this.db.masterRecipeBook) {
        if (r.folderId === fid) r.folderId = null;
      }
      this.notify();
      return { status: 200, data: { ok: true } };
    }

    if (method === 'POST' && pathname === '/api/master/recipes') {
      const name = typeof body.name === 'string' ? body.name.trim() : '';
      const notes = typeof body.notes === 'string' ? body.notes.trim().slice(0, 300) : '';
      const folderId = typeof body.folderId === 'string' ? body.folderId : null;
      const startSolventHexKey =
        typeof body.startSolventHexKey === 'string' ? body.startSolventHexKey : '';
      const steps = Array.isArray(body.steps) ? (body.steps as RecipePresetStep[]) : [];
      if (name.length < 1 || steps.length === 0) {
        return { status: 400, data: { error: 'Укажите название и шаги рецепта' } };
      }
      const existingMasterRec = findDuplicateRecipe(
        this.db.masterRecipeBook,
        startSolventHexKey,
        steps
      );
      if (existingMasterRec) {
        return { status: 200, data: { recipe: existingMasterRec, duplicate: true } };
      }
      const solventEntry = this.db.boardHexes[startSolventHexKey];
      const startSolventName = solventEntry?.solventName || 'Растворитель';
      const ingredientNames = steps.map(
        (s) => this.db.ingredients.find((i) => i.id === s.ingredientId)?.name ?? s.ingredientId
      );
      let revealedEffects: PotionEffectResult[] | undefined;
      let revealedSolvent: PotionSolventResult | null | undefined;
      if (solventEntry && solventEntry.kind === 'solvent') {
        const startHex = buildHexCell(solventEntry.q, solventEntry.r, this.db.boardHexes);
        const placedSteps: PlacedIngredient[] = [];
        let allValid = true;
        for (let i = 0; i < steps.length; i++) {
          const ing = this.db.ingredients.find((x) => x.id === steps[i].ingredientId);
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
            color: getCategoryStyle(ing.category, this.db.categories).accent,
          });
        }
        if (allValid) {
          const cs = computeChainState(placedSteps, startHex);
          const ev = evaluateActiveHexes(
            cs.touchedHexCoords,
            this.db.boardHexes,
            this.db.effectsCatalog,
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
        id: safeId('mrec'),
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
      this.db.masterRecipeBook.unshift(rec);
      this.notify();
      return { status: 201, data: { recipe: rec } };
    }

    if (method === 'POST' && (m = pathname.match(/^\/api\/master\/potions\/([^/]+)\/save-to-book$/))) {
      const pot = this.db.potions.find((p) => p.id === decodeURIComponent(m![1]));
      if (!pot) return { status: 404, data: { error: 'Зелье не найдено' } };
      const existing = findDuplicateRecipe(this.db.masterRecipeBook, pot.startSolventHexKey, pot.steps);
      if (existing) return { status: 200, data: { recipe: existing, duplicate: true } };
      const rec: SavedRecipePreset = {
        id: safeId('mrec'),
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
      this.db.masterRecipeBook.unshift(rec);
      this.notify();
      return { status: 201, data: { recipe: rec } };
    }

    if (method === 'PATCH' && (m = pathname.match(/^\/api\/master\/recipes\/([^/]+)$/))) {
      const rec = this.db.masterRecipeBook.find((r) => r.id === decodeURIComponent(m![1]));
      if (!rec) return { status: 404, data: { error: 'Рецепт не найден' } };
      if (typeof body.name === 'string' && body.name.trim()) rec.name = body.name.trim().slice(0, 48);
      if (typeof body.notes === 'string') rec.notes = body.notes.trim().slice(0, 300);
      if (typeof body.isFavorite === 'boolean') rec.isFavorite = body.isFavorite;
      if (body.folderId !== undefined) {
        rec.folderId = typeof body.folderId === 'string' ? body.folderId : null;
      }
      this.notify();
      return { status: 200, data: { recipe: rec } };
    }

    if (method === 'DELETE' && (m = pathname.match(/^\/api\/master\/recipes\/([^/]+)$/))) {
      const id = decodeURIComponent(m[1]);
      const before = this.db.masterRecipeBook.length;
      this.db.masterRecipeBook = this.db.masterRecipeBook.filter((r) => r.id !== id);
      if (this.db.masterRecipeBook.length === before) {
        return { status: 404, data: { error: 'Рецепт не найден' } };
      }
      this.notify();
      return { status: 200, data: { ok: true } };
    }

    if (method === 'POST' && (m = pathname.match(/^\/api\/master\/recipes\/([^/]+)\/grant$/))) {
      const rec = this.db.masterRecipeBook.find((r) => r.id === decodeURIComponent(m![1]));
      if (!rec) return { status: 404, data: { error: 'Рецепт не найден в книге Мастера' } };
      const playerId = typeof body.playerId === 'string' ? body.playerId : '';
      const player = this.db.players.find((p) => p.id === playerId);
      if (!player) return { status: 404, data: { error: 'Игрок не найден' } };
      const existing = findDuplicateRecipe(player.recipeBook, rec.startSolventHexKey, rec.steps);
      if (existing) return { status: 200, data: { recipe: existing, duplicate: true } };
      const copy: SavedRecipePreset = {
        ...structuredClone(rec),
        id: safeId('rec'),
        folderId: null,
        isFavorite: false,
        createdAt: new Date().toISOString(),
      };
      player.recipeBook.unshift(copy);
      if (isRecipeRevealed(copy)) {
        const grantSig = buildRecipeSignature(copy.startSolventHexKey, copy.steps);
        const nowIso = new Date().toISOString();
        for (const pot of this.db.potions) {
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
      this.notify();
      return { status: 201, data: { recipe: copy } };
    }

    if (
      method === 'POST' &&
      (m = pathname.match(/^\/api\/master\/players\/([^/]+)\/recipes\/([^/]+)\/reveal$/))
    ) {
      const playerId = decodeURIComponent(m[1]);
      const recipeId = decodeURIComponent(m[2]);
      const player = this.db.players.find((p) => p.id === playerId);
      if (!player) return { status: 404, data: { error: 'Игрок не найден' } };
      const rec = player.recipeBook.find((r) => r.id === recipeId);
      if (!rec) return { status: 404, data: { error: 'Рецепт не найден' } };

      const nowIso = new Date().toISOString();
      const recipeSig = buildRecipeSignature(rec.startSolventHexKey, rec.steps);
      const linked = rec.linkedPotionId
        ? this.db.potions.find((p) => p.id === rec.linkedPotionId)
        : this.db.potions.find(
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
        transmutedSolvent = linked.isPurePoison
          ? null
          : structuredClone(linked.transmutedSolvent);
        collectedHexKeys = [...linked.collectedHexKeys];
      } else {
        const evaluated = evaluateRecipeOutcome({
          startSolventHexKey: rec.startSolventHexKey,
          steps: rec.steps,
          boardHexes: this.db.boardHexes,
          effectsCatalog: this.db.effectsCatalog,
          ingredients: this.db.ingredients,
          categories: this.db.categories,
          alchemistLevel: player.alchemistLevel,
          toxicityModifier: player.toxicityModifier,
        });
        if (!evaluated.valid) {
          return {
            status: 400,
            data: { error: 'Не удалось вычислить эффекты рецепта на текущем поле' },
          };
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

      const pDiscovered = this.db.discoveredHexKeysByPlayer[player.id] ?? [];
      for (const hexKey of collectedHexKeys) {
        if (!pDiscovered.includes(hexKey)) pDiscovered.push(hexKey);
      }
      this.db.discoveredHexKeysByPlayer[player.id] = pDiscovered;

      for (const pot of this.db.potions) {
        if (
          pot.playerId === player.id &&
          !pot.applied &&
          (pot.id === linked?.id ||
            buildRecipeSignature(pot.startSolventHexKey, pot.steps) === recipeSig)
        ) {
          pot.revealedAt = pot.revealedAt || nowIso;
          pot.title = resolveKnownPotionTitle(rec.name, pot.title);
        }
      }

      this.notify();
      return { status: 200, data: { recipe: this.sanitizeRecipeForViewer(rec, true, player) } };
    }

    if (method === 'POST' && (m = pathname.match(/^\/api\/master\/potions\/([^/]+)\/reveal$/))) {
      const potion = this.db.potions.find((p) => p.id === decodeURIComponent(m![1]));
      if (!potion) return { status: 404, data: { error: 'Зелье не найдено' } };

      const nowIso = new Date().toISOString();
      potion.revealedAt = potion.revealedAt || nowIso;

      const pDiscovered = this.db.discoveredHexKeysByPlayer[potion.playerId] ?? [];
      for (const hexKey of potion.collectedHexKeys) {
        if (!pDiscovered.includes(hexKey)) pDiscovered.push(hexKey);
      }
      this.db.discoveredHexKeysByPlayer[potion.playerId] = pDiscovered;

      const potionRecipeSig = buildRecipeSignature(potion.startSolventHexKey, potion.steps);
      const owner = this.db.players.find((pl) => pl.id === potion.playerId);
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
            if (r.linkedPotionId === potion.id) r.linkedPotionId = undefined;
          }
        }
      }

      this.notify();
      return { status: 200, data: { potion: this.sanitizePotion(potion, true) } };
    }

    // --- Shared / Player Gameplay & Recipe Routes ---
    if (method === 'POST' && pathname === '/api/potions/brew') {
      const isMasterCraft = auth.role === 'master' && body.masterCraft === true;
      const player = isMasterCraft ? null : this.resolveTargetPlayer(auth, body, query);
      if (!isMasterCraft && !player) {
        return { status: 400, data: { error: 'Игрок не выбран или не найден' } };
      }
      const startSolventHexKey =
        typeof body.startSolventHexKey === 'string' ? body.startSolventHexKey : '';
      const solventEntry = this.db.boardHexes[startSolventHexKey];
      if (!solventEntry || solventEntry.kind !== 'solvent') {
        return { status: 400, data: { error: 'Некорректный стартовый растворитель' } };
      }
      if (!isMasterCraft && player) {
        const playerDiscovered = this.getPlayerDiscoveredKeys(player.id);
        if (
          auth.role === 'player' &&
          solventEntry.visibleToPlayers === false &&
          !playerDiscovered.includes(startSolventHexKey)
        ) {
          return { status: 403, data: { error: 'Этот растворитель ещё не открыт' } };
        }
      }
      const rawSteps = Array.isArray(body.steps) ? (body.steps as RecipePresetStep[]) : [];
      if (rawSteps.length === 0) {
        return { status: 400, data: { error: 'Добавьте хотя бы один ингредиент на поле' } };
      }
      const usageCounts: Record<string, number> = {};
      for (const s of rawSteps) {
        usageCounts[s.ingredientId] = (usageCounts[s.ingredientId] ?? 0) + 1;
      }
      if (!isMasterCraft && player) {
        for (const [ingId, needed] of Object.entries(usageCounts)) {
          const owned = player.inventory[ingId] ?? 0;
          if (owned < needed) {
            const ingName = this.db.ingredients.find((i) => i.id === ingId)?.name ?? ingId;
            return {
              status: 400,
              data: { error: `Недостаточно ингредиента «${ingName}» (есть ${owned}, нужно ${needed})` },
            };
          }
        }
      }

      const startSolventHex = buildHexCell(solventEntry.q, solventEntry.r, this.db.boardHexes);
      const placedSteps: PlacedIngredient[] = [];
      for (let i = 0; i < rawSteps.length; i++) {
        const step = rawSteps[i];
        const ing = this.db.ingredients.find((x) => x.id === step.ingredientId);
        if (!ing) return { status: 400, data: { error: 'Неизвестный ингредиент' } };
        const prep: PrepState = step.prep ?? {
          mortarTrim: null,
          dry: false,
          ether: false,
          order: [],
        };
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
          return { status: 400, data: { error: check.reasonText || `Ошибка на шаге ${i + 1}` } };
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
          color: getCategoryStyle(ing.category, this.db.categories).accent,
        });
      }

      const chainState = computeChainState(placedSteps, startSolventHex);
      const { effects, endSolvents } = evaluateActiveHexes(
        chainState.touchedHexCoords,
        this.db.boardHexes,
        this.db.effectsCatalog,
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
      const rawMasterLvl = Number(body.alchemistLevel);
      const effectiveLevel = player
        ? player.alchemistLevel
        : Number.isFinite(rawMasterLvl)
        ? Math.max(0, Math.min(5, Math.round(rawMasterLvl)))
        : 0;
      const effectiveToxMod = player
        ? player.toxicityModifier
        : Math.round(Number(body.toxicityModifier) || 0);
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
        if (transmutedSolvent) title += ` (${transmutedSolvent.name})`;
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
        (s) => this.db.ingredients.find((ing) => ing.id === s.ingredientId)?.name ?? s.ingredientId
      );
      const nowIso = new Date().toISOString();
      const recipeSig = buildRecipeSignature(startSolventHex.key, rawSteps);
      const existingPlayerRecipe =
        !isMasterCraft && player
          ? findDuplicateRecipe(player.recipeBook, startSolventHex.key, rawSteps)
          : undefined;
      const isKnownPlayerRecipe = Boolean(
        existingPlayerRecipe && isRecipeRevealed(existingPlayerRecipe)
      );
      if (isKnownPlayerRecipe && existingPlayerRecipe) {
        title = resolveKnownPotionTitle(existingPlayerRecipe.name, title);
      }

      const candidatePotion: BrewedPotion = {
        id: safeId(),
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
        const existingMaster = findDuplicateRecipe(
          this.db.masterRecipeBook,
          startSolventHex.key,
          rawSteps
        );
        if (existingMaster) {
          duplicateInMasterBook = true;
        } else {
          const autoMasterRecipe: SavedRecipePreset = {
            id: safeId('mrec'),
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
          this.db.masterRecipeBook.unshift(autoMasterRecipe);
          addedToMasterBook = true;
        }
      } else {
        const existingStack = this.db.potions.find(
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
          this.db.potions.unshift(candidatePotion);
          resultPotion = candidatePotion;
        }

        if (player) {
          if (!existingPlayerRecipe) {
            const playerBatchNum = player.recipeBook.length + 1;
            const autoRecipe: SavedRecipePreset = {
              id: safeId('rec'),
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

      this.notify();
      return {
        status: 201,
        data: {
          potion: this.sanitizePotion(
            resultPotion,
            auth.role === 'master',
            existingPlayerRecipe
          ),
          savedToMasterBook: addedToMasterBook,
          duplicateInMasterBook,
        },
      };
    }

    if (method === 'POST' && (m = pathname.match(/^\/api\/potions\/([^/]+)\/apply$/))) {
      const potion = this.db.potions.find((p) => p.id === decodeURIComponent(m![1]));
      if (!potion) return { status: 404, data: { error: 'Зелье не найдено' } };
      if (auth.role === 'player' && potion.playerId !== auth.playerId) {
        return { status: 403, data: { error: 'Нельзя применить чужое зелье' } };
      }
      const nowIso = new Date().toISOString();
      const currentQty = Math.max(1, potion.quantity ?? 1);
      const potionRecipeSig = buildRecipeSignature(potion.startSolventHexKey, potion.steps);
      const pDiscovered = this.db.discoveredHexKeysByPlayer[potion.playerId] ?? [];
      for (const hexKey of potion.collectedHexKeys) {
        if (!pDiscovered.includes(hexKey)) pDiscovered.push(hexKey);
      }
      this.db.discoveredHexKeysByPlayer[potion.playerId] = pDiscovered;

      const isEmpty =
        !potion.isPurePoison && potion.effects.length === 0 && !potion.transmutedSolvent;
      const owner = this.db.players.find((pl) => pl.id === potion.playerId);

      if (isEmpty) {
        if (owner) {
          owner.recipeBook = owner.recipeBook.filter(
            (r) =>
              r.linkedPotionId !== potion.id &&
              buildRecipeSignature(r.startSolventHexKey, r.steps) !== potionRecipeSig
          );
        }
        this.db.masterRecipeBook = this.db.masterRecipeBook.filter(
          (r) => r.linkedPotionId !== potion.id
        );
      } else {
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
              if (r.linkedPotionId === potion.id) r.linkedPotionId = undefined;
            }
          }
        }
        for (const r of this.db.masterRecipeBook) {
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

      const remainingQuantity = Math.max(0, currentQty - 1);
      if (remainingQuantity > 0) {
        potion.quantity = remainingQuantity;
      } else {
        this.db.potions = this.db.potions.filter((p) => p.id !== potion.id);
      }

      const revealedSnapshot: BrewedPotion = {
        ...structuredClone(potion),
        quantity: 1,
        applied: true,
        revealedAt: nowIso,
      };
      this.notify();
      return {
        status: 200,
        data: {
          potion: this.sanitizePotion(revealedSnapshot, true),
          remainingQuantity,
          removedEmptyFromBook: isEmpty,
        },
      };
    }

    if (method === 'DELETE' && (m = pathname.match(/^\/api\/potions\/([^/]+)$/))) {
      const potId = decodeURIComponent(m[1]);
      const potion = this.db.potions.find((p) => p.id === potId);
      if (!potion) return { status: 404, data: { error: 'Зелье не найдено' } };
      if (auth.role === 'player' && potion.playerId !== auth.playerId) {
        return { status: 403, data: { error: 'Нельзя удалить чужое зелье' } };
      }
      this.db.potions = this.db.potions.filter((p) => p.id !== potId);
      const owner = this.db.players.find((pl) => pl.id === potion.playerId);
      if (owner) {
        for (const r of owner.recipeBook) {
          if (r.linkedPotionId === potId) r.linkedPotionId = undefined;
        }
      }
      for (const r of this.db.masterRecipeBook) {
        if (r.linkedPotionId === potId) r.linkedPotionId = undefined;
      }
      this.notify();
      return { status: 200, data: { ok: true } };
    }

    if (method === 'POST' && pathname === '/api/recipes/folders') {
      const player = this.resolveTargetPlayer(auth, body, query);
      if (!player) return { status: 400, data: { error: 'Игрок не найден' } };
      const name = typeof body.name === 'string' ? body.name.trim().slice(0, 32) : '';
      if (!name) return { status: 400, data: { error: 'Укажите название папки' } };
      const folder: RecipeFolder = { id: safeId('fld'), name };
      player.recipeFolders.push(folder);
      this.notify();
      return { status: 201, data: { folder } };
    }

    if (method === 'DELETE' && (m = pathname.match(/^\/api\/recipes\/folders\/([^/]+)$/))) {
      const player = this.resolveTargetPlayer(auth, body, query);
      if (!player) return { status: 400, data: { error: 'Игрок не найден' } };
      const fid = decodeURIComponent(m[1]);
      player.recipeFolders = player.recipeFolders.filter((f) => f.id !== fid);
      for (const r of player.recipeBook) {
        if (r.folderId === fid) r.folderId = null;
      }
      this.notify();
      return { status: 200, data: { ok: true } };
    }

    if (method === 'POST' && pathname === '/api/recipes') {
      const player = this.resolveTargetPlayer(auth, body, query);
      if (!player) return { status: 400, data: { error: 'Игрок не найден' } };
      const name = typeof body.name === 'string' ? body.name.trim() : '';
      const notes = typeof body.notes === 'string' ? body.notes.trim().slice(0, 300) : '';
      const folderId = typeof body.folderId === 'string' ? body.folderId : null;
      const startSolventHexKey =
        typeof body.startSolventHexKey === 'string' ? body.startSolventHexKey : '';
      const steps = Array.isArray(body.steps) ? (body.steps as RecipePresetStep[]) : [];
      if (name.length < 1 || name.length > 48 || steps.length === 0) {
        return { status: 400, data: { error: 'Укажите название рецепта и хотя бы один шаг' } };
      }
      const existing = findDuplicateRecipe(player.recipeBook, startSolventHexKey, steps);
      if (existing) return { status: 200, data: { recipe: existing, duplicate: true } };
      const solventEntry = this.db.boardHexes[startSolventHexKey];
      const recipe: SavedRecipePreset = {
        id: safeId('rec'),
        name,
        notes,
        folderId,
        isFavorite: false,
        startSolventHexKey,
        startSolventName: solventEntry?.solventName || 'Растворитель',
        steps,
        ingredientNames: steps.map(
          (s) => this.db.ingredients.find((i) => i.id === s.ingredientId)?.name ?? s.ingredientId
        ),
        createdAt: new Date().toISOString(),
      };
      player.recipeBook.unshift(recipe);
      this.notify();
      return { status: 201, data: { recipe } };
    }

    if (method === 'PATCH' && (m = pathname.match(/^\/api\/recipes\/([^/]+)$/))) {
      const player = this.resolveTargetPlayer(auth, body, query);
      if (!player) return { status: 400, data: { error: 'Игрок не найден' } };
      const recipe = player.recipeBook.find((r) => r.id === decodeURIComponent(m![1]));
      if (!recipe) return { status: 404, data: { error: 'Рецепт не найден' } };
      if (typeof body.name === 'string' && body.name.trim()) {
        recipe.name = body.name.trim().slice(0, 48);
      }
      if (typeof body.notes === 'string') recipe.notes = body.notes.trim().slice(0, 300);
      if (typeof body.isFavorite === 'boolean') recipe.isFavorite = body.isFavorite;
      if (body.folderId !== undefined) {
        recipe.folderId = typeof body.folderId === 'string' ? body.folderId : null;
      }
      this.notify();
      return { status: 200, data: { recipe } };
    }

    if (method === 'DELETE' && (m = pathname.match(/^\/api\/recipes\/([^/]+)$/))) {
      const player = this.resolveTargetPlayer(auth, body, query);
      if (!player) return { status: 400, data: { error: 'Игрок не найден' } };
      const rid = decodeURIComponent(m[1]);
      const before = player.recipeBook.length;
      player.recipeBook = player.recipeBook.filter((r) => r.id !== rid);
      if (player.recipeBook.length === before) {
        return { status: 404, data: { error: 'Рецепт не найден' } };
      }
      this.notify();
      return { status: 200, data: { ok: true } };
    }

    return { status: 404, data: { error: `Маршрут ${pathname} не найден` } };
  }
}

export const localHostEngine = new LocalHostEngine();

export function createOfflineRoomEngine(roomCode: string): LocalHostEngine {
  const clean = roomCode.trim().toUpperCase().replace(/[^A-Z0-9-]/g, '');
  return new LocalHostEngine({
    dbStorageKey: `alchemy_offline_db_${clean}_v1`,
    sessionsStorageKey: `alchemy_offline_sess_${clean}_v1`,
    isOffline: true,
  });
}
