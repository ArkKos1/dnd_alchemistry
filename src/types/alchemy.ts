export type Direction = 0 | 1 | 2 | 3 | 4 | 5;

export type EffectSymbolId =
  | 'drop'
  | 'flame'
  | 'snowflake'
  | 'skull'
  | 'shield'
  | 'eye'
  | 'bolt'
  | 'star'
  | 'moon'
  | 'sun'
  | 'heart'
  | 'dagger'
  | 'leaf'
  | 'spiral'
  | 'crown'
  | 'hourglass'
  | 'mushroom'
  | 'gem'
  | 'flask'
  | 'feather'
  | 'flower'
  | 'root'
  | 'berry'
  | 'seed'
  | 'wing'
  | 'claw'
  | 'bone'
  | 'spider'
  | 'serpent'
  | 'paw'
  | 'cloud'
  | 'wave'
  | 'mountain'
  | 'eclipse'
  | 'orb'
  | 'rune'
  | 'key'
  | 'lock'
  | 'chain'
  | 'bell'
  | 'book'
  | 'scroll'
  | 'cauldron'
  | 'scales'
  | 'compass'
  | 'anchor';

export type IngredientCategory = string;

export interface CustomCategoryDefinition {
  id: string;
  name: string;
  singularLabel: string;
  accent: string;
  icon?: EffectSymbolId;
  isDefault?: boolean;
}

export type PrepType = 'mortar' | 'dry' | 'ether';

export type MortarTrimMode = 'start' | 'end';

export interface PrepState {
  mortarTrim: MortarTrimMode | null;
  dry: boolean;
  ether: boolean;
  order: PrepType[];
}

export interface CustomEffectDefinition {
  id: string;
  name: string;
  shortDesc: string;
  effectTemplate?: string;
  symbol: EffectSymbolId;
  color: string;
  imageUrl?: string;
  levelDescriptions: [string, string, string, string, string];
}

export interface BoardHexEntry {
  q: number;
  r: number;
  key: string;
  kind: 'effect' | 'solvent';
  effectId?: string;
  solventName?: string;
  solventImageUrl?: string;
  toxicityCapacity?: number;
  visibleToPlayers?: boolean;
}

export interface GridVertex {
  vx: number;
  vy: number;
  key: string;
}

export interface HexCell {
  q: number;
  r: number;
  key: string;
  cx: number;
  cy: number;
  vertices: GridVertex[];
  edgeKeys: string[];
  entry?: BoardHexEntry;
}

export type SegmentKind = 'normal' | 'gap' | 'wavy';

export interface PatternSegment {
  id: string;
  a: GridVertex;
  b: GridVertex;
  kind: SegmentKind;
  dashed?: boolean;
  isHexEdge: boolean;
}

export interface PatternBenzeneRing {
  id: string;
  q: number;
  r: number;
  dashed?: boolean;
}

export interface IngredientPattern {
  segments: PatternSegment[];
  benzeneRings: PatternBenzeneRing[];
  starts: GridVertex[];
  finishes: GridVertex[];
  singleFinishChoice?: boolean;
}

export interface IngredientDefinition {
  id: string;
  name: string;
  category: IngredientCategory;
  categoryLabel: string;
  description: string;
  imageUrl?: string;
  pattern: IngredientPattern;
  dirs?: Direction[];
  toxicity: number;
  supportedPreps: PrepType[];
  mandatoryPrep?: PrepType;
}

export interface PlacedIngredient {
  stepIndex: number;
  ingredientId: string;
  startVertex: GridVertex;
  endVertex: GridVertex;
  finishVertices: GridVertex[];
  anchorFromEndpointKey?: string;
  anchorFromWavyEdgeKey?: string;
  chosenStartIndex: number;
  chosenRouteIndex: number;
  chosenDashedIds?: string[];
  segments: PatternSegment[];
  benzeneRings: PatternBenzeneRing[];
  vertices: GridVertex[];
  edgeKeys: string[];
  wavyEdgeKeys: string[];
  gapEdgeKeys: string[];
  blockedHexKeys: string[];
  prep: PrepState;
  toxicity: number;
  color: string;
}

export type PlacementErrorReason =
  | 'NO_SOLVENT'
  | 'NOT_ON_ENTRY'
  | 'PARITY_MISMATCH'
  | 'EDGE_OVERLAP'
  | 'VERTEX_CROSSING'
  | 'CIRCUIT_CLOSED'
  | 'MISSING_MANDATORY_PREP'
  | 'SPLIT_LIMIT'
  | 'INVALID_ROUTE';

export interface PlacementPreview {
  valid: boolean;
  reason?: PlacementErrorReason;
  reasonText?: string;
  segments: PatternSegment[];
  benzeneRings: PatternBenzeneRing[];
  vertices: GridVertex[];
  edgeKeys: string[];
  wavyEdgeKeys: string[];
  gapEdgeKeys: string[];
  blockedHexKeys: string[];
  startVertex: GridVertex;
  endVertex: GridVertex;
  finishVertices: GridVertex[];
  inactiveStartVertices?: GridVertex[];
  routeCount: number;
  closesCircuit: boolean;
}

export interface HexEffectStatus {
  hexKey: string;
  q: number;
  r: number;
  effect: CustomEffectDefinition;
  occupiedEdges: number;
  isEndpointOnHex: boolean;
  isBenzeneCovered: boolean;
  isBlocked: boolean;
  level: number;
  potentialLevel: number;
}

export interface HexSolventStatus {
  hexKey: string;
  q: number;
  r: number;
  name: string;
  toxicityCapacity: number;
  occupiedEdges: number;
  isEndpointOnHex: boolean;
  level: number;
}

export interface RecipePresetStep {
  ingredientId: string;
  prep: PrepState;
  startVertex: GridVertex;
  chosenStartIndex?: number;
  chosenRouteIndex?: number;
  chosenDashedIds?: string[];
  dirs?: Direction[];
}

export interface PotionEffectResult {
  hexKey: string;
  effectId: string;
  name: string;
  symbol: EffectSymbolId;
  color: string;
  imageUrl?: string;
  level: number;
  occupiedEdges: number;
  shortDesc?: string;
  description: string;
}

export interface PotionSolventResult {
  hexKey: string;
  name: string;
  level: number;
  occupiedEdges: number;
}

export interface RecipeFolder {
  id: string;
  name: string;
}

export interface SavedRecipePreset {
  id: string;
  name: string;
  notes: string;
  folderId?: string | null;
  isFavorite?: boolean;
  startSolventHexKey: string;
  startSolventName: string;
  steps: RecipePresetStep[];
  ingredientNames: string[];
  linkedPotionId?: string;
  createdAt: string;
  revealedEffects?: PotionEffectResult[];
  revealedSolvent?: PotionSolventResult | null;
  isPurePoison?: boolean;
  previewDescriptions?: string[];
  effectsRevealed?: boolean;
}

export interface BagItem {
  id: string;
  name: string;
  quantity: number;
  notes?: string;
}

export interface BrewedPotion {
  id: string;
  playerId: string;
  playerName: string;
  title: string;
  quantity?: number;
  startSolventName: string;
  ingredientNames: string[];
  ingredientIds: string[];
  steps: RecipePresetStep[];
  startSolventHexKey: string;
  totalToxicity: number;
  maxCapacity: number;
  isPurePoison: boolean;
  effects: PotionEffectResult[];
  transmutedSolvent: PotionSolventResult | null;
  collectedHexKeys: string[];
  applied: boolean;
  createdAt: string;
  revealedAt?: string;
}

export interface PublicBrewedPotion {
  id: string;
  playerId: string;
  playerName: string;
  title: string;
  quantity?: number;
  startSolventName: string;
  ingredientNames: string[];
  applied: boolean;
  createdAt: string;
  revealedAt?: string;
  totalToxicity?: number;
  maxCapacity?: number;
  isPurePoison?: boolean;
  effects?: PotionEffectResult[];
  transmutedSolvent?: PotionSolventResult | null;
  previewDescriptions?: string[];
  steps?: RecipePresetStep[];
  startSolventHexKey?: string;
}

export interface PlayerSummary {
  id: string;
  name: string;
  alchemistLevel: number;
  toxicityModifier: number;
  inventory: Record<string, number>;
  bagItems: BagItem[];
  recipeBook: SavedRecipePreset[];
  recipeFolders: RecipeFolder[];
  createdAt: string;
  accessCode?: string;
}

export interface ClientGameState {
  role: 'master' | 'player';
  player: PlayerSummary | null;
  allPlayers: PlayerSummary[];
  categories: CustomCategoryDefinition[];
  masterRecipeBook: SavedRecipePreset[];
  masterRecipeFolders: RecipeFolder[];
  boardHexes: Record<string, BoardHexEntry>;
  discoveredHexKeys: string[];
  discoveredHexKeysByPlayer?: Record<string, string[]>;
  effectsCatalog: Record<string, CustomEffectDefinition>;
  ingredients: IngredientDefinition[];
  potions: PublicBrewedPotion[];
}
