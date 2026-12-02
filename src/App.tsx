import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Undo2,
  RotateCcw,
  Volume2,
  VolumeX,
  FlaskConical,
  Compass,
  ZoomIn,
  ZoomOut,
  Sun,
  Wind,
  Skull,
  Droplets,
  Search,
  BookOpen,
  Backpack,
  Shield,
  LogOut,
  X,
  GitBranch,
  Play,
  Check,
  ArrowUpDown,
} from 'lucide-react';
import { DEFAULT_CATEGORIES, getCategoryStyle } from './constants/alchemyDefaults.ts';
import type {
  ClientGameState,
  GridVertex,
  HexCell,
  IngredientCategory,
  IngredientDefinition,
  IngredientPattern,
  MortarTrimMode,
  PlacedIngredient,
  PlacementPreview,
  PrepState,
  PrepType,
  PublicBrewedPotion,
  SavedRecipePreset,
} from './types/alchemy.ts';
import {
  buildHexCell,
  canTogglePrep,
  computeChainState,
  enumeratePatternRoutes,
  evaluateActiveHexes,
  getConflictingDashedIds,
  getDefaultPrepState,
  getIngredientPattern,
  getVertexParity,
  hasDashedElements,
  hasNonOverlappingDashedPath,
  resolveBestStartIndex,
  shiftPatternToAnchor,
  shiftRouteToAnchor,
  transformPattern,
  validatePatternPlacement,
} from './utils/hexGrid.ts';
import { soundEngine } from './utils/sound';
import { InfiniteHexBoard } from './components/InfiniteHexBoard';
import { IngredientCard, SolventCard } from './components/IngredientCard';
import { MortarSvg } from './components/EffectIcon';
import { LoginGate } from './components/LoginGate';
import { MasterDrawer } from './components/MasterDrawer';
import { BackpackModal } from './components/BackpackModal';
import { RecipeBookModal } from './components/RecipeBookModal';
import { RulesModal } from './components/RulesModal';
import { IngredientBuilderModal } from './components/IngredientBuilderModal';
import { PWAInstallButton } from './components/PWAInstallButton';
import { gameTransport, type P2PStatusSnapshot } from './services/gameTransport.ts';

type DeckFilter = 'all' | 'solvent' | IngredientCategory;

interface AuthSession {
  token: string;
  role: 'master' | 'player';
  playerId?: string;
}

function buildPrepFromCatalog(ingredients: IngredientDefinition[]): Record<string, PrepState> {
  const map: Record<string, PrepState> = {};
  for (const ing of ingredients) {
    const base = getDefaultPrepState();
    if (ing.mandatoryPrep === 'dry') {
      base.dry = true;
      base.order = ['dry'];
    } else if (ing.mandatoryPrep === 'ether') {
      base.ether = true;
      base.order = ['ether'];
    } else if (ing.mandatoryPrep === 'mortar') {
      base.mortarTrim = 'start';
      base.order = ['mortar'];
    }
    map[ing.id] = base;
  }
  return map;
}

export default function App() {
  const [auth, setAuth] = useState<AuthSession | null>(null);
  const [viewAsPlayerId, setViewAsPlayerId] = useState<string | null>(null);
  const [gameState, setGameState] = useState<ClientGameState | null>(null);

  // Master edit vs unlimited craft mode
  const [masterMode, setMasterMode] = useState<'edit' | 'craft'>('edit');
  const [masterToxBonus, setMasterToxBonus] = useState(0);

  // Board crafting state
  const [startSolventHexKey, setStartSolventHexKey] = useState<string>('');
  const [placed, setPlaced] = useState<PlacedIngredient[]>([]);
  const [selectedIngredientId, setSelectedIngredientId] = useState<string | null>(null);
  const [prepById, setPrepById] = useState<Record<string, PrepState>>({});
  const [chosenStartIndex, setChosenStartIndex] = useState(0);
  const [chosenRouteIndex, setChosenRouteIndex] = useState(0);
  const [pendingDashedPlacement, setPendingDashedPlacement] = useState<{
    ingredient: IngredientDefinition;
    prep: PrepState;
    anchorVertex: GridVertex;
    chosenStartIndex: number;
    shiftedPattern: IngredientPattern;
    selectedDashedIds: string[];
  } | null>(null);

  // UI state
  const [deckFilter, setDeckFilter] = useState<DeckFilter>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [ingredientSort, setIngredientSort] = useState<
    | 'default'
    | 'name_asc'
    | 'name_desc'
    | 'category'
    | 'toxicity_asc'
    | 'toxicity_desc'
    | 'count_desc'
    | 'elements_asc'
    | 'elements_desc'
  >('default');
  const [showAllSolvents, setShowAllSolvents] = useState(false);
  const [muted, setMuted] = useState(false);
  const [pan, setPan] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const [zoom, setZoom] = useState(1);
  const [hoveredVertex, setHoveredVertex] = useState<GridVertex | null>(null);
  const [feedbackToast, setFeedbackToast] = useState<string | null>(null);
  const [brewSuccessBanner, setBrewSuccessBanner] = useState<string | null>(null);
  const [isBrewing, setIsBrewing] = useState(false);

  // Drawers & Modals
  const [showMasterDrawer, setShowMasterDrawer] = useState(false);
  const [selectedMasterHex, setSelectedMasterHex] = useState<HexCell | null>(null);
  const [showBackpackModal, setShowBackpackModal] = useState(false);
  const [showRecipeBookModal, setShowRecipeBookModal] = useState(false);
  const [showRulesModal, setShowRulesModal] = useState(false);
  const [showIngredientBuilder, setShowIngredientBuilder] = useState(false);
  const [editingIngredient, setEditingIngredient] = useState<IngredientDefinition | null>(null);

  const [p2pStatus, setP2pStatus] = useState<P2PStatusSnapshot>(() =>
    gameTransport.getStatusSnapshot()
  );

  const showToast = useCallback((msg: string) => setFeedbackToast(msg), []);

  useEffect(() => {
    return gameTransport.subscribeStatus(setP2pStatus);
  }, []);

  useEffect(() => {
    if (!feedbackToast) return;
    const t = window.setTimeout(() => setFeedbackToast(null), 2800);
    return () => window.clearTimeout(t);
  }, [feedbackToast]);

  useEffect(() => {
    if (!brewSuccessBanner) return;
    const t = window.setTimeout(() => setBrewSuccessBanner(null), 3500);
    return () => window.clearTimeout(t);
  }, [brewSuccessBanner]);

  useEffect(() => {
    if (!auth) {
      setGameState(null);
      return;
    }
    return gameTransport.subscribeGameState(
      auth,
      viewAsPlayerId,
      (nextState) => setGameState(nextState),
      () => {
        gameTransport.teardownP2P();
        setAuth(null);
      }
    );
  }, [auth, viewAsPlayerId]);

  useEffect(() => {
    if (!gameState) return;
    setPrepById((prev) => {
      const defaults = buildPrepFromCatalog(gameState.ingredients);
      const merged: Record<string, PrepState> = {};
      for (const ing of gameState.ingredients) {
        merged[ing.id] = prev[ing.id] ?? defaults[ing.id];
      }
      return merged;
    });
  }, [gameState?.ingredients]);

  const activePlayer = gameState?.player ?? null;
  const isMasterCraft = auth?.role === 'master' && !viewAsPlayerId && masterMode === 'craft';
  const isPureMasterView = auth?.role === 'master' && !viewAsPlayerId && masterMode === 'edit';
  const isCraftingView = isMasterCraft || (!isPureMasterView && activePlayer !== null);
  const isBlindMode = !isMasterCraft;

  const categories = gameState?.categories ?? DEFAULT_CATEGORIES;
  const boardHexes = gameState?.boardHexes ?? {};
  const effectsCatalog = gameState?.effectsCatalog ?? {};
  const discoveredSet = useMemo(
    () => new Set(gameState?.discoveredHexKeys ?? []),
    [gameState?.discoveredHexKeys]
  );

  const solventEntries = useMemo(
    () => Object.values(boardHexes).filter((e) => e.kind === 'solvent'),
    [boardHexes]
  );

  useEffect(() => {
    if (!startSolventHexKey) return;
    const exists = solventEntries.some((s) => s.key === startSolventHexKey);
    if (!exists) {
      setStartSolventHexKey('');
    }
  }, [solventEntries, startSolventHexKey]);

  const startSolventEntry =
    startSolventHexKey && boardHexes[startSolventHexKey]?.kind === 'solvent'
      ? boardHexes[startSolventHexKey]
      : null;

  const startSolventHex = useMemo(
    () =>
      startSolventEntry
        ? buildHexCell(startSolventEntry.q, startSolventEntry.r, boardHexes)
        : null,
    [startSolventEntry, boardHexes]
  );

  const ingredients = gameState?.ingredients ?? [];
  const ingredientsById = useMemo(() => {
    const m = new Map<string, IngredientDefinition>();
    for (const ing of ingredients) m.set(ing.id, ing);
    return m;
  }, [ingredients]);

  const draftUsedCounts = useMemo(() => {
    const counts: Record<string, number> = {};
    for (const p of placed) {
      counts[p.ingredientId] = (counts[p.ingredientId] ?? 0) + 1;
    }
    return counts;
  }, [placed]);

  const getRemainingOwned = useCallback(
    (ingredientId: string): number => {
      if (isMasterCraft) return 999;
      if (!activePlayer) return 0;
      const total = activePlayer.inventory[ingredientId] ?? 0;
      const usedInDraft = draftUsedCounts[ingredientId] ?? 0;
      return Math.max(0, total - usedInDraft);
    },
    [isMasterCraft, activePlayer, draftUsedCounts]
  );

  const selectedIngredient = useMemo(() => {
    if (!selectedIngredientId || !isCraftingView) return null;
    if (getRemainingOwned(selectedIngredientId) <= 0) return null;
    return ingredientsById.get(selectedIngredientId) ?? null;
  }, [selectedIngredientId, isCraftingView, getRemainingOwned, ingredientsById]);

  const selectedPrep = useMemo(() => {
    if (!selectedIngredient) return getDefaultPrepState();
    return prepById[selectedIngredient.id] ?? getDefaultPrepState();
  }, [selectedIngredient, prepById]);

  useEffect(() => {
    setChosenStartIndex(0);
    setChosenRouteIndex(0);
    setPendingDashedPlacement(null);
  }, [selectedIngredientId]);

  useEffect(() => {
    setPendingDashedPlacement(null);
  }, [chosenStartIndex, masterMode, viewAsPlayerId]);

  const transformedSelectedPattern = useMemo(() => {
    if (!selectedIngredient) return null;
    return transformPattern(getIngredientPattern(selectedIngredient), selectedPrep);
  }, [selectedIngredient, selectedPrep]);

  const availableRoutes = useMemo(() => {
    if (!transformedSelectedPattern) return [];
    const safeStart =
      chosenStartIndex < transformedSelectedPattern.starts.length ? chosenStartIndex : 0;
    return enumeratePatternRoutes(transformedSelectedPattern, safeStart);
  }, [transformedSelectedPattern, chosenStartIndex]);

  const allowedStartParities = useMemo(() => {
    if (!transformedSelectedPattern || transformedSelectedPattern.starts.length === 0) return null;
    return Array.from(
      new Set(transformedSelectedPattern.starts.map((s) => getVertexParity(s.vx)))
    );
  }, [transformedSelectedPattern]);

  const chainState = useMemo(
    () => computeChainState(placed, startSolventHex),
    [placed, startSolventHex]
  );

  const { effects: effectStatuses, endSolvents: endSolventStatuses } = useMemo(
    () =>
      evaluateActiveHexes(
        chainState.touchedHexCoords,
        boardHexes,
        effectsCatalog,
        chainState.occupiedEdges,
        chainState.openEndpoints,
        startSolventHex?.key ?? null,
        chainState.benzeneHexKeys,
        chainState.blockedHexKeys
      ),
    [chainState, boardHexes, effectsCatalog, startSolventHex?.key]
  );

  const baseSolventCap = startSolventEntry?.toxicityCapacity ?? 3;
  const maxToxicityCapacity = isMasterCraft
    ? Math.max(0, baseSolventCap + masterToxBonus)
    : activePlayer
    ? Math.max(0, baseSolventCap + activePlayer.alchemistLevel + activePlayer.toxicityModifier)
    : baseSolventCap;
  const isOverToxic = chainState.totalToxicity > maxToxicityCapacity;

  const preview: PlacementPreview | null = useMemo(() => {
    if (!isCraftingView || pendingDashedPlacement || !selectedIngredient || !hoveredVertex) {
      return null;
    }
    const bestStart = resolveBestStartIndex(
      selectedIngredient,
      selectedPrep,
      hoveredVertex,
      placed,
      startSolventHex,
      chosenStartIndex,
      chosenRouteIndex
    );

    const activeStartPat =
      transformedSelectedPattern?.starts[bestStart] ?? transformedSelectedPattern?.starts[0];
    const inactiveStartVertices: GridVertex[] | undefined =
      transformedSelectedPattern &&
      activeStartPat &&
      transformedSelectedPattern.starts.length > 1
        ? transformedSelectedPattern.starts
            .map((s, idx) => ({ s, idx }))
            .filter(({ idx }) => idx !== bestStart)
            .map(({ s }) => {
              const vx = s.vx + (hoveredVertex.vx - activeStartPat.vx);
              const vy = s.vy + (hoveredVertex.vy - activeStartPat.vy);
              return { vx, vy, key: `${vx},${vy}` };
            })
        : undefined;

    if (transformedSelectedPattern && hasDashedElements(transformedSelectedPattern)) {
      if (!activeStartPat) {
        return validatePatternPlacement(
          selectedIngredient,
          selectedPrep,
          hoveredVertex,
          placed,
          startSolventHex,
          bestStart,
          chosenRouteIndex
        );
      }
      const fullShifted = shiftRouteToAnchor(
        {
          segments: transformedSelectedPattern.segments,
          benzeneRings: transformedSelectedPattern.benzeneRings,
          startVertex: activeStartPat,
          finishVertices: transformedSelectedPattern.finishes,
        },
        hoveredVertex
      );
      const preCheck = validatePatternPlacement(
        selectedIngredient,
        selectedPrep,
        hoveredVertex,
        placed,
        startSolventHex,
        bestStart,
        0,
        []
      );
      const anchorOrPrepBlocked =
        preCheck.reason === 'NO_SOLVENT' ||
        preCheck.reason === 'MISSING_MANDATORY_PREP' ||
        preCheck.reason === 'CIRCUIT_CLOSED' ||
        preCheck.reason === 'NOT_ON_ENTRY' ||
        preCheck.reason === 'PARITY_MISMATCH' ||
        preCheck.reason === 'SPLIT_LIMIT';

      if (anchorOrPrepBlocked) {
        return {
          ...preCheck,
          valid: false,
          segments: fullShifted.segments,
          benzeneRings: fullShifted.benzeneRings,
          vertices: fullShifted.vertices,
          edgeKeys: fullShifted.edgeKeys,
          wavyEdgeKeys: fullShifted.wavyEdgeKeys,
          gapEdgeKeys: fullShifted.gapEdgeKeys,
          blockedHexKeys: fullShifted.blockedHexKeys,
          finishVertices: fullShifted.finishVertices,
          endVertex: fullShifted.finishVertices[0] ?? hoveredVertex,
          inactiveStartVertices,
        };
      }

      const pathCheck = hasNonOverlappingDashedPath(
        transformedSelectedPattern,
        bestStart,
        hoveredVertex,
        chainState.occupiedEdges
      );
      const closesCircuit =
        fullShifted.finishVertices.length > 0 &&
        fullShifted.finishVertices.every((fv) => chainState.occupiedNonGapVertices.has(fv.key));

      return {
        ...preCheck,
        valid: pathCheck.ok,
        reason: pathCheck.ok ? undefined : 'EDGE_OVERLAP',
        reasonText: pathCheck.ok
          ? undefined
          : pathCheck.solidOverlaps
          ? 'Нельзя накладывать грань одного ингредиента на грань другого'
          : 'Нет доступного пути пунктира без пересечений',
        segments: fullShifted.segments,
        benzeneRings: fullShifted.benzeneRings,
        vertices: fullShifted.vertices,
        edgeKeys: fullShifted.edgeKeys,
        wavyEdgeKeys: fullShifted.wavyEdgeKeys,
        gapEdgeKeys: fullShifted.gapEdgeKeys,
        blockedHexKeys: fullShifted.blockedHexKeys,
        finishVertices: fullShifted.finishVertices,
        endVertex: fullShifted.finishVertices[0] ?? hoveredVertex,
        closesCircuit,
        inactiveStartVertices,
      };
    }

    const baseRes = validatePatternPlacement(
      selectedIngredient,
      selectedPrep,
      hoveredVertex,
      placed,
      startSolventHex,
      bestStart,
      chosenRouteIndex
    );
    return inactiveStartVertices
      ? { ...baseRes, inactiveStartVertices }
      : baseRes;
  }, [
    isCraftingView,
    pendingDashedPlacement,
    selectedIngredient,
    selectedPrep,
    transformedSelectedPattern,
    hoveredVertex,
    placed,
    startSolventHex,
    chainState.occupiedEdges,
    chainState.occupiedNonGapVertices,
    chosenStartIndex,
    chosenRouteIndex,
  ]);

  const pendingDashedValidation = useMemo(() => {
    if (!pendingDashedPlacement) return null;
    return validatePatternPlacement(
      pendingDashedPlacement.ingredient,
      pendingDashedPlacement.prep,
      pendingDashedPlacement.anchorVertex,
      placed,
      startSolventHex,
      pendingDashedPlacement.chosenStartIndex,
      0,
      pendingDashedPlacement.selectedDashedIds
    );
  }, [pendingDashedPlacement, placed, startSolventHex]);

  const interactiveDashedDraft = useMemo(() => {
    if (!pendingDashedPlacement || !pendingDashedValidation) return null;
    const style = getCategoryStyle(pendingDashedPlacement.ingredient.category, categories);
    const conflictingIds = getConflictingDashedIds(
      pendingDashedPlacement.shiftedPattern,
      chainState.occupiedEdges
    );
    return {
      shiftedPattern: pendingDashedPlacement.shiftedPattern,
      anchorVertex: pendingDashedPlacement.anchorVertex,
      selectedDashedIds: new Set(pendingDashedPlacement.selectedDashedIds),
      conflictingIds,
      valid: pendingDashedValidation.valid,
      color: style.accent,
      onToggleDashedId: (id: string) => {
        if (!pendingDashedPlacement.selectedDashedIds.includes(id) && conflictingIds.has(id)) {
          soundEngine.playError();
          showToast('Нельзя выбрать пунктир: грань пересекается с уже выложенным ингредиентом');
          return;
        }
        setPendingDashedPlacement((prev) => {
          if (!prev) return null;
          const exists = prev.selectedDashedIds.includes(id);
          soundEngine.playRotate();
          return {
            ...prev,
            selectedDashedIds: exists
              ? prev.selectedDashedIds.filter((x) => x !== id)
              : [...prev.selectedDashedIds, id],
          };
        });
      },
    };
  }, [
    pendingDashedPlacement,
    pendingDashedValidation,
    categories,
    chainState.occupiedEdges,
    showToast,
  ]);

  const previewEffects = useMemo(() => {
    const activePreview = pendingDashedValidation ?? preview;
    if (!activePreview || !activePreview.valid) return null;
    const nextEdges = new Set(chainState.occupiedEdges);
    for (const e of activePreview.edgeKeys) nextEdges.add(e);
    const nextBenzene = new Set(chainState.benzeneHexKeys);
    for (const r of activePreview.benzeneRings) nextBenzene.add(`${r.q},${r.r}`);
    const nextBlocked = new Set(chainState.blockedHexKeys);
    for (const b of activePreview.blockedHexKeys) nextBlocked.add(b);
    const { effects } = evaluateActiveHexes(
      chainState.touchedHexCoords,
      boardHexes,
      effectsCatalog,
      nextEdges,
      activePreview.finishVertices,
      startSolventHex?.key ?? null,
      nextBenzene,
      nextBlocked
    );
    return effects;
  }, [pendingDashedValidation, preview, chainState, boardHexes, effectsCatalog, startSolventHex?.key]);

  const handleZoomChange = useCallback(
    (nextZoomRaw: number, centerOffset?: { dx: number; dy: number }) => {
      const nextZoom = Math.min(1.85, Math.max(0.42, nextZoomRaw));
      if (centerOffset) {
        const worldX = centerOffset.dx / zoom - pan.x;
        const worldY = centerOffset.dy / zoom - pan.y;
        setPan({
          x: centerOffset.dx / nextZoom - worldX,
          y: centerOffset.dy / nextZoom - worldY,
        });
      }
      setZoom(nextZoom);
    },
    [pan, zoom]
  );

  const handleCenterView = useCallback(() => {
    if (startSolventHex) {
      setPan({ x: -startSolventHex.cx, y: -startSolventHex.cy });
    } else {
      setPan({ x: 0, y: 0 });
    }
    setZoom(1);
  }, [startSolventHex]);

  const handleSelectSolvent = useCallback(
    (hexKey: string) => {
      if (placed.length > 0) {
        showToast('Сначала сбросьте или отмените текущий рецепт');
        soundEngine.playError();
        return;
      }
      const entry = boardHexes[hexKey];
      if (!entry || entry.kind !== 'solvent') return;
      setStartSolventHexKey(hexKey);
      setShowAllSolvents(false);
      const cell = buildHexCell(entry.q, entry.r, boardHexes);
      setPan({ x: -cell.cx, y: -cell.cy });
      soundEngine.playRotate();
    },
    [boardHexes, placed.length, showToast]
  );

  const handleToggleMortar = useCallback(
    (mode: MortarTrimMode) => {
      if (!selectedIngredient) return;
      const cur = prepById[selectedIngredient.id] ?? getDefaultPrepState();
      const check = canTogglePrep(cur, 'mortar');
      if (!check.allowed) {
        soundEngine.playError();
        if (check.reason) showToast(check.reason);
        return;
      }
      if (cur.mortarTrim === mode && selectedIngredient.mandatoryPrep === 'mortar') {
        showToast('Перемол обязателен для этого ингредиента');
        soundEngine.playError();
        return;
      }
      const nextTrim = cur.mortarTrim === mode ? null : mode;
      const nextOrder =
        nextTrim === null
          ? cur.order.filter((x) => x !== 'mortar')
          : cur.order.includes('mortar')
          ? cur.order
          : [...cur.order, 'mortar' as PrepType];
      setPrepById((prev) => ({
        ...prev,
        [selectedIngredient.id]: { ...cur, mortarTrim: nextTrim, order: nextOrder },
      }));
      setPendingDashedPlacement(null);
      setChosenRouteIndex(0);
      soundEngine.playRotate();
    },
    [selectedIngredient, prepById, showToast]
  );

  const handleToggleDry = useCallback(() => {
    if (!selectedIngredient) return;
    const cur = prepById[selectedIngredient.id] ?? getDefaultPrepState();
    const check = canTogglePrep(cur, 'dry');
    if (!check.allowed) {
      soundEngine.playError();
      if (check.reason) showToast(check.reason);
      return;
    }
    if (cur.dry && selectedIngredient.mandatoryPrep === 'dry') {
      showToast('Сушка обязательна для этого ингредиента');
      soundEngine.playError();
      return;
    }
    const nextDry = !cur.dry;
    const nextOrder = nextDry
      ? [...cur.order.filter((x) => x !== 'dry'), 'dry' as PrepType]
      : cur.order.filter((x) => x !== 'dry');
    setPrepById((prev) => ({
      ...prev,
      [selectedIngredient.id]: { ...cur, dry: nextDry, order: nextOrder },
    }));
    setPendingDashedPlacement(null);
    setChosenRouteIndex(0);
    soundEngine.playRotate();
  }, [selectedIngredient, prepById, showToast]);

  const handleToggleEther = useCallback(() => {
    if (!selectedIngredient) return;
    const cur = prepById[selectedIngredient.id] ?? getDefaultPrepState();
    const check = canTogglePrep(cur, 'ether');
    if (!check.allowed) {
      soundEngine.playError();
      if (check.reason) showToast(check.reason);
      return;
    }
    if (cur.ether && selectedIngredient.mandatoryPrep === 'ether') {
      showToast('Эфир обязателен для этого ингредиента');
      soundEngine.playError();
      return;
    }
    const nextEther = !cur.ether;
    const nextOrder = nextEther
      ? [...cur.order.filter((x) => x !== 'ether'), 'ether' as PrepType]
      : cur.order.filter((x) => x !== 'ether');
    setPrepById((prev) => ({
      ...prev,
      [selectedIngredient.id]: { ...cur, ether: nextEther, order: nextOrder },
    }));
    setPendingDashedPlacement(null);
    setChosenStartIndex(0);
    setChosenRouteIndex(0);
    soundEngine.playRotate();
  }, [selectedIngredient, prepById, showToast]);

  const handleClickBoard = useCallback(
    (vertex: GridVertex | null, clickedHex: HexCell) => {
      if (isPureMasterView) {
        setSelectedMasterHex(clickedHex);
        setShowMasterDrawer(true);
        return;
      }

      if (!isCraftingView || pendingDashedPlacement) return;

      if (placed.length === 0 && clickedHex.entry?.kind === 'solvent' && (!startSolventHex || !selectedIngredient || !vertex)) {
        handleSelectSolvent(clickedHex.key);
        return;
      }

      if (!startSolventHex) {
        soundEngine.playError();
        showToast('Сначала выберите стартовый растворитель на карте или среди карточек внизу');
        return;
      }

      if (!selectedIngredient) {
        showToast('Выберите ингредиент на нижней панели');
        return;
      }

      if (!vertex) return;

      const bestStart = resolveBestStartIndex(
        selectedIngredient,
        selectedPrep,
        vertex,
        placed,
        startSolventHex,
        chosenStartIndex,
        chosenRouteIndex
      );

      if (transformedSelectedPattern && hasDashedElements(transformedSelectedPattern)) {
        const startPatV = transformedSelectedPattern.starts[bestStart];
        if (!startPatV) {
          soundEngine.playError();
          showToast('У ингредиента не задана точка старта');
          return;
        }
        const preCheck = validatePatternPlacement(
          selectedIngredient,
          selectedPrep,
          vertex,
          placed,
          startSolventHex,
          bestStart,
          0,
          []
        );
        if (
          preCheck.reason === 'NO_SOLVENT' ||
          preCheck.reason === 'MISSING_MANDATORY_PREP' ||
          preCheck.reason === 'CIRCUIT_CLOSED' ||
          preCheck.reason === 'NOT_ON_ENTRY' ||
          preCheck.reason === 'PARITY_MISMATCH' ||
          preCheck.reason === 'SPLIT_LIMIT'
        ) {
          soundEngine.playError();
          if (preCheck.reasonText) showToast(preCheck.reasonText);
          return;
        }
        const pathCheck = hasNonOverlappingDashedPath(
          transformedSelectedPattern,
          bestStart,
          vertex,
          chainState.occupiedEdges
        );
        if (!pathCheck.ok) {
          soundEngine.playError();
          showToast(
            pathCheck.solidOverlaps
              ? 'Нельзя накладывать грань одного ингредиента на грань другого'
              : 'Все пути пунктира пересекаются с выложенными ингредиентами'
          );
          return;
        }
        if (getVertexParity(startPatV.vx) !== getVertexParity(vertex.vx)) {
          soundEngine.playError();
          showToast(
            placed.length === 0
              ? 'Угол не совпадает со стартом схемы — выберите другой угол растворителя'
              : 'Направление не стыкуется с узлом — примените сушку, перемол, эфир или выберите другой старт'
          );
          return;
        }
        setPendingDashedPlacement({
          ingredient: selectedIngredient,
          prep: { ...selectedPrep, order: [...selectedPrep.order] },
          anchorVertex: vertex,
          chosenStartIndex: bestStart,
          shiftedPattern: shiftPatternToAnchor(transformedSelectedPattern, bestStart, vertex),
          selectedDashedIds: [],
        });
        soundEngine.playRotate();
        return;
      }

      const check = validatePatternPlacement(
        selectedIngredient,
        selectedPrep,
        vertex,
        placed,
        startSolventHex,
        bestStart,
        chosenRouteIndex
      );

      if (!check.valid) {
        soundEngine.playError();
        if (check.reasonText) showToast(check.reasonText);
        return;
      }

      const style = getCategoryStyle(selectedIngredient.category, categories);
      const nextStep: PlacedIngredient = {
        stepIndex: placed.length,
        ingredientId: selectedIngredient.id,
        startVertex: check.startVertex,
        endVertex: check.endVertex,
        finishVertices: check.finishVertices,
        anchorFromEndpointKey: check.anchorFromEndpointKey,
        anchorFromWavyEdgeKey: check.anchorFromWavyEdgeKey,
        chosenStartIndex: bestStart,
        chosenRouteIndex,
        segments: check.segments,
        benzeneRings: check.benzeneRings,
        vertices: check.vertices,
        edgeKeys: check.edgeKeys,
        wavyEdgeKeys: check.wavyEdgeKeys,
        gapEdgeKeys: check.gapEdgeKeys,
        blockedHexKeys: check.blockedHexKeys,
        prep: { ...selectedPrep, order: [...selectedPrep.order] },
        toxicity: selectedIngredient.toxicity,
        color: style.accent,
      };

      setPlaced((prev) => [...prev, nextStep]);
      soundEngine.playPlace(false);
    },
    [
      isPureMasterView,
      isCraftingView,
      pendingDashedPlacement,
      placed,
      selectedIngredient,
      transformedSelectedPattern,
      selectedPrep,
      startSolventHex,
      chainState.occupiedEdges,
      chosenStartIndex,
      chosenRouteIndex,
      categories,
      handleSelectSolvent,
      showToast,
    ]
  );

  const handleCommitDashedPlacement = useCallback(() => {
    if (!pendingDashedPlacement || !pendingDashedValidation) return;
    if (!pendingDashedValidation.valid) {
      soundEngine.playError();
      if (pendingDashedValidation.reasonText) {
        showToast(pendingDashedValidation.reasonText);
      }
      return;
    }

    const { ingredient, prep, chosenStartIndex: sIdx, selectedDashedIds } = pendingDashedPlacement;
    const style = getCategoryStyle(ingredient.category, categories);
    const nextStep: PlacedIngredient = {
      stepIndex: placed.length,
      ingredientId: ingredient.id,
      startVertex: pendingDashedValidation.startVertex,
      endVertex: pendingDashedValidation.endVertex,
      finishVertices: pendingDashedValidation.finishVertices,
      anchorFromEndpointKey: pendingDashedValidation.anchorFromEndpointKey,
      anchorFromWavyEdgeKey: pendingDashedValidation.anchorFromWavyEdgeKey,
      chosenStartIndex: sIdx,
      chosenRouteIndex: 0,
      chosenDashedIds: [...selectedDashedIds],
      segments: pendingDashedValidation.segments,
      benzeneRings: pendingDashedValidation.benzeneRings,
      vertices: pendingDashedValidation.vertices,
      edgeKeys: pendingDashedValidation.edgeKeys,
      wavyEdgeKeys: pendingDashedValidation.wavyEdgeKeys,
      gapEdgeKeys: pendingDashedValidation.gapEdgeKeys,
      blockedHexKeys: pendingDashedValidation.blockedHexKeys,
      prep,
      toxicity: ingredient.toxicity,
      color: style.accent,
    };

    setPlaced((prev) => [...prev, nextStep]);
    setPendingDashedPlacement(null);
    soundEngine.playPlace(false);
  }, [pendingDashedPlacement, pendingDashedValidation, categories, placed.length, showToast]);

  const handleUndo = useCallback(() => {
    if (pendingDashedPlacement) {
      setPendingDashedPlacement(null);
      soundEngine.playUndo();
      return;
    }
    if (placed.length === 0) return;
    const removed = placed[placed.length - 1];
    setPlaced((prev) => prev.slice(0, -1));
    setSelectedIngredientId(removed.ingredientId);
    soundEngine.playUndo();
  }, [pendingDashedPlacement, placed]);

  const handleReset = useCallback(() => {
    setPendingDashedPlacement(null);
    setPlaced([]);
    soundEngine.playUndo();
  }, []);

  const handleBrewPotion = async () => {
    if (!auth || !startSolventHex || placed.length === 0 || isBrewing) return;
    if (!isMasterCraft && !activePlayer) return;
    setIsBrewing(true);
    try {
      const res = await gameTransport.apiFetch('/api/potions/brew', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${auth.token}`,
        },
        body: JSON.stringify({
          ...(isMasterCraft
            ? { masterCraft: true, alchemistLevel: 0, toxicityModifier: masterToxBonus }
            : { playerId: activePlayer!.id }),
          startSolventHexKey: startSolventHex.key,
          steps: placed.map((p) => ({
            ingredientId: p.ingredientId,
            prep: p.prep,
            startVertex: p.startVertex,
            chosenStartIndex: p.chosenStartIndex,
            chosenRouteIndex: p.chosenRouteIndex,
            chosenDashedIds: p.chosenDashedIds,
          })),
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        soundEngine.playError();
        showToast(data?.error || 'Не удалось приготовить зелье');
        setIsBrewing(false);
        return;
      }
      soundEngine.playBrew();
      setPendingDashedPlacement(null);
      setPlaced([]);
      setSelectedIngredientId(null);
      setBrewSuccessBanner(
        isMasterCraft
          ? data.savedToMasterBook
            ? `Создано: «${data.potion?.title ?? 'Зелье'}» (добавлено в книгу Мастера)`
            : data.duplicateInMasterBook
            ? `Рецепт «${data.potion?.title ?? 'Зелье'}» уже есть в книге Мастера`
            : `Рассчитано: «${data.potion?.title ?? 'Зелье'}»`
          : data.potion?.revealedAt
          ? `Сварено по известному рецепту: «${data.potion.title}»`
          : 'Отвар сварен и записан в Книгу рецептов (эффекты пока скрыты)'
      );
    } catch {
      soundEngine.playError();
      showToast('Ошибка связи с сервером');
    } finally {
      setIsBrewing(false);
    }
  };

  const handleApplyPotion = async (potionId: string) => {
    if (!auth) return;
    const res = await gameTransport.apiFetch(`/api/potions/${potionId}/apply`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${auth.token}` },
    });
    if (res.ok) {
      const data = (await res.json()) as {
        potion?: PublicBrewedPotion;
        removedEmptyFromBook?: boolean;
      };
      soundEngine.playBrew();
      if (data.removedEmptyFromBook) {
        showToast('Пустой отвар применён и израсходован — запись удалена из книги рецептов');
      } else if (data.potion?.isPurePoison) {
        setBrewSuccessBanner(
          `Зелье применено и исчезло: чистый яд (${data.potion.totalToxicity}/${data.potion.maxCapacity})`
        );
      } else {
        const effText = (data.potion?.effects ?? [])
          .map((e) => `${e.name} Ур. ${e.level}`)
          .join(', ');
        const solvText = data.potion?.transmutedSolvent
          ? `Трансмутация: ${data.potion.transmutedSolvent.name} Ур. ${data.potion.transmutedSolvent.level}`
          : '';
        const summary = [effText, solvText].filter(Boolean).join(' · ');
        setBrewSuccessBanner(
          summary
            ? `Зелье применено (${summary}) и израсходовано из инвентаря`
            : 'Зелье применено! Эффекты раскрыты на поле и в книге.'
        );
      }
    }
  };

  const handleDeletePotion = async (potionId: string) => {
    if (!auth) return;
    const res = await gameTransport.apiFetch(`/api/potions/${potionId}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${auth.token}` },
    });
    if (res.ok) {
      soundEngine.playUndo();
      showToast('Зелье удалено из инвентаря');
    }
  };

  const handleSavePlayerRecipe = async (name: string, notes: string) => {
    if (!auth || !activePlayer || !startSolventHex || placed.length === 0) return;
    const res = await gameTransport.apiFetch('/api/recipes', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${auth.token}`,
      },
      body: JSON.stringify({
        playerId: activePlayer.id,
        name,
        notes,
        startSolventHexKey: startSolventHex.key,
          steps: placed.map((p) => ({
          ingredientId: p.ingredientId,
          prep: p.prep,
          startVertex: p.startVertex,
          chosenStartIndex: p.chosenStartIndex,
          chosenRouteIndex: p.chosenRouteIndex,
          chosenDashedIds: p.chosenDashedIds,
        })),
      }),
    });
    if (res.ok) {
      const data = (await res.json()) as { duplicate?: boolean };
      if (data.duplicate) {
        showToast('Такой рецепт уже есть в вашей книге');
      } else {
        soundEngine.playPlace(true);
        showToast(`Рецепт «${name}» сохранён в книгу`);
      }
    }
  };

  const handleUpdatePlayerRecipe = async (
    recipeId: string,
    patch: { name?: string; notes?: string; isFavorite?: boolean; folderId?: string | null }
  ) => {
    if (!auth || !activePlayer) return;
    const res = await gameTransport.apiFetch(`/api/recipes/${recipeId}`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${auth.token}`,
      },
      body: JSON.stringify({ playerId: activePlayer.id, ...patch }),
    });
    if (res.ok && (patch.name !== undefined || patch.notes !== undefined)) {
      showToast('Запись обновлена');
    }
  };

  const handleDeletePlayerRecipe = async (recipeId: string, ownerId?: string) => {
    if (!auth) return;
    const targetPlayerId = ownerId ?? activePlayer?.id;
    if (!targetPlayerId && auth.role !== 'player') return;
    const qs = targetPlayerId ? `?playerId=${encodeURIComponent(targetPlayerId)}` : '';
    const res = await gameTransport.apiFetch(`/api/recipes/${recipeId}${qs}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${auth.token}` },
    });
    if (res.ok) {
      soundEngine.playUndo();
      showToast('Рецепт удалён из книги');
    }
  };

  const handleSaveMasterRecipe = async (name: string, notes: string) => {
    if (!auth || !startSolventHex || placed.length === 0) return;
    const res = await gameTransport.apiFetch('/api/master/recipes', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${auth.token}`,
      },
      body: JSON.stringify({
        name,
        notes,
        startSolventHexKey: startSolventHex.key,
        steps: placed.map((p) => ({
          ingredientId: p.ingredientId,
          prep: p.prep,
          startVertex: p.startVertex,
          chosenStartIndex: p.chosenStartIndex,
          chosenRouteIndex: p.chosenRouteIndex,
          chosenDashedIds: p.chosenDashedIds,
        })),
      }),
    });
    if (res.ok) {
      const data = (await res.json()) as { duplicate?: boolean };
      if (data.duplicate) {
        showToast('Такой рецепт уже есть в книге Мастера');
      } else {
        soundEngine.playPlace(true);
        showToast(`Рецепт «${name}» добавлен в книгу Мастера`);
      }
    }
  };

  const handleUpdateMasterRecipe = async (
    recipeId: string,
    patch: { name?: string; notes?: string; isFavorite?: boolean; folderId?: string | null }
  ) => {
    if (!auth) return;
    const res = await gameTransport.apiFetch(`/api/master/recipes/${recipeId}`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${auth.token}`,
      },
      body: JSON.stringify(patch),
    });
    if (res.ok && (patch.name !== undefined || patch.notes !== undefined)) {
      showToast('Запись Мастера обновлена');
    }
  };

  const handleDeleteMasterRecipe = async (recipeId: string) => {
    if (!auth) return;
    const res = await gameTransport.apiFetch(`/api/master/recipes/${recipeId}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${auth.token}` },
    });
    if (res.ok) {
      soundEngine.playUndo();
      showToast('Рецепт удалён из книги Мастера');
    }
  };

  const handleCreateFolder = async (isMasterBook: boolean, name: string) => {
    if (!auth) return;
    const url = isMasterBook ? '/api/master/recipes/folders' : '/api/recipes/folders';
    const body = isMasterBook
      ? { name }
      : { name, playerId: activePlayer?.id };
    const res = await gameTransport.apiFetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${auth.token}`,
      },
      body: JSON.stringify(body),
    });
    if (res.ok) {
      showToast(`Папка «${name}» создана`);
    }
  };

  const handleDeleteFolder = async (isMasterBook: boolean, folderId: string) => {
    if (!auth) return;
    const url = isMasterBook
      ? `/api/master/recipes/folders/${folderId}`
      : `/api/recipes/folders/${folderId}?playerId=${encodeURIComponent(activePlayer?.id ?? '')}`;
    await gameTransport.apiFetch(url, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${auth.token}` },
    });
  };

  const handleGrantMasterRecipe = async (recipeId: string, playerId: string) => {
    if (!auth) return;
    const res = await gameTransport.apiFetch(`/api/master/recipes/${recipeId}/grant`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${auth.token}`,
      },
      body: JSON.stringify({ playerId }),
    });
    if (res.ok) {
      const data = (await res.json()) as { duplicate?: boolean };
      const targetName = gameState?.allPlayers.find((p) => p.id === playerId)?.name ?? 'игроку';
      if (data.duplicate) {
        showToast(`У игрока ${targetName} уже есть этот рецепт`);
      } else {
        showToast(`Рецепт выдан: ${targetName}`);
      }
    }
  };

  const handleRevealPlayerRecipe = async (playerId: string, recipeId: string) => {
    if (!auth) return;
    const res = await gameTransport.apiFetch(
      `/api/master/players/${encodeURIComponent(playerId)}/recipes/${encodeURIComponent(recipeId)}/reveal`,
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${auth.token}` },
      }
    );
    if (res.ok) {
      soundEngine.playPlace(true);
      showToast('Эффекты рецепта раскрыты игроку');
    } else {
      const data = await res.json().catch(() => ({}));
      showToast(data?.error || 'Не удалось раскрыть эффекты рецепта');
    }
  };

  const handleRevealPotion = async (potionId: string) => {
    if (!auth) return;
    const res = await gameTransport.apiFetch(
      `/api/master/potions/${encodeURIComponent(potionId)}/reveal`,
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${auth.token}` },
      }
    );
    if (res.ok) {
      soundEngine.playPlace(true);
      showToast('Свойства зелья раскрыты игроку');
    } else {
      const data = await res.json().catch(() => ({}));
      showToast(data?.error || 'Не удалось раскрыть свойства зелья');
    }
  };

  const handleCopyToMasterBook = async (recipe: SavedRecipePreset, ownerName: string) => {
    if (!auth) return;
    if (recipe.linkedPotionId) {
      const res = await gameTransport.apiFetch(
        `/api/master/potions/${recipe.linkedPotionId}/save-to-book`,
        {
          method: 'POST',
          headers: { Authorization: `Bearer ${auth.token}` },
        }
      );
      if (res.ok) {
        const data = (await res.json()) as { duplicate?: boolean };
        showToast(
          data.duplicate ? 'Такой рецепт уже есть в книге Мастера' : 'Сохранено в книгу Мастера'
        );
        return;
      }
    }
    const res = await gameTransport.apiFetch('/api/master/recipes', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${auth.token}`,
      },
      body: JSON.stringify({
        name: recipe.name,
        notes: recipe.notes || `От алхимика ${ownerName}`,
        startSolventHexKey: recipe.startSolventHexKey,
        steps: recipe.steps,
      }),
    });
    if (res.ok) {
      const data = (await res.json()) as { duplicate?: boolean };
      showToast(
        data.duplicate ? 'Такой рецепт уже есть в книге Мастера' : 'Сохранено в книгу Мастера'
      );
    }
  };

  const handleLoadRecipe = (recipe: SavedRecipePreset) => {
    if (!activePlayer && !isMasterCraft) return;
    const solventEntry = boardHexes[recipe.startSolventHexKey];
    if (!solventEntry || solventEntry.kind !== 'solvent') {
      showToast('Стартовый растворитель из пресета недоступен');
      soundEngine.playError();
      return;
    }

    if (!isMasterCraft && activePlayer) {
      const needed: Record<string, number> = {};
      for (const s of recipe.steps) {
        needed[s.ingredientId] = (needed[s.ingredientId] ?? 0) + 1;
      }
      for (const [ingId, cnt] of Object.entries(needed)) {
        if ((activePlayer.inventory[ingId] ?? 0) < cnt) {
          const ingName = ingredientsById.get(ingId)?.name ?? ingId;
          showToast(`Не хватает «${ingName}» (нужно ${cnt})`);
          soundEngine.playError();
          return;
        }
      }
    }

    const sHex = buildHexCell(solventEntry.q, solventEntry.r, boardHexes);
    const built: PlacedIngredient[] = [];
    for (let i = 0; i < recipe.steps.length; i++) {
      const step = recipe.steps[i];
      const ing = ingredientsById.get(step.ingredientId);
      if (!ing) {
        showToast('Один из ингредиентов пресета удалён');
        soundEngine.playError();
        return;
      }
      const startIdx = step.chosenStartIndex ?? 0;
      const routeIdx = step.chosenRouteIndex ?? 0;
      const check = validatePatternPlacement(
        ing,
        step.prep,
        step.startVertex,
        built,
        sHex,
        startIdx,
        routeIdx,
        step.chosenDashedIds
      );
      if (!check.valid) {
        showToast(check.reasonText || 'Схема пресета не может быть размещена');
        soundEngine.playError();
        return;
      }
      built.push({
        stepIndex: i,
        ingredientId: ing.id,
        startVertex: check.startVertex,
        endVertex: check.endVertex,
        finishVertices: check.finishVertices,
        anchorFromEndpointKey: check.anchorFromEndpointKey,
        anchorFromWavyEdgeKey: check.anchorFromWavyEdgeKey,
        chosenStartIndex: startIdx,
        chosenRouteIndex: routeIdx,
        chosenDashedIds: step.chosenDashedIds,
        segments: check.segments,
        benzeneRings: check.benzeneRings,
        vertices: check.vertices,
        edgeKeys: check.edgeKeys,
        wavyEdgeKeys: check.wavyEdgeKeys,
        gapEdgeKeys: check.gapEdgeKeys,
        blockedHexKeys: check.blockedHexKeys,
        prep: step.prep,
        toxicity: ing.toxicity,
        color: getCategoryStyle(ing.category, categories).accent,
      });
    }

    setPendingDashedPlacement(null);
    setStartSolventHexKey(recipe.startSolventHexKey);
    setShowAllSolvents(false);
    setPlaced(built);
    setPan({ x: -sHex.cx, y: -sHex.cy });
    soundEngine.playPlace(true);
  };

  const handleCycleStart = useCallback(() => {
    if (!transformedSelectedPattern || transformedSelectedPattern.starts.length <= 1) return;
    const total = transformedSelectedPattern.starts.length;
    const nextIdx = (chosenStartIndex + 1) % total;
    setChosenStartIndex(nextIdx);
    setChosenRouteIndex(0);
    soundEngine.playRotate();
    showToast(`Точка старта: ${nextIdx + 1} из ${total}`);
  }, [transformedSelectedPattern, chosenStartIndex, showToast]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setPendingDashedPlacement(null);
        setShowRulesModal(false);
        setShowRecipeBookModal(false);
        setShowBackpackModal(false);
        setShowIngredientBuilder(false);
        return;
      }
      if (
        e.target instanceof HTMLInputElement ||
        e.target instanceof HTMLTextAreaElement ||
        e.target instanceof HTMLSelectElement
      ) {
        return;
      }
      if (
        e.code === 'KeyR' &&
        !e.ctrlKey &&
        !e.metaKey &&
        isCraftingView &&
        !pendingDashedPlacement &&
        transformedSelectedPattern &&
        transformedSelectedPattern.starts.length > 1
      ) {
        e.preventDefault();
        handleCycleStart();
        return;
      }
      if (e.key === 'Tab' && availableRoutes.length > 1) {
        e.preventDefault();
        setChosenRouteIndex((idx) => (idx + 1) % availableRoutes.length);
        soundEngine.playRotate();
        return;
      }
      if (((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') || e.key.toLowerCase() === 'z') {
        e.preventDefault();
        handleUndo();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    handleUndo,
    handleCycleStart,
    isCraftingView,
    pendingDashedPlacement,
    transformedSelectedPattern,
    availableRoutes.length,
  ]);

  const toggleMute = () => {
    const next = !muted;
    soundEngine.muted = next;
    setMuted(next);
  };

  if (!auth) {
    return (
      <LoginGate
        onSuccess={(session) => {
          setAuth(session);
          setViewAsPlayerId(null);
          if (session.role === 'master') {
            setShowMasterDrawer(true);
          }
        }}
      />
    );
  }

  const qNorm = searchQuery.trim().toLowerCase();
  const filteredSolvents = solventEntries.filter((s) =>
    qNorm === '' ? true : (s.solventName || '').toLowerCase().includes(qNorm)
  );
  const visibleSolvents =
    startSolventEntry && !showAllSolvents
      ? filteredSolvents.filter((s) => s.key === startSolventEntry.key)
      : filteredSolvents;
  const showSolvents =
    (deckFilter === 'all' || deckFilter === 'solvent') && visibleSolvents.length > 0;

  // Strictly hide ingredients when player has 0 remaining!
  const filteredIngredients = ingredients.filter((ing) => {
    if (getRemainingOwned(ing.id) <= 0) return false;
    if (deckFilter === 'solvent') return false;
    if (deckFilter !== 'all' && ing.category !== deckFilter) return false;
    if (!qNorm) return true;
    return (
      ing.name.toLowerCase().includes(qNorm) ||
      ing.categoryLabel.toLowerCase().includes(qNorm) ||
      ing.description.toLowerCase().includes(qNorm)
    );
  });

  const sortedFilteredIngredients =
    ingredientSort === 'default'
      ? filteredIngredients
      : [...filteredIngredients].sort((a, b) => {
          const getElCount = (ing: IngredientDefinition) => {
            const p = getIngredientPattern(ing);
            return p.segments.length + p.benzeneRings.length * 6;
          };
          switch (ingredientSort) {
            case 'name_asc':
              return a.name.localeCompare(b.name, 'ru');
            case 'name_desc':
              return b.name.localeCompare(a.name, 'ru');
            case 'category': {
              const catCmp = a.categoryLabel.localeCompare(b.categoryLabel, 'ru');
              return catCmp !== 0 ? catCmp : a.name.localeCompare(b.name, 'ru');
            }
            case 'toxicity_asc':
              return a.toxicity - b.toxicity || a.name.localeCompare(b.name, 'ru');
            case 'toxicity_desc':
              return b.toxicity - a.toxicity || a.name.localeCompare(b.name, 'ru');
            case 'count_desc':
              return (
                getRemainingOwned(b.id) - getRemainingOwned(a.id) ||
                a.name.localeCompare(b.name, 'ru')
              );
            case 'elements_asc':
              return getElCount(a) - getElCount(b) || a.name.localeCompare(b.name, 'ru');
            case 'elements_desc':
              return getElCount(b) - getElCount(a) || a.name.localeCompare(b.name, 'ru');
            default:
              return 0;
          }
        });

  const unappliedPotionsCount = (gameState?.potions ?? [])
    .filter((p) => !p.applied)
    .reduce((sum, p) => sum + Math.max(1, p.quantity ?? 1), 0);
  const totalBackpackCount = activePlayer
    ? Object.values(activePlayer.inventory).reduce((s, n) => s + (n > 0 ? n : 0), 0) +
      activePlayer.bagItems.reduce((s, b) => s + b.quantity, 0)
    : 0;

  return (
    <div className="flex h-screen flex-col overflow-hidden bg-[#0E0C0A] text-[#F0E6D2]">
      {/* Top Bar: strict 3-zone contract */}
      <header className="shrink-0 border-b border-[#34281A] bg-[#17130F]">
        <div className="mx-auto flex max-w-[1600px] items-center justify-between gap-8 px-5 py-3">
          <span className="font-display shrink-0 whitespace-nowrap text-lg font-bold tracking-wide text-[#F7EEDB]">
            Алхимический тигель
          </span>

          <nav className="hidden items-center gap-6 text-sm font-medium md:flex" aria-label="Навигация">
            <button
              type="button"
              onClick={handleCenterView}
              className="shrink-0 whitespace-nowrap text-[#A69780] transition-colors hover:text-[#F5E6C4]"
            >
              К центру
            </button>
            {activePlayer && (
              <button
                type="button"
                onClick={() => setShowBackpackModal(true)}
                className="shrink-0 whitespace-nowrap text-[#A69780] transition-colors hover:text-[#F5E6C4]"
              >
                Рюкзак ({totalBackpackCount})
              </button>
            )}
            <button
              type="button"
              onClick={() => setShowRecipeBookModal(true)}
              className="shrink-0 whitespace-nowrap text-[#A69780] transition-colors hover:text-[#F5E6C4]"
            >
              Книга рецептов
            </button>
            {auth.role === 'master' && (
              <button
                type="button"
                onClick={() => setShowMasterDrawer(true)}
                className="shrink-0 whitespace-nowrap text-[#D9A441] transition-colors hover:text-[#F5E6C4]"
              >
                Панель Мастера {unappliedPotionsCount > 0 ? `(${unappliedPotionsCount})` : ''}
              </button>
            )}
            <button
              type="button"
              onClick={() => setShowRulesModal(true)}
              className="shrink-0 whitespace-nowrap text-[#A69780] transition-colors hover:text-[#F5E6C4]"
            >
              Правила
            </button>
            <button
              type="button"
              onClick={() => {
                gameTransport.teardownP2P();
                setAuth(null);
                setViewAsPlayerId(null);
                setStartSolventHexKey('');
                setPlaced([]);
                setSelectedIngredientId(null);
              }}
              className="shrink-0 whitespace-nowrap text-[#A69780] transition-colors hover:text-[#FBB6BE]"
            >
              Выйти
            </button>
          </nav>

          <div className="flex shrink-0 items-center gap-2">
            {p2pStatus.mode !== 'server' && (
              <button
                type="button"
                onClick={() => {
                  if (p2pStatus.mode === 'p2p-host') {
                    navigator.clipboard?.writeText(p2pStatus.roomCode);
                    showToast(`Код сервера ${p2pStatus.roomCode} скопирован`);
                  } else if (p2pStatus.mode === 'p2p-offline') {
                    showToast('Автономный режим — изменения синхронизируются, когда Мастер войдёт в сеть');
                  } else if (p2pStatus.status !== 'online') {
                    void gameTransport.reconnectClient(p2pStatus.roomCode);
                  }
                }}
                title={
                  p2pStatus.mode === 'p2p-host'
                    ? 'Нажмите, чтобы скопировать код вашего сервера'
                    : p2pStatus.mode === 'p2p-offline'
                    ? 'Автономный режим — Мастер сейчас не в сети'
                    : 'Статус подключения к Мастеру'
                }
                className={`hidden items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium sm:flex ${
                  p2pStatus.mode === 'p2p-offline'
                    ? 'border-[#4D3B23] bg-[#1F1810] text-[#EBB956]'
                    : p2pStatus.status === 'online'
                    ? 'border-[#2E5238] bg-[#101C13] text-[#86EFAC]'
                    : p2pStatus.status === 'error'
                    ? 'border-[#7F323B] bg-[#241315] text-[#FBB6BE]'
                    : 'border-[#4D3B23] bg-[#1F1810] text-[#EBB956]'
                }`}
              >
                <span className="font-mono-nums font-bold tracking-wider">
                  {p2pStatus.roomCode}
                </span>
                {p2pStatus.mode === 'p2p-host' && p2pStatus.status === 'online' && (
                  <span className="text-[11px] text-[#A7F3D0]">
                    · {p2pStatus.connectedPlayers} игр.
                  </span>
                )}
                {p2pStatus.mode === 'p2p-offline' && (
                  <span className="text-[11px] text-[#EBB956]">· офлайн</span>
                )}
              </button>
            )}
            <PWAInstallButton compact />
            {isCraftingView ? (
              <button
                type="button"
                disabled={placed.length === 0 || isBrewing}
                onClick={handleBrewPotion}
                className={`flex shrink-0 items-center gap-2 whitespace-nowrap rounded-lg px-4 py-2 text-sm font-semibold transition-colors ${
                  placed.length > 0 && !isBrewing
                    ? 'bg-[#D9A441] text-[#14100B] hover:bg-[#E6B85C]'
                    : 'cursor-not-allowed border border-[#382B1D] bg-[#1E1812] text-[#6B5E4C]'
                }`}
              >
                <FlaskConical className="h-4 w-4" />
                {isBrewing ? 'Варка...' : 'Приготовить'}
              </button>
            ) : auth.role === 'master' ? (
              <button
                type="button"
                onClick={() => setShowMasterDrawer(true)}
                className="flex shrink-0 items-center gap-2 whitespace-nowrap rounded-lg bg-[#D9A441] px-4 py-2 text-sm font-semibold text-[#14100B] hover:bg-[#E6B85C]"
              >
                <Shield className="h-4 w-4" />
                Консоль Мастера
              </button>
            ) : null}
          </div>
        </div>
      </header>

      {/* Master Impersonation Banner */}
      {auth.role === 'master' && viewAsPlayerId && activePlayer && (
        <div className="flex shrink-0 items-center justify-between gap-4 border-b border-[#D9A441]/35 bg-[#231A0F] px-5 py-1.5 text-xs text-[#F5E6C4]">
          <span>
            Режим Мастера: вы управляете персонажем <strong>{activePlayer.name}</strong>
          </span>
          <button
            type="button"
            onClick={() => {
              setViewAsPlayerId(null);
              setStartSolventHexKey('');
              setPlaced([]);
              setSelectedIngredientId(null);
              setShowMasterDrawer(true);
            }}
            className="rounded border border-[#D9A441]/50 bg-[#17130F] px-2.5 py-0.5 font-medium text-[#D9A441] hover:bg-[#D9A441] hover:text-[#14100B]"
          >
            Вернуться к обзору Мастера
          </button>
        </div>
      )}

      {/* Infinite Canvas Viewport + Floating HUD */}
      <div className="relative min-h-0 flex-1">
        <InfiniteHexBoard
          boardHexes={boardHexes}
          discoveredHexKeys={discoveredSet}
          isMasterView={isPureMasterView}
          isBlindMode={isBlindMode}
          selectedMasterHexKey={selectedMasterHex?.key ?? null}
          effectsCatalog={effectsCatalog}
          effectStatuses={effectStatuses}
          endSolventStatuses={endSolventStatuses}
          placed={placed}
          startSolventHex={startSolventHex}
          openEndpoints={chainState.openEndpoints}
          availableWavyVertices={chainState.availableWavyVertices}
          isCircuitClosed={chainState.isCircuitClosed}
          allowedStartParities={allowedStartParities}
          preview={preview}
          previewEffects={previewEffects}
          interactiveDashedDraft={interactiveDashedDraft}
          pan={pan}
          zoom={zoom}
          onPanChange={setPan}
          onZoomChange={handleZoomChange}
          onHoverVertexChange={setHoveredVertex}
          onClickBoard={handleClickBoard}
          onCycleStart={handleCycleStart}
        />

        {/* Top-Left Floating Status HUD (no backdrop-blur for 60fps SVG pan) */}
        {(isPureMasterView || isCraftingView || (auth.role === 'master' && !viewAsPlayerId)) && (
        <aside className="pointer-events-auto absolute top-3 left-3 z-20 flex max-w-[330px] flex-col gap-2.5 rounded-xl border border-[#3B2E1E] bg-[#17130F]/95 p-3.5 shadow-xl">
          {auth.role === 'master' && !viewAsPlayerId && (
            <div className="grid grid-cols-2 gap-1 rounded-lg border border-[#322619] bg-[#100D0A] p-0.5 text-[11px]">
              <button
                type="button"
                onClick={() => setMasterMode('edit')}
                className={`rounded-md px-2 py-1.5 font-semibold transition-colors ${
                  masterMode === 'edit'
                    ? 'bg-[#D9A441] text-[#14100B]'
                    : 'text-[#A69780] hover:text-[#F7EEDB]'
                }`}
              >
                Редактор карты
              </button>
              <button
                type="button"
                onClick={() => {
                  setMasterMode('craft');
                  setShowMasterDrawer(false);
                }}
                className={`rounded-md px-2 py-1.5 font-semibold transition-colors ${
                  masterMode === 'craft'
                    ? 'bg-[#D9A441] text-[#14100B]'
                    : 'text-[#A69780] hover:text-[#F7EEDB]'
                }`}
              >
                Варка (безлимит)
              </button>
            </div>
          )}

          {isPureMasterView ? (
            <div>
              <div className="flex items-center gap-1.5 text-xs font-semibold text-[#D9A441]">
                <Shield className="h-3.5 w-3.5" />
                <span>Обзор Мастера</span>
              </div>
              <p className="mt-1 text-xs leading-relaxed text-[#A69780]">
                Нажмите на любой гексагон на поле, чтобы разместить эффект, растворитель или настроить видимость для игроков.
              </p>
            </div>
          ) : isCraftingView ? (
            <>
              <div className="flex items-center justify-between gap-3 border-b border-[#34281A] pb-2.5">
                <div className="min-w-0">
                  <div className="truncate text-xs font-semibold text-[#F7EEDB]">
                    {isMasterCraft
                      ? 'Мастер · Безлимитная варка'
                      : `${activePlayer?.name} · Ур. ${activePlayer?.alchemistLevel}`}
                  </div>
                  <div
                    className={`mt-0.5 flex items-center gap-1.5 text-[11px] ${
                      startSolventEntry ? 'text-[#4DA6C9]' : 'font-semibold text-[#EBB956]'
                    }`}
                  >
                    <Droplets className="h-3 w-3 shrink-0" />
                    <span className="truncate">
                      {startSolventEntry?.solventName || 'Сначала выберите растворитель'}
                    </span>
                  </div>
                </div>

                <div className="text-right">
                  <div
                    className={`flex items-center justify-end gap-1 text-xs font-bold ${
                      isOverToxic ? 'text-[#A3E635]' : 'text-[#F0E6D2]'
                    }`}
                  >
                    <Skull className="h-3.5 w-3.5 text-[#A3E635]" />
                    <span className="font-mono-nums">
                      {chainState.totalToxicity}/{maxToxicityCapacity}
                    </span>
                  </div>
                  <div className="font-mono-nums mt-0.5 flex items-center justify-end gap-1 text-[10px] text-[#9E8F79]">
                    {isMasterCraft ? (
                      <>
                        <span>
                          База ({baseSolventCap})
                          {masterToxBonus > 0 ? ` + ${masterToxBonus}` : ''}
                        </span>
                        <button
                          type="button"
                          onClick={() => setMasterToxBonus((v) => Math.max(0, v - 1))}
                          disabled={masterToxBonus <= 0}
                          title="Уменьшить бонус Мастера"
                          className="rounded border border-[#3B2E1E] px-1 text-[10px] leading-tight text-[#D8CBB4] hover:border-[#D9A441] disabled:opacity-40"
                        >
                          −
                        </button>
                        <button
                          type="button"
                          onClick={() => setMasterToxBonus((v) => Math.min(15, v + 1))}
                          title="Добавить бонус Мастера"
                          className="rounded border border-[#3B2E1E] px-1 text-[10px] leading-tight text-[#D8CBB4] hover:border-[#D9A441]"
                        >
                          +
                        </button>
                      </>
                    ) : (
                      <span>
                        Мод.{' '}
                        {(activePlayer?.toxicityModifier ?? 0) >= 0
                          ? `+${activePlayer?.toxicityModifier ?? 0}`
                          : activePlayer?.toxicityModifier ?? 0}
                      </span>
                    )}
                  </div>
                </div>
              </div>

              {isOverToxic && (
                <div className="rounded border border-[#A3E635]/40 bg-[#1E2616] px-2.5 py-1.5 text-[11px] font-medium text-[#D9F99D]">
                  Вместимость превышена — получится чистый яд
                </div>
              )}

              <div className="text-xs leading-snug text-[#9E8F79]">
                {!startSolventHex
                  ? 'Выберите стартовый растворитель на карте или среди карточек внизу, прежде чем ставить ингредиенты.'
                  : placed.length === 0
                  ? isMasterCraft
                    ? 'Выберите ингредиент снизу и кликните по узлу растворителя.'
                    : 'Варка вслепую: выберите ингредиент снизу и кликните по узлу растворителя.'
                  : chainState.openEndpoints.length > 1
                  ? `Активны 2 ветки финиша — продолжите любую из них.`
                  : chainState.availableWavyVertices.size > 0
                  ? 'Финиш на волнистой линии: можно стартовать с любой свободной волнистой линии.'
                  : isMasterCraft
                  ? `Выложено шагов: ${placed.length}.`
                  : `Выложено шагов: ${placed.length}. Эффекты откроются после применения отвара.`}
              </div>

              {isMasterCraft && (
                <>
                  {effectStatuses.some((e) => e.level > 0) && (
                    <div className="space-y-1 border-t border-[#34281A] pt-2 text-[11px]">
                      {effectStatuses
                        .filter((e) => e.level > 0)
                        .map((e) => (
                          <div key={e.hexKey} className="flex items-center justify-between gap-2">
                            <span className="truncate font-semibold" style={{ color: e.effect.color }}>
                              {e.effect.name}
                            </span>
                            <span className="font-mono-nums shrink-0 font-bold text-[#F5E6C4]">
                              Ур. {e.level}
                            </span>
                          </div>
                        ))}
                    </div>
                  )}
                  {endSolventStatuses.some((s) => s.level > 0) && (
                    <div className="border-t border-[#34281A] pt-1.5 text-[11px] text-[#4DA6C9]">
                      {endSolventStatuses
                        .filter((s) => s.level > 0)
                        .map((s) => `Трансмутация: ${s.name} (Ур. ${s.level})`)
                        .join(' · ')}
                    </div>
                  )}
                </>
              )}

              {placed.length > 0 && (
                <div className="border-t border-[#34281A] pt-2 text-[11px] text-[#D8CBB4]">
                  {placed.map((p, idx) => (
                    <span key={p.stepIndex}>
                      {idx > 0 && ' → '}
                      <span style={{ color: p.color }}>
                        {ingredientsById.get(p.ingredientId)?.name}
                      </span>
                    </span>
                  ))}
                </div>
              )}
            </>
          ) : null}
        </aside>
        )}

        {auth.role === 'player' && !activePlayer && (
          <div className="pointer-events-auto absolute inset-0 z-20 flex items-center justify-center bg-[#0E0C0A]/75 p-4">
            <div className="max-w-sm rounded-xl border border-[#3B2E1E] bg-[#17130F] p-5 text-center shadow-2xl">
              <FlaskConical className="mx-auto h-8 w-8 animate-pulse text-[#D9A441]" />
              <div className="mt-3 text-sm font-semibold text-[#F7EEDB]">
                Загрузка данных алхимии...
              </div>
              <p className="mt-1.5 text-xs text-[#9E8F79]">
                Синхронизация карты, инвентаря и рецептов с сервером Мастера.
              </p>
              <div className="mt-4 flex justify-center gap-2">
                <button
                  type="button"
                  onClick={() => void gameTransport.reconnectClient()}
                  className="rounded-lg border border-[#D9A441]/60 bg-[#251C11] px-3.5 py-1.5 text-xs font-medium text-[#F5E6C4] hover:bg-[#332617]"
                >
                  Повторить подключение
                </button>
                <button
                  type="button"
                  onClick={() => {
                    gameTransport.teardownP2P();
                    setAuth(null);
                    setViewAsPlayerId(null);
                  }}
                  className="rounded-lg border border-[#3E3020] bg-[#120F0B] px-3.5 py-1.5 text-xs font-medium text-[#A69780] hover:text-white"
                >
                  Выйти
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Top-Right Floating Controls */}
        <div className="pointer-events-auto absolute top-3 right-3 z-20 flex flex-wrap items-center gap-2">
          {activePlayer && (
            <button
              type="button"
              onClick={() => setShowBackpackModal(true)}
              className="flex h-10 items-center gap-1.5 rounded-lg border border-[#3E3020] bg-[#17130F]/95 px-3 text-xs font-medium text-[#F7EEDB] shadow-lg hover:border-[#D9A441]"
            >
              <Backpack className="h-3.5 w-3.5 text-[#D9A441]" />
              <span>Рюкзак ({totalBackpackCount})</span>
            </button>
          )}

          <button
            type="button"
            onClick={() => setShowRecipeBookModal(true)}
            className="flex h-10 items-center gap-1.5 rounded-lg border border-[#3E3020] bg-[#17130F]/95 px-3 text-xs font-medium text-[#F7EEDB] shadow-lg hover:border-[#D9A441]"
          >
            <BookOpen className="h-3.5 w-3.5 text-[#D9A441]" />
            <span>Книга рецептов</span>
          </button>

          <div className="flex items-center gap-1 rounded-lg border border-[#3B2E1E] bg-[#17130F]/95 p-1 shadow-lg">
            {isCraftingView && (
              <>
                <button
                  type="button"
                  onClick={handleUndo}
                  disabled={placed.length === 0}
                  title="Отменить ход (Z)"
                  className={`flex h-8 items-center gap-1 rounded px-2.5 text-xs font-medium transition-colors ${
                    placed.length > 0
                      ? 'text-[#F7EEDB] hover:bg-[#261E15]'
                      : 'cursor-not-allowed text-[#5E5243]'
                  }`}
                >
                  <Undo2 className="h-3.5 w-3.5" />
                  <span className="hidden sm:inline">Отменить</span>
                </button>
                <button
                  type="button"
                  onClick={handleReset}
                  disabled={placed.length === 0}
                  title="Сбросить схему"
                  className={`flex h-8 items-center gap-1 rounded px-2 text-xs font-medium transition-colors ${
                    placed.length > 0
                      ? 'text-[#D8CBB4] hover:bg-[#261E15] hover:text-[#FBB6BE]'
                      : 'cursor-not-allowed text-[#5E5243]'
                  }`}
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                </button>
              </>
            )}
            <button
              type="button"
              onClick={() => handleZoomChange(zoom * 1.15)}
              title="Приблизить"
              className="flex h-8 w-8 items-center justify-center rounded text-[#A69780] hover:bg-[#261E15] hover:text-[#F7EEDB]"
            >
              <ZoomIn className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={() => handleZoomChange(zoom * 0.85)}
              title="Отдалить"
              className="flex h-8 w-8 items-center justify-center rounded text-[#A69780] hover:bg-[#261E15] hover:text-[#F7EEDB]"
            >
              <ZoomOut className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={handleCenterView}
              title="К центру"
              className="flex h-8 w-8 items-center justify-center rounded text-[#A69780] hover:bg-[#261E15] hover:text-[#F7EEDB]"
            >
              <Compass className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={toggleMute}
              title={muted ? 'Включить звук' : 'Выключить звук'}
              className="flex h-8 w-8 items-center justify-center rounded text-[#A69780] hover:bg-[#261E15] hover:text-[#F7EEDB]"
            >
              {muted ? <VolumeX className="h-3.5 w-3.5" /> : <Volume2 className="h-3.5 w-3.5" />}
            </button>
            <button
              type="button"
              onClick={() => {
                setAuth(null);
                setViewAsPlayerId(null);
                setStartSolventHexKey('');
                setPlaced([]);
                setSelectedIngredientId(null);
              }}
              title="Выйти"
              className="flex h-8 w-8 items-center justify-center rounded text-[#A69780] hover:bg-[#261E15] hover:text-[#FBB6BE] md:hidden"
            >
              <LogOut className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>

        {/* Multi-start floating HUD bar */}
        {isCraftingView &&
          !pendingDashedPlacement &&
          transformedSelectedPattern &&
          transformedSelectedPattern.starts.length > 1 && (
            <div className="pointer-events-auto absolute top-3 left-1/2 z-20 flex -translate-x-1/2 items-center gap-1.5 rounded-lg border border-[#473723] bg-[#17130F]/95 px-2.5 py-1.5 text-xs shadow-xl">
              <Play className="h-3.5 w-3.5 text-[#D9A441]" />
              <span className="font-medium text-[#D8CBB4]">Точка старта:</span>
              {transformedSelectedPattern.starts.map((_, sIdx) => (
                <button
                  key={sIdx}
                  type="button"
                  onClick={() => {
                    setChosenStartIndex(sIdx);
                    setChosenRouteIndex(0);
                    soundEngine.playRotate();
                  }}
                  className={`rounded px-2 py-0.5 font-mono-nums font-bold transition-colors ${
                    chosenStartIndex === sIdx
                      ? 'bg-[#D9A441] text-[#14100B]'
                      : 'border border-[#382B1D] text-[#D8CBB4] hover:border-[#D9A441]'
                  }`}
                >
                  {sIdx + 1}
                </button>
              ))}
              <span className="ml-1 hidden text-[11px] text-[#8E7F69] sm:inline">
                (ПКМ / R)
              </span>
            </div>
          )}

        {/* Interactive Dashed Line Confirmation Bar */}
        {pendingDashedPlacement && (
          <div className="pointer-events-auto absolute bottom-3 left-1/2 z-30 flex max-w-[94vw] -translate-x-1/2 flex-wrap items-center gap-2.5 rounded-xl border border-[#4DA6C9]/60 bg-[#14110D]/95 px-4 py-2.5 shadow-2xl">
            <div className="text-xs">
              <div className="font-semibold text-[#F7EEDB]">
                {pendingDashedPlacement.shiftedPattern.singleFinishChoice
                  ? 'Эфир на двойном старте: выберите одну пунктирную ветку финиша'
                  : 'Пунктир: кликайте на линии и кольца на поле, чтобы проложить путь'}
              </div>
              <div
                className={`mt-0.5 text-[11px] ${
                  pendingDashedValidation?.valid ? 'text-[#86EFAC]' : 'text-[#FCD34D]'
                }`}
              >
                {pendingDashedValidation?.valid
                  ? `Путь готов (выбрано пунктиров: ${pendingDashedPlacement.selectedDashedIds.length})`
                  : pendingDashedValidation?.reasonText || 'Выберите пунктирные ветки до финиша'}
              </div>
            </div>
            <div className="ml-auto flex items-center gap-1.5">
              {pendingDashedPlacement.selectedDashedIds.length > 0 && (
                <button
                  type="button"
                  onClick={() =>
                    setPendingDashedPlacement((prev) =>
                      prev ? { ...prev, selectedDashedIds: [] } : null
                    )
                  }
                  className="rounded-md border border-[#3E3020] px-2.5 py-1.5 text-xs text-[#C5B59B] hover:border-[#D9A441] hover:text-[#F7EEDB]"
                >
                  Сбросить
                </button>
              )}
              <button
                type="button"
                onClick={() => setPendingDashedPlacement(null)}
                className="rounded-md border border-[#3E3020] px-2.5 py-1.5 text-xs text-[#A69780] hover:border-[#C94A5A] hover:text-[#FBB6BE]"
              >
                Отмена
              </button>
              <button
                type="button"
                disabled={!pendingDashedValidation?.valid}
                onClick={handleCommitDashedPlacement}
                className={`flex items-center gap-1 rounded-md px-3 py-1.5 text-xs font-bold transition-colors ${
                  pendingDashedValidation?.valid
                    ? 'bg-[#3A9B78] text-[#081510] hover:bg-[#4BB890]'
                    : 'cursor-not-allowed border border-[#322719] bg-[#1C1611] text-[#6B5E4C]'
                }`}
              >
                <Check className="h-3.5 w-3.5" />
                Подтвердить шаг
              </button>
            </div>
          </div>
        )}

        {/* Toasts */}
        {feedbackToast && (
          <div className="pointer-events-none absolute top-16 left-1/2 z-30 -translate-x-1/2 rounded-md border border-[#C94A5A]/50 bg-[#231416]/95 px-3.5 py-1.5 text-xs font-medium text-[#FBB6BE] shadow-lg">
            {feedbackToast}
          </div>
        )}
        {brewSuccessBanner && (
          <div className="pointer-events-none absolute top-16 left-1/2 z-30 -translate-x-1/2 rounded-md border border-[#3A9B78]/55 bg-[#122019]/95 px-4 py-1.5 text-xs font-medium text-[#A7F3D0] shadow-lg">
            {brewSuccessBanner}
          </div>
        )}
      </div>

      {/* Bottom Cards & Search Dock (Crafting view) */}
      {isCraftingView && (
        <footer className="shrink-0 border-t border-[#34281A] bg-[#15110D]">
          <div className="mx-auto flex max-w-[1600px] flex-wrap items-center justify-between gap-3 border-b border-[#2A2015] px-4 py-2">
            {/* Preprocessing + Multi-start + Dashed route controls */}
            <div className="flex flex-wrap items-center gap-2">
              {selectedIngredient ? (
                <>
                  <span className="mr-1 text-xs font-semibold text-[#F7EEDB]">
                    {selectedIngredient.name}:
                  </span>

                  {selectedIngredient.supportedPreps.includes('mortar') && (
                    <div className="flex items-center gap-1 rounded-md border border-[#3B2E1E] bg-[#1C1611] p-0.5">
                      <span className="flex items-center gap-1 px-1.5 text-[11px] text-[#C5B59B]">
                        <MortarSvg
                          className={`h-3.5 w-3.5 ${
                            selectedIngredient.mandatoryPrep === 'mortar'
                              ? 'text-[#EBB956]'
                              : 'text-[#D9A441]'
                          }`}
                        />
                        Перемол:
                      </span>
                      <button
                        type="button"
                        onClick={() => handleToggleMortar('start')}
                        disabled={selectedPrep.ether}
                        className={`rounded px-2 py-1 text-[11px] font-medium transition-colors ${
                          selectedPrep.mortarTrim === 'start'
                            ? 'bg-[#D9A441] text-[#14100B]'
                            : selectedPrep.ether
                            ? 'cursor-not-allowed text-[#5E5243]'
                            : 'text-[#D8CBB4] hover:bg-[#2A2117]'
                        }`}
                      >
                        −1 начало
                      </button>
                      <button
                        type="button"
                        onClick={() => handleToggleMortar('end')}
                        disabled={selectedPrep.ether}
                        className={`rounded px-2 py-1 text-[11px] font-medium transition-colors ${
                          selectedPrep.mortarTrim === 'end'
                            ? 'bg-[#D9A441] text-[#14100B]'
                            : selectedPrep.ether
                            ? 'cursor-not-allowed text-[#5E5243]'
                            : 'text-[#D8CBB4] hover:bg-[#2A2117]'
                        }`}
                      >
                        −1 конец
                      </button>
                    </div>
                  )}

                  {selectedIngredient.supportedPreps.includes('dry') && (
                    <button
                      type="button"
                      onClick={handleToggleDry}
                      disabled={selectedPrep.ether}
                      className={`flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-[11px] font-medium transition-colors ${
                        selectedPrep.dry
                          ? 'border-[#EBB956] bg-[#EBB956]/18 text-[#FDE68A]'
                          : selectedPrep.ether
                          ? 'cursor-not-allowed border-[#2A2015] bg-[#18130E] text-[#5E5243]'
                          : 'border-[#3B2E1E] bg-[#1C1611] text-[#D8CBB4] hover:border-[#EBB956]/60'
                      }`}
                    >
                      <span
                        className={`inline-flex h-4 w-4 items-center justify-center ${
                          selectedIngredient.mandatoryPrep === 'dry'
                            ? 'rounded-full border border-[#EBB956]'
                            : ''
                        }`}
                      >
                        <Sun className="h-3 w-3" />
                      </span>
                      Сушка
                    </button>
                  )}

                  {selectedIngredient.supportedPreps.includes('ether') && (
                    <button
                      type="button"
                      onClick={handleToggleEther}
                      disabled={selectedPrep.dry}
                      className={`flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-[11px] font-medium transition-colors ${
                        selectedPrep.ether
                          ? 'border-[#4DA6C9] bg-[#4DA6C9]/18 text-[#BAE6FD]'
                          : selectedPrep.dry
                          ? 'cursor-not-allowed border-[#2A2015] bg-[#18130E] text-[#5E5243]'
                          : 'border-[#3B2E1E] bg-[#1C1611] text-[#D8CBB4] hover:border-[#4DA6C9]/60'
                      }`}
                    >
                      <span
                        className={`inline-flex h-4 w-4 items-center justify-center ${
                          selectedIngredient.mandatoryPrep === 'ether'
                            ? 'rounded-full border border-[#4DA6C9]'
                            : ''
                        }`}
                      >
                        <Wind className="h-3 w-3" />
                      </span>
                      Эфир
                    </button>
                  )}

                  {transformedSelectedPattern && transformedSelectedPattern.starts.length > 1 && (
                    <div className="flex items-center gap-1 rounded-md border border-[#3B2E1E] bg-[#1C1611] p-0.5">
                      <span className="flex items-center gap-1 px-1.5 text-[11px] text-[#C5B59B]">
                        <Play className="h-3 w-3 text-[#D9A441]" />
                        Старт:
                      </span>
                      {transformedSelectedPattern.starts.map((_, sIdx) => (
                        <button
                          key={sIdx}
                          type="button"
                          onClick={() => {
                            setChosenStartIndex(sIdx);
                            setChosenRouteIndex(0);
                            soundEngine.playRotate();
                          }}
                          className={`rounded px-2 py-1 text-[11px] font-semibold transition-colors ${
                            chosenStartIndex === sIdx
                              ? 'bg-[#D9A441] text-[#14100B]'
                              : 'text-[#D8CBB4] hover:bg-[#2A2117]'
                          }`}
                        >
                          {sIdx + 1}
                        </button>
                      ))}
                    </div>
                  )}

                  {availableRoutes.length > 1 &&
                    !(transformedSelectedPattern && hasDashedElements(transformedSelectedPattern)) && (
                      <button
                        type="button"
                        onClick={() => {
                          setChosenRouteIndex((idx) => (idx + 1) % availableRoutes.length);
                          soundEngine.playRotate();
                        }}
                        title="Переключить пунктирный маршрут (Tab)"
                        className="flex items-center gap-1.5 rounded-md border border-[#4DA6C9]/60 bg-[#13222B] px-2.5 py-1 text-[11px] font-medium text-[#BAE6FD] hover:bg-[#1B313D]"
                      >
                        <GitBranch className="h-3 w-3" />
                        Пунктир: путь {(chosenRouteIndex % availableRoutes.length) + 1}/
                        {availableRoutes.length}
                      </button>
                    )}

                  {transformedSelectedPattern && hasDashedElements(transformedSelectedPattern) && (
                    <span className="rounded-md border border-[#4DA6C9]/45 bg-[#13222B] px-2.5 py-1 text-[11px] text-[#BAE6FD]">
                      Пунктир: поставьте на поле и кликните линии пути
                    </span>
                  )}

                  {!startSolventHex && (
                    <span className="rounded-md border border-[#EBB956]/50 bg-[#251D10] px-2.5 py-1 text-[11px] font-medium text-[#FDE68A]">
                      Сначала выберите растворитель на карте или внизу
                    </span>
                  )}
                </>
              ) : (
                <span className={`text-xs ${!startSolventHex ? 'font-medium text-[#EBB956]' : 'text-[#9E8F79]'}`}>
                  {!startSolventHex
                    ? 'Сначала выберите стартовый растворитель на карте или среди карточек ниже'
                    : 'Нажмите на карточку ингредиента внизу, чтобы выложить его на поле'}
                </span>
              )}
            </div>

            {/* Search Input + Sort + Dynamic Category Filter Tabs */}
            <div className="flex flex-wrap items-center gap-2">
              <div className="relative">
                <Search className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-[#9E8F79]" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Поиск ингредиента..."
                  aria-label="Поиск ингредиента"
                  className="h-8 w-40 rounded-md border border-[#3B2E1E] bg-[#0E0C0A] pr-7 pl-8 text-xs text-[#F7EEDB] placeholder-[#6B5E4C] focus:border-[#D9A441] focus:outline-none sm:w-48"
                />
                {searchQuery && (
                  <button
                    type="button"
                    onClick={() => setSearchQuery('')}
                    aria-label="Очистить поиск"
                    className="absolute top-1/2 right-2 -translate-y-1/2 text-[#9E8F79] hover:text-white"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>

              <div className="flex h-8 items-center gap-1.5 rounded-md border border-[#3B2E1E] bg-[#0E0C0A] px-2 text-xs text-[#F7EEDB]">
                <ArrowUpDown className="h-3.5 w-3.5 shrink-0 text-[#9E8F79]" />
                <select
                  value={ingredientSort}
                  onChange={(e) => setIngredientSort(e.target.value as typeof ingredientSort)}
                  aria-label="Сортировка ингредиентов"
                  className="bg-transparent pr-1 text-xs text-[#F7EEDB] focus:outline-none"
                >
                  <option value="default" className="bg-[#17130F]">
                    Сортировка: по умолчанию
                  </option>
                  <option value="name_asc" className="bg-[#17130F]">
                    Название: А → Я
                  </option>
                  <option value="name_desc" className="bg-[#17130F]">
                    Название: Я → А
                  </option>
                  <option value="category" className="bg-[#17130F]">
                    По типу
                  </option>
                  <option value="toxicity_asc" className="bg-[#17130F]">
                    Токсичность: меньше → больше
                  </option>
                  <option value="toxicity_desc" className="bg-[#17130F]">
                    Токсичность: больше → меньше
                  </option>
                  <option value="count_desc" className="bg-[#17130F]">
                    Количество: больше → меньше
                  </option>
                  <option value="elements_asc" className="bg-[#17130F]">
                    Схема: короче → длиннее
                  </option>
                  <option value="elements_desc" className="bg-[#17130F]">
                    Схема: длиннее → короче
                  </option>
                </select>
              </div>

              <div className="flex items-center gap-1 overflow-x-auto rounded-lg border border-[#322719] bg-[#1A1510] p-0.5 text-xs">
                <button
                  type="button"
                  onClick={() => setDeckFilter('all')}
                  className={`shrink-0 whitespace-nowrap rounded-md px-2.5 py-1 font-medium transition-colors ${
                    deckFilter === 'all'
                      ? 'bg-[#2D2317] text-[#F5E6C4]'
                      : 'text-[#9E8F79] hover:text-[#F0E6D2]'
                  }`}
                >
                  Все
                </button>
                <button
                  type="button"
                  onClick={() => setDeckFilter('solvent')}
                  className={`shrink-0 whitespace-nowrap rounded-md px-2.5 py-1 font-medium transition-colors ${
                    deckFilter === 'solvent'
                      ? 'bg-[#2D2317] text-[#F5E6C4]'
                      : 'text-[#9E8F79] hover:text-[#F0E6D2]'
                  }`}
                >
                  Растворители
                </button>
                {categories.map((cat) => (
                  <button
                    key={cat.id}
                    type="button"
                    onClick={() => setDeckFilter(cat.id)}
                    className={`shrink-0 whitespace-nowrap rounded-md px-2.5 py-1 font-medium transition-colors ${
                      deckFilter === cat.id
                        ? 'bg-[#2D2317] text-[#F5E6C4]'
                        : 'text-[#9E8F79] hover:text-[#F0E6D2]'
                    }`}
                  >
                    {cat.name}
                  </button>
                ))}
              </div>
            </div>
          </div>

          {/* Horizontal Scrollable Cards: Solvents always come first/above sorted ingredients */}
          <div
            onWheel={(e) => {
              if (e.deltaY !== 0 && e.currentTarget.scrollWidth > e.currentTarget.clientWidth) {
                e.currentTarget.scrollLeft += e.deltaY;
              }
            }}
            className="alchemy-scroll mx-auto flex max-w-[1600px] touch-pan-x items-stretch gap-3 overflow-x-auto overflow-y-hidden px-4 py-3"
          >
            {showSolvents && (
              <div className="flex shrink-0 items-stretch gap-3">
                {visibleSolvents.map((entry) => (
                  <SolventCard
                    key={entry.key}
                    entry={entry}
                    isSelected={startSolventEntry?.key === entry.key}
                    disabled={placed.length > 0 && startSolventEntry?.key !== entry.key}
                    onSelect={() => handleSelectSolvent(entry.key)}
                  />
                ))}
                {startSolventEntry && solventEntries.length > 1 && qNorm === '' && (
                  <button
                    type="button"
                    onClick={() => setShowAllSolvents((v) => !v)}
                    className="flex w-[112px] shrink-0 flex-col items-center justify-center gap-1.5 rounded-lg border border-dashed border-[#2A4C61] bg-[#0D1921]/85 px-2.5 py-2 text-center text-[11px] font-medium text-[#8AC9E6] transition-colors hover:border-[#4DA6C9] hover:bg-[#122632] hover:text-white"
                    title={
                      showAllSolvents
                        ? 'Скрыть остальные растворители'
                        : 'Показать остальные растворители'
                    }
                  >
                    <Droplets className="h-4 w-4 shrink-0 text-[#4DA6C9]" />
                    <span className="leading-tight">
                      {showAllSolvents
                        ? 'Скрыть лишние'
                        : `Все растворители (+${solventEntries.length - 1})`}
                    </span>
                  </button>
                )}
                {deckFilter === 'all' && sortedFilteredIngredients.length > 0 && (
                  <div className="my-2 w-px shrink-0 bg-[#34281A]" aria-hidden="true" />
                )}
              </div>
            )}

            {sortedFilteredIngredients.map((ing) => (
              <IngredientCard
                key={ing.id}
                ingredient={ing}
                categories={categories}
                prep={prepById[ing.id] ?? getDefaultPrepState()}
                isSelected={selectedIngredient?.id === ing.id}
                ownedCount={getRemainingOwned(ing.id)}
                unlimited={isMasterCraft}
                onSelect={() => {
                  setSelectedIngredientId((cur) => (cur === ing.id ? null : ing.id));
                }}
              />
            ))}

            {!showSolvents && sortedFilteredIngredients.length === 0 && (
              <div className="py-5 text-xs text-[#9E8F79]">
                {searchQuery
                  ? `Ничего не найдено по запросу «${searchQuery}».`
                  : isMasterCraft
                  ? 'База ингредиентов пуста — создайте реагенты в Панели Мастера.'
                  : 'У вас пока нет доступных ингредиентов — попросите Мастера выдать реагенты в рюкзак.'}
              </div>
            )}
          </div>
        </footer>
      )}

      {/* Drawers & Modals */}
      {auth.role === 'master' && gameState && (
        <MasterDrawer
          isOpen={showMasterDrawer}
          onClose={() => setShowMasterDrawer(false)}
          token={auth.token}
          players={gameState.allPlayers}
          categories={categories}
          effectsCatalog={gameState.effectsCatalog}
          ingredients={gameState.ingredients}
          potions={gameState.potions}
          boardHexes={gameState.boardHexes}
          discoveredHexKeysByPlayer={gameState.discoveredHexKeysByPlayer}
          selectedHex={selectedMasterHex}
          onImpersonate={(pId) => {
            setViewAsPlayerId(pId);
            setStartSolventHexKey('');
            setPlaced([]);
            setSelectedIngredientId(null);
            setShowMasterDrawer(false);
          }}
          onApplyPotion={handleApplyPotion}
          onRevealPotion={handleRevealPotion}
          onOpenRecipeBook={() => {
            setShowMasterDrawer(false);
            setShowRecipeBookModal(true);
          }}
          onOpenIngredientBuilder={(editing) => {
            setEditingIngredient(editing);
            setShowIngredientBuilder(true);
          }}
          onToast={showToast}
        />
      )}

      {auth.role === 'master' && (
        <IngredientBuilderModal
          isOpen={showIngredientBuilder}
          onClose={() => {
            setShowIngredientBuilder(false);
            setEditingIngredient(null);
          }}
          token={auth.token}
          categories={categories}
          editingIngredient={editingIngredient}
          onToast={showToast}
        />
      )}

      {activePlayer && gameState && (
        <BackpackModal
          isOpen={showBackpackModal}
          onClose={() => setShowBackpackModal(false)}
          categories={categories}
          effectsCatalog={gameState.effectsCatalog}
          ingredients={gameState.ingredients}
          inventory={activePlayer.inventory}
          bagItems={activePlayer.bagItems}
          draftUsedCounts={draftUsedCounts}
          prepById={prepById}
          potions={gameState.potions}
          selectedIngredientId={selectedIngredientId}
          onSelectIngredient={(id) => setSelectedIngredientId(id)}
          onApplyPotion={handleApplyPotion}
          onDeletePotion={handleDeletePotion}
        />
      )}

      {gameState && (
        <RecipeBookModal
          isOpen={showRecipeBookModal}
          onClose={() => setShowRecipeBookModal(false)}
          role={auth.role}
          isCraftingView={isCraftingView}
          activePlayer={activePlayer}
          allPlayers={gameState.allPlayers}
          categories={categories}
          effectsCatalog={gameState.effectsCatalog}
          masterRecipeBook={gameState.masterRecipeBook}
          playerFolders={activePlayer?.recipeFolders ?? []}
          masterFolders={gameState.masterRecipeFolders ?? []}
          ingredients={gameState.ingredients}
          placed={placed}
          startSolventHexKey={startSolventHex?.key ?? ''}
          onLoadRecipe={handleLoadRecipe}
          onSavePlayerRecipe={handleSavePlayerRecipe}
          onUpdatePlayerRecipe={handleUpdatePlayerRecipe}
          onDeletePlayerRecipe={handleDeletePlayerRecipe}
          onSaveMasterRecipe={handleSaveMasterRecipe}
          onUpdateMasterRecipe={handleUpdateMasterRecipe}
          onDeleteMasterRecipe={handleDeleteMasterRecipe}
          onCreateFolder={handleCreateFolder}
          onDeleteFolder={handleDeleteFolder}
          onGrantMasterRecipe={handleGrantMasterRecipe}
          onCopyToMasterBook={handleCopyToMasterBook}
          onRevealPlayerRecipe={handleRevealPlayerRecipe}
        />
      )}

      <RulesModal isOpen={showRulesModal} onClose={() => setShowRulesModal(false)} />
    </div>
  );
}
