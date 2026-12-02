import React, { useMemo, useState } from 'react';
import {
  X,
  BookOpen,
  Search,
  Play,
  Trash2,
  Pencil,
  Check,
  BookmarkPlus,
  Send,
  Skull,
  Eye,
  EyeOff,
  CopyPlus,
  Star,
  Folder,
  FolderPlus,
  Sun,
  Wind,
} from 'lucide-react';
import { getCategoryStyle } from '../constants/alchemyDefaults.ts';
import type {
  CustomCategoryDefinition,
  CustomEffectDefinition,
  IngredientDefinition,
  PatternBenzeneRing,
  PatternSegment,
  PlacedIngredient,
  PlayerSummary,
  PrepType,
  RecipeFolder,
  SavedRecipePreset,
} from '../types/alchemy.ts';
import { resolvePotionEffectDisplay } from '../utils/effectFormat.ts';
import {
  buildHexCell,
  chevronPathD,
  computeAnchorDirection,
  enumeratePatternRoutes,
  getHexCornerNumber,
  getIngredientPattern,
  pruneConnectedRoute,
  shiftRouteToAnchor,
  transformPattern,
  vertexToPixel,
  wavyEdgePathD,
} from '../utils/hexGrid.ts';
import { EffectIcon, MortarSvg } from './EffectIcon';

interface RecipeBookModalProps {
  isOpen: boolean;
  onClose: () => void;
  role: 'master' | 'player';
  isCraftingView: boolean;
  activePlayer: PlayerSummary | null;
  allPlayers: PlayerSummary[];
  categories: CustomCategoryDefinition[];
  effectsCatalog?: Record<string, CustomEffectDefinition>;
  masterRecipeBook: SavedRecipePreset[];
  playerFolders: RecipeFolder[];
  masterFolders: RecipeFolder[];
  ingredients: IngredientDefinition[];
  placed: PlacedIngredient[];
  startSolventHexKey: string;
  onLoadRecipe?: (recipe: SavedRecipePreset) => void;
  onSavePlayerRecipe?: (name: string, notes: string) => void;
  onUpdatePlayerRecipe?: (
    recipeId: string,
    patch: { name?: string; notes?: string; isFavorite?: boolean; folderId?: string | null }
  ) => Promise<void>;
  onDeletePlayerRecipe?: (recipeId: string, ownerId?: string) => void;
  onSaveMasterRecipe?: (name: string, notes: string) => void;
  onUpdateMasterRecipe?: (
    recipeId: string,
    patch: { name?: string; notes?: string; isFavorite?: boolean; folderId?: string | null }
  ) => Promise<void>;
  onDeleteMasterRecipe?: (recipeId: string) => void;
  onCreateFolder?: (isMasterBook: boolean, name: string) => Promise<void>;
  onDeleteFolder?: (isMasterBook: boolean, folderId: string) => Promise<void>;
  onGrantMasterRecipe?: (recipeId: string, playerId: string) => Promise<void>;
  onCopyToMasterBook?: (recipe: SavedRecipePreset, ownerName: string) => Promise<void>;
  onRevealPlayerRecipe?: (playerId: string, recipeId: string) => Promise<void>;
}

const PREVIEW_RADIUS = 14;

const RecipeRoutePreviewSvg: React.FC<{
  recipe: SavedRecipePreset;
  ingredientsById: Map<string, IngredientDefinition>;
  categories: CustomCategoryDefinition[];
}> = ({ recipe, ingredientsById, categories }) => {
  const renderedSteps = useMemo(() => {
    const out: Array<{
      segments: PatternSegment[];
      rings: PatternBenzeneRing[];
      color: string;
      startVertex: NonNullable<SavedRecipePreset['steps'][number]['startVertex']>;
      start: { x: number; y: number };
      finishVertices: NonNullable<SavedRecipePreset['steps'][number]['startVertex']>[];
    }> = [];

    for (const step of recipe.steps) {
      if (!step.startVertex) continue;
      const ing = ingredientsById.get(step.ingredientId);
      if (!ing) continue;
      const base = getIngredientPattern(ing);
      const transformed = transformPattern(base, step.prep);
      const startIdx = step.chosenStartIndex ?? 0;

      let shifted: ReturnType<typeof shiftRouteToAnchor> | null = null;
      if (step.chosenDashedIds !== undefined) {
        const sv = transformed.starts[startIdx] ?? transformed.starts[0];
        if (sv) {
          const idSet = new Set(step.chosenDashedIds);
          const activeSegs = transformed.segments.filter((s) => !s.dashed || idSet.has(s.id));
          const activeRings = transformed.benzeneRings.filter((b) => !b.dashed || idSet.has(b.id));
          const pruned = pruneConnectedRoute(sv.key, activeSegs, activeRings);
          const reachedFinishes = transformed.finishes.filter((f) => pruned.reachable.has(f.key));
          shifted = shiftRouteToAnchor(
            {
              segments: pruned.segments,
              benzeneRings: pruned.benzeneRings,
              startVertex: sv,
              finishVertices: reachedFinishes.length > 0 ? reachedFinishes : transformed.finishes,
            },
            step.startVertex
          );
        }
      } else {
        const routes = enumeratePatternRoutes(transformed, startIdx);
        if (routes.length > 0) {
          const idx =
            (((step.chosenRouteIndex ?? 0) % routes.length) + routes.length) % routes.length;
          shifted = shiftRouteToAnchor(routes[idx], step.startVertex);
        }
      }

      if (!shifted) continue;
      const color = getCategoryStyle(ing.category, categories).accent;

      out.push({
        segments: shifted.segments,
        rings: shifted.benzeneRings,
        color,
        startVertex: step.startVertex,
        start: vertexToPixel(step.startVertex, PREVIEW_RADIUS),
        finishVertices: shifted.finishVertices,
      });
    }
    return out;
  }, [recipe.steps, ingredientsById, categories]);

  if (renderedSteps.length === 0) {
    return (
      <div className="flex h-24 w-24 shrink-0 items-center justify-center rounded border border-[#322719] bg-[#0E0B09] text-[10px] text-[#7A6D5A]">
        Нет схемы
      </div>
    );
  }

  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  const expand = (x: number, y: number) => {
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
  };
  for (const st of renderedSteps) {
    expand(st.start.x, st.start.y);
    for (const fv of st.finishVertices) {
      const fp = vertexToPixel(fv, PREVIEW_RADIUS);
      expand(fp.x, fp.y);
    }
    for (const seg of st.segments) {
      const p1 = vertexToPixel(seg.a, PREVIEW_RADIUS);
      const p2 = vertexToPixel(seg.b, PREVIEW_RADIUS);
      expand(p1.x, p1.y);
      expand(p2.x, p2.y);
    }
    for (const ring of st.rings) {
      const c = buildHexCell(ring.q, ring.r);
      for (const v of c.vertices) {
        const p = vertexToPixel(v, PREVIEW_RADIUS);
        expand(p.x, p.y);
      }
    }
  }

  const rawSpan = Math.max(maxX - minX, maxY - minY, 32);
  const pad = Math.max(22, rawSpan * 0.24);
  const cx = (minX + maxX) / 2;
  const cy = (minY + maxY) / 2;
  const span = rawSpan + pad;
  const vbX = cx - span / 2;
  const vbY = cy - span / 2;
  const strokeScale = Math.max(1, span / 88);
  const chevronRadius = Math.max(PREVIEW_RADIUS * 1.15, span * 0.16);

  const firstStep = renderedSteps[0];
  const startDir = computeAnchorDirection(
    firstStep.startVertex,
    false,
    firstStep.segments,
    firstStep.rings,
    PREVIEW_RADIUS
  );
  const startChevron = chevronPathD(firstStep.start, startDir, chevronRadius);

  // Track open finish endpoints across steps (for branching formulas)
  let openFinishes: Array<{
    vertex: NonNullable<SavedRecipePreset['steps'][number]['startVertex']>;
    step: (typeof renderedSteps)[number];
  }> = [];
  for (let i = 0; i < renderedSteps.length; i++) {
    const st = renderedSteps[i];
    const next = st.finishVertices.map((vertex) => ({ vertex, step: st }));
    if (i === 0) {
      openFinishes = next;
    } else {
      const idx = openFinishes.findIndex((o) => o.vertex.key === st.startVertex.key);
      if (idx !== -1) {
        openFinishes = [
          ...openFinishes.slice(0, idx),
          ...next,
          ...openFinishes.slice(idx + 1),
        ];
      } else {
        openFinishes = [...openFinishes, ...next];
      }
    }
  }
  const seenOpenKeys = new Set<string>();
  const finalFinishes = openFinishes.filter((o) => {
    if (seenOpenKeys.has(o.vertex.key)) return false;
    seenOpenKeys.add(o.vertex.key);
    return true;
  });

  const dashUnit = (4.5 * strokeScale).toFixed(1);
  const dashGap = (3.5 * strokeScale).toFixed(1);
  const dashPattern = `${dashUnit} ${dashGap}`;

  return (
    <div className="flex h-24 w-24 shrink-0 items-center justify-center rounded-lg border border-[#36291B] bg-[#0E0B08]">
      <svg
        width="88"
        height="88"
        viewBox={`${vbX.toFixed(1)} ${vbY.toFixed(1)} ${span.toFixed(1)} ${span.toFixed(1)}`}
        className="overflow-visible"
        aria-hidden="true"
      >
        {renderedSteps.map((st, idx) => (
          <g key={idx}>
            {st.rings.map((ring) => {
              const cell = buildHexCell(ring.q, ring.r);
              const pts = cell.vertices
                .map((v) => {
                  const p = vertexToPixel(v, PREVIEW_RADIUS);
                  return `${p.x.toFixed(1)},${p.y.toFixed(1)}`;
                })
                .join(' ');
              const center = vertexToPixel({ vx: 3 * ring.q, vy: ring.q + 2 * ring.r }, PREVIEW_RADIUS);
              return (
                <g key={ring.id}>
                  <polygon
                    points={pts}
                    fill={st.color}
                    fillOpacity="0.1"
                    stroke={st.color}
                    strokeWidth={(2.3 * strokeScale).toFixed(2)}
                    strokeDasharray={ring.dashed ? dashPattern : undefined}
                    strokeLinecap={ring.dashed ? 'butt' : 'round'}
                    strokeLinejoin={ring.dashed ? 'miter' : 'round'}
                  />
                  <circle
                    cx={center.x}
                    cy={center.y}
                    r={PREVIEW_RADIUS * 0.5}
                    fill="none"
                    stroke={st.color}
                    strokeOpacity="0.7"
                    strokeWidth={(1.4 * strokeScale).toFixed(2)}
                    strokeDasharray={ring.dashed ? dashPattern : undefined}
                    strokeLinecap={ring.dashed ? 'butt' : 'round'}
                  />
                </g>
              );
            })}
            {st.segments.map((seg) => {
              const p1 = vertexToPixel(seg.a, PREVIEW_RADIUS);
              const p2 = vertexToPixel(seg.b, PREVIEW_RADIUS);
              if (seg.kind === 'wavy') {
                return (
                  <path
                    key={seg.id}
                    d={wavyEdgePathD(p1, p2, 2.2, 2)}
                    fill="none"
                    stroke="#2DD4BF"
                    strokeWidth={(2.3 * strokeScale).toFixed(2)}
                    strokeDasharray={seg.dashed ? dashPattern : undefined}
                    strokeLinecap={seg.dashed ? 'butt' : 'round'}
                  />
                );
              }
              return (
                <line
                  key={seg.id}
                  x1={p1.x}
                  y1={p1.y}
                  x2={p2.x}
                  y2={p2.y}
                  stroke={st.color}
                  strokeOpacity={seg.kind === 'gap' ? 0.55 : 1}
                  strokeWidth={(seg.kind === 'gap' ? 2.1 * strokeScale : 2.7 * strokeScale).toFixed(2)}
                  strokeDasharray={seg.kind === 'gap' || seg.dashed ? dashPattern : undefined}
                  strokeLinecap={seg.kind === 'gap' || seg.dashed ? 'butt' : 'round'}
                />
              );
            })}
          </g>
        ))}
        <path
          d={startChevron}
          fill="none"
          stroke="#14100B"
          strokeWidth={(4.2 * strokeScale).toFixed(2)}
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <path
          d={startChevron}
          fill="none"
          stroke="#F5E6C4"
          strokeWidth={(2.2 * strokeScale).toFixed(2)}
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        {finalFinishes.map((entry, i) => {
          const fp = vertexToPixel(entry.vertex, PREVIEW_RADIUS);
          const fDir = computeAnchorDirection(
            entry.vertex,
            true,
            entry.step.segments,
            entry.step.rings,
            PREVIEW_RADIUS
          );
          const fChev = chevronPathD(fp, fDir, chevronRadius);
          return (
            <g key={i}>
              <path
                d={fChev}
                fill="none"
                stroke="#14100B"
                strokeWidth={(4.2 * strokeScale).toFixed(2)}
                strokeLinecap="round"
                strokeLinejoin="round"
              />
              <path
                d={fChev}
                fill="none"
                stroke={entry.step.color || '#D9A441'}
                strokeWidth={(2.2 * strokeScale).toFixed(2)}
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </g>
          );
        })}
      </svg>
    </div>
  );
};

export const RecipeBookModal: React.FC<RecipeBookModalProps> = ({
  isOpen,
  onClose,
  role,
  isCraftingView,
  activePlayer,
  allPlayers,
  categories,
  effectsCatalog,
  masterRecipeBook,
  playerFolders,
  masterFolders,
  ingredients,
  placed,
  onLoadRecipe,
  onSavePlayerRecipe,
  onUpdatePlayerRecipe,
  onDeletePlayerRecipe,
  onSaveMasterRecipe,
  onUpdateMasterRecipe,
  onDeleteMasterRecipe,
  onCreateFolder,
  onDeleteFolder,
  onGrantMasterRecipe,
  onCopyToMasterBook,
  onRevealPlayerRecipe,
}) => {
  const isMaster = role === 'master';
  const [masterTab, setMasterTab] = useState<'master_book' | 'players_books'>(
    isMaster && !activePlayer ? 'master_book' : 'players_books'
  );
  const [search, setSearch] = useState('');
  const [playerFilterId, setPlayerFilterId] = useState<string>('all');
  const [folderFilter, setFolderFilter] = useState<string>('all'); // 'all' | 'favorites' | 'none' | folderId
  const [newFolderName, setNewFolderName] = useState('');

  // New manual preset draft form
  const [newName, setNewName] = useState('');
  const [newNotes, setNewNotes] = useState('');

  // Inline edit state
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editName, setEditName] = useState('');
  const [editNotes, setEditNotes] = useState('');
  const [savingEdit, setSavingEdit] = useState(false);

  // Grant target per recipe
  const [grantTargets, setGrantTargets] = useState<Record<string, string>>({});
  const [showEffectDetails, setShowEffectDetails] = useState(true);
  const [revealingId, setRevealingId] = useState<string | null>(null);

  const ingredientsById = useMemo(() => {
    const m = new Map<string, IngredientDefinition>();
    for (const ing of ingredients) m.set(ing.id, ing);
    return m;
  }, [ingredients]);

  const viewingMasterBook = isMaster && masterTab === 'master_book';
  const activeFolders = viewingMasterBook ? masterFolders : playerFolders;
  const canManageFolders = viewingMasterBook || (!isMaster && Boolean(activePlayer));

  const playerRecipesAll = useMemo(() => {
    if (!isMaster) {
      return (activePlayer?.recipeBook ?? []).map((rec) => ({
        recipe: rec,
        ownerId: activePlayer?.id ?? '',
        ownerName: activePlayer?.name ?? '',
      }));
    }
    const list: Array<{ recipe: SavedRecipePreset; ownerId: string; ownerName: string }> = [];
    for (const p of allPlayers) {
      if (playerFilterId !== 'all' && p.id !== playerFilterId) continue;
      for (const rec of p.recipeBook) {
        list.push({ recipe: rec, ownerId: p.id, ownerName: p.name });
      }
    }
    return list;
  }, [isMaster, activePlayer, allPlayers, playerFilterId]);

  const matchesFilters = (rec: SavedRecipePreset, extraText = '') => {
    if (folderFilter === 'favorites' && !rec.isFavorite) return false;
    if (folderFilter === 'none' && rec.folderId) return false;
    if (
      folderFilter !== 'all' &&
      folderFilter !== 'favorites' &&
      folderFilter !== 'none' &&
      rec.folderId !== folderFilter
    ) {
      return false;
    }

    const q = search.trim().toLowerCase();
    if (!q) return true;
    const effNames = (rec.revealedEffects ?? []).map((e) => e.name).join(' ');
    return (
      rec.name.toLowerCase().includes(q) ||
      rec.notes.toLowerCase().includes(q) ||
      rec.ingredientNames.join(' ').toLowerCase().includes(q) ||
      rec.startSolventName.toLowerCase().includes(q) ||
      effNames.toLowerCase().includes(q) ||
      extraText.toLowerCase().includes(q)
    );
  };

  const filteredMasterRecipes = useMemo(
    () => masterRecipeBook.filter((r) => matchesFilters(r)),
    [masterRecipeBook, search, folderFilter]
  );

  const filteredPlayerRecipes = useMemo(
    () => playerRecipesAll.filter((item) => matchesFilters(item.recipe, item.ownerName)),
    [playerRecipesAll, search, folderFilter]
  );

  if (!isOpen) return null;

  const startEditing = (rec: SavedRecipePreset) => {
    setEditingId(rec.id);
    setEditName(rec.name);
    setEditNotes(rec.notes);
  };

  const submitEdit = async (isMasterEntry: boolean, recipeId: string) => {
    if (!editName.trim() || savingEdit) return;
    setSavingEdit(true);
    try {
      if (isMasterEntry && onUpdateMasterRecipe) {
        await onUpdateMasterRecipe(recipeId, { name: editName.trim(), notes: editNotes.trim() });
      } else if (!isMasterEntry && onUpdatePlayerRecipe) {
        await onUpdatePlayerRecipe(recipeId, { name: editName.trim(), notes: editNotes.trim() });
      }
      setEditingId(null);
    } finally {
      setSavingEdit(false);
    }
  };

  const handleSaveCurrentDraft = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newName.trim() || placed.length === 0) return;
    if (viewingMasterBook && onSaveMasterRecipe) {
      onSaveMasterRecipe(newName.trim(), newNotes.trim());
    } else if (onSavePlayerRecipe) {
      onSavePlayerRecipe(newName.trim(), newNotes.trim());
    }
    setNewName('');
    setNewNotes('');
  };

  const handleCreateFolderSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newFolderName.trim() || !onCreateFolder) return;
    await onCreateFolder(viewingMasterBook, newFolderName.trim());
    setNewFolderName('');
  };

  const renderRecipeCard = (
    rec: SavedRecipePreset,
    opts: {
      isMasterBookEntry: boolean;
      ownerId?: string;
      ownerName?: string;
      canEdit: boolean;
      canDelete: boolean;
    }
  ) => {
    const isEditing = editingId === rec.id;
    const selectedTargetId = grantTargets[rec.id] ?? allPlayers[0]?.id ?? '';
    const cardFolders = opts.isMasterBookEntry ? masterFolders : playerFolders;

    return (
      <div
        key={`${opts.ownerName ?? 'm'}-${rec.id}`}
        className="flex flex-col justify-between rounded-xl border border-[#3B2E1E] bg-[#1B1611] p-4 shadow-lg"
      >
        <div className="flex flex-col gap-3 sm:flex-row">
          <RecipeRoutePreviewSvg
            recipe={rec}
            ingredientsById={ingredientsById}
            categories={categories}
          />

          <div className="min-w-0 flex-1">
            {isEditing ? (
              <div className="space-y-2">
                <input
                  type="text"
                  value={editName}
                  onChange={(e) => setEditName(e.target.value)}
                  maxLength={48}
                  placeholder="Название рецепта"
                  className="w-full rounded border border-[#D9A441]/60 bg-[#0F0C09] px-2.5 py-1.5 text-sm font-semibold text-[#F7EEDB] focus:outline-none"
                />
                <textarea
                  value={editNotes}
                  onChange={(e) => setEditNotes(e.target.value)}
                  maxLength={300}
                  rows={2}
                  placeholder="Заметки алхимика..."
                  className="w-full rounded border border-[#3E3020] bg-[#0F0C09] px-2.5 py-1.5 text-xs text-[#D8CBB4] focus:border-[#D9A441] focus:outline-none"
                />
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={savingEdit}
                    onClick={() => submitEdit(opts.isMasterBookEntry, rec.id)}
                    className="flex items-center gap-1 rounded bg-[#D9A441] px-2.5 py-1 text-xs font-semibold text-[#14100B] hover:bg-[#E6B85C]"
                  >
                    <Check className="h-3.5 w-3.5" />
                    Сохранить
                  </button>
                  <button
                    type="button"
                    onClick={() => setEditingId(null)}
                    className="rounded border border-[#3E3020] px-2.5 py-1 text-xs text-[#A69780] hover:text-[#F7EEDB]"
                  >
                    Отмена
                  </button>
                </div>
              </div>
            ) : (
              <>
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    {opts.ownerName && (
                      <div className="flex flex-wrap items-center gap-2 text-[11px] font-semibold text-[#D9A441]">
                        <span>Алхимик: {opts.ownerName}</span>
                        {isMaster && !opts.isMasterBookEntry && (
                          <span
                            className={`rounded px-1.5 py-0.5 text-[10px] font-semibold ${
                              rec.effectsRevealed ??
                              (rec.revealedEffects !== undefined ||
                                rec.revealedSolvent !== undefined ||
                                rec.isPurePoison !== undefined)
                                ? 'bg-[#122017] text-[#4ADE80]'
                                : 'bg-[#261D12] text-[#EBB956]'
                            }`}
                          >
                            {rec.effectsRevealed ??
                            (rec.revealedEffects !== undefined ||
                              rec.revealedSolvent !== undefined ||
                              rec.isPurePoison !== undefined)
                              ? 'Раскрыто игроку'
                              : 'Скрыто от игрока'}
                          </span>
                        )}
                      </div>
                    )}
                    <h3 className="truncate font-display text-base font-bold text-[#F7EEDB]">
                      {rec.name}
                    </h3>
                    {(() => {
                      const exitCorner = getHexCornerNumber(
                        rec.startSolventHexKey,
                        rec.steps[0]?.startVertex
                      );
                      return (
                        <div className="font-mono-nums mt-0.5 text-[11px] text-[#9E8F79]">
                          Основа: <span className="text-[#4DA6C9]">{rec.startSolventName}</span>
                          {exitCorner ? (
                            <>
                              {' · '}Угол выхода: <span className="text-[#F5E6C4]">{exitCorner}</span>
                            </>
                          ) : null}
                          {' · '}Шагов: {rec.steps.length}
                        </div>
                      );
                    })()}
                  </div>

                  <div className="flex shrink-0 items-center gap-1">
                    {opts.canEdit && (
                      <button
                        type="button"
                        onClick={() => {
                          if (opts.isMasterBookEntry && onUpdateMasterRecipe) {
                            onUpdateMasterRecipe(rec.id, { isFavorite: !rec.isFavorite });
                          } else if (!opts.isMasterBookEntry && onUpdatePlayerRecipe) {
                            onUpdatePlayerRecipe(rec.id, { isFavorite: !rec.isFavorite });
                          }
                        }}
                        title={rec.isFavorite ? 'Убрать из избранного' : 'В избранное'}
                        className={`flex h-7 w-7 items-center justify-center rounded border transition-colors ${
                          rec.isFavorite
                            ? 'border-[#D9A441]/60 bg-[#2A2012] text-[#D9A441]'
                            : 'border-[#3E3020] text-[#7A6D5A] hover:text-[#D9A441]'
                        }`}
                      >
                        <Star
                          className="h-3.5 w-3.5"
                          fill={rec.isFavorite ? '#D9A441' : 'none'}
                        />
                      </button>
                    )}
                    {opts.canEdit && (
                      <button
                        type="button"
                        onClick={() => startEditing(rec)}
                        title="Переименовать и изменить заметки"
                        className="flex h-7 w-7 items-center justify-center rounded border border-[#3E3020] text-[#A69780] hover:border-[#D9A441] hover:text-[#F5E6C4]"
                      >
                        <Pencil className="h-3.5 w-3.5" />
                      </button>
                    )}
                    {opts.canDelete && (
                      <button
                        type="button"
                        onClick={() => {
                          if (opts.isMasterBookEntry && onDeleteMasterRecipe) {
                            onDeleteMasterRecipe(rec.id);
                          } else if (!opts.isMasterBookEntry && onDeletePlayerRecipe) {
                            onDeletePlayerRecipe(rec.id, opts.ownerId);
                          }
                        }}
                        title="Удалить рецепт"
                        className="flex h-7 w-7 items-center justify-center rounded border border-[#3E3020] text-[#A69780] hover:border-[#C94A5A] hover:text-[#FBB6BE]"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </div>
                </div>

                <div className="mt-2 flex flex-wrap items-center gap-x-1.5 gap-y-1 text-xs text-[#C5B59B]">
                  {rec.steps.length > 0
                    ? rec.steps.map((step, sIdx) => {
                        const ingDef = ingredientsById.get(step.ingredientId);
                        const ingName = ingDef?.name ?? rec.ingredientNames[sIdx] ?? 'Ингредиент';
                        const prepSeq = step.prep
                          ? step.prep.order && step.prep.order.length > 0
                            ? step.prep.order
                            : ([
                                step.prep.mortarTrim !== null ? 'mortar' : null,
                                step.prep.dry ? 'dry' : null,
                                step.prep.ether ? 'ether' : null,
                              ].filter(Boolean) as PrepType[])
                          : [];
                        return (
                          <React.Fragment key={`${step.ingredientId}-${sIdx}`}>
                            {sIdx > 0 && <span className="text-[#7A6D5A]">→</span>}
                            <span className="inline-flex items-center gap-1">
                              <span>{ingName}</span>
                              {prepSeq.map((pType, pIdx) => {
                                if (pType === 'mortar') {
                                  return (
                                    <span
                                      key={pIdx}
                                      title={
                                        step.prep?.mortarTrim === 'start'
                                          ? 'Перемол (начало)'
                                          : step.prep?.mortarTrim === 'end'
                                          ? 'Перемол (конец)'
                                          : 'Перемол'
                                      }
                                      className="inline-flex items-center text-[#D9A441]"
                                    >
                                      <MortarSvg className="h-3 w-3" />
                                    </span>
                                  );
                                }
                                if (pType === 'dry') {
                                  return (
                                    <span
                                      key={pIdx}
                                      title="Сушка"
                                      className="inline-flex items-center text-[#EBB956]"
                                    >
                                      <Sun className="h-3 w-3" />
                                    </span>
                                  );
                                }
                                return (
                                  <span
                                    key={pIdx}
                                    title="Эфир"
                                    className="inline-flex items-center text-[#4DA6C9]"
                                  >
                                    <Wind className="h-3 w-3" />
                                  </span>
                                );
                              })}
                            </span>
                          </React.Fragment>
                        );
                      })
                    : rec.ingredientNames.join(' → ')}
                </div>

                {opts.canEdit && cardFolders.length > 0 && (
                  <div className="mt-1.5 flex items-center gap-1.5">
                    <Folder className="h-3 w-3 text-[#9E8F79]" />
                    <select
                      value={rec.folderId ?? ''}
                      onChange={(e) => {
                        const val = e.target.value || null;
                        if (opts.isMasterBookEntry && onUpdateMasterRecipe) {
                          onUpdateMasterRecipe(rec.id, { folderId: val });
                        } else if (!opts.isMasterBookEntry && onUpdatePlayerRecipe) {
                          onUpdatePlayerRecipe(rec.id, { folderId: val });
                        }
                      }}
                      className="rounded border border-[#322619] bg-[#120E0B] px-1.5 py-0.5 text-[11px] text-[#D8CBB4]"
                    >
                      <option value="">Без папки</option>
                      {cardFolders.map((f) => (
                        <option key={f.id} value={f.id}>
                          {f.name}
                        </option>
                      ))}
                    </select>
                  </div>
                )}

                {rec.notes && (
                  <p className="mt-1.5 rounded border border-[#2F2418] bg-[#14100C] px-2.5 py-1.5 text-xs italic text-[#B7AA94]">
                    {rec.notes}
                  </p>
                )}
              </>
            )}
          </div>
        </div>

        {/* Effects summary */}
        <div className="mt-3 border-t border-[#322619] pt-2.5">
          {(() => {
            const isRevealedToPlayer =
              rec.effectsRevealed ??
              (rec.revealedEffects !== undefined ||
                rec.revealedSolvent !== undefined ||
                rec.isPurePoison !== undefined);

            if (!isMaster && !isRevealedToPlayer) {
              return (
                <div className="space-y-1.5">
                  {showEffectDetails &&
                    rec.previewDescriptions &&
                    rec.previewDescriptions.length > 0 && (
                      <div className="space-y-0.5 text-[11px] leading-snug">
                        {rec.previewDescriptions.map((desc, idx) => (
                          <div key={idx} className="text-[#9E8F79]">
                            <span className="text-[#7E705D]">Описание:</span> {desc}
                          </div>
                        ))}
                      </div>
                    )}
                  <div className="flex items-center gap-1.5 text-xs text-[#9E8F79]">
                    <EyeOff className="h-3.5 w-3.5 shrink-0 text-[#D9A441]" />
                    <span>Эффекты скрыты до раскрытия</span>
                  </div>
                </div>
              );
            }

            if (rec.isPurePoison) {
              return (
                <div className="flex items-center gap-1.5 text-xs font-medium text-[#A3E635]">
                  <Skull className="h-3.5 w-3.5" />
                  Перегрузка токсичности — чистый яд
                </div>
              );
            }

            if (rec.revealedEffects && rec.revealedEffects.length > 0) {
              return (
                <div className="space-y-1.5">
                  {rec.revealedEffects.map((eff) => {
                    const { shortDesc, effectText } = resolvePotionEffectDisplay(
                      eff,
                      effectsCatalog
                    );
                    return (
                      <div key={eff.hexKey} className="space-y-0.5 text-xs">
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex min-w-0 items-center gap-1.5">
                            <EffectIcon
                              symbol={eff.symbol}
                              color={eff.color}
                              imageUrl={eff.imageUrl}
                              size={16}
                            />
                            <span className="truncate font-semibold" style={{ color: eff.color }}>
                              {eff.name}
                            </span>
                          </div>
                          <span className="font-mono-nums shrink-0 text-[11px] font-bold text-[#E6D9C2]">
                            Ур. {eff.level}
                          </span>
                        </div>
                        {showEffectDetails && (
                          <div className="space-y-0.5 pl-5 text-[11px] leading-snug">
                            {shortDesc && (
                              <div className="text-[#9E8F79]">
                                <span className="text-[#7E705D]">Описание:</span> {shortDesc}
                              </div>
                            )}
                            {effectText && (
                              <div className="text-[#D8CBB4]">
                                <span className="text-[#9E8F79]">Эффект:</span> {effectText}
                              </div>
                            )}
                          </div>
                        )}
                      </div>
                    );
                  })}
                  {rec.revealedSolvent && (
                    <div className="text-xs font-medium text-[#4DA6C9]">
                      Трансмутация: {rec.revealedSolvent.name} (Ур. {rec.revealedSolvent.level})
                    </div>
                  )}
                </div>
              );
            }

            if (rec.revealedSolvent) {
              return (
                <div className="text-xs font-medium text-[#4DA6C9]">
                  Трансмутация: {rec.revealedSolvent.name} (Ур. {rec.revealedSolvent.level})
                </div>
              );
            }

            if (isRevealedToPlayer || rec.revealedEffects !== undefined) {
              return (
                <div className="text-xs text-[#857966]">
                  Эффекты не задеты — пустой отвар
                </div>
              );
            }

            return <div className="text-xs text-[#857966]">Эффекты не зафиксированы</div>;
          })()}
        </div>

        {/* Actions Footer */}
        <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
          {isCraftingView && onLoadRecipe && (
            <button
              type="button"
              onClick={() => {
                onLoadRecipe(rec);
                onClose();
              }}
              className="flex items-center gap-1.5 rounded-md border border-[#D9A441]/60 bg-[#251D12] px-3 py-1.5 text-xs font-semibold text-[#F5E6C4] hover:bg-[#D9A441] hover:text-[#14100B]"
            >
              <Play className="h-3.5 w-3.5" />
              Загрузить на поле
            </button>
          )}

          {isMaster && opts.isMasterBookEntry && onGrantMasterRecipe && allPlayers.length > 0 && (
            <div className="ml-auto flex items-center gap-1.5">
              <select
                value={selectedTargetId}
                onChange={(e) =>
                  setGrantTargets((prev) => ({ ...prev, [rec.id]: e.target.value }))
                }
                className="rounded border border-[#3E3020] bg-[#0F0C09] px-2 py-1 text-xs text-[#F0E6D2]"
              >
                {allPlayers.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
              <button
                type="button"
                onClick={() => selectedTargetId && onGrantMasterRecipe(rec.id, selectedTargetId)}
                className="flex items-center gap-1 rounded bg-[#D9A441] px-2.5 py-1 text-xs font-semibold text-[#14100B] hover:bg-[#E6B85C]"
              >
                <Send className="h-3 w-3" />
                Выдать игроку
              </button>
            </div>
          )}

          {isMaster && !opts.isMasterBookEntry && (
            <div className="ml-auto flex flex-wrap items-center gap-1.5">
              {onRevealPlayerRecipe &&
                opts.ownerId &&
                !(
                  rec.effectsRevealed ??
                  (rec.revealedEffects !== undefined ||
                    rec.revealedSolvent !== undefined ||
                    rec.isPurePoison !== undefined)
                ) && (
                  <button
                    type="button"
                    disabled={revealingId === rec.id}
                    onClick={async () => {
                      if (!opts.ownerId) return;
                      setRevealingId(rec.id);
                      try {
                        await onRevealPlayerRecipe(opts.ownerId, rec.id);
                      } finally {
                        setRevealingId(null);
                      }
                    }}
                    className="flex items-center gap-1 rounded bg-[#D9A441] px-2.5 py-1 text-xs font-semibold text-[#14100B] hover:bg-[#E6B85C] disabled:opacity-60"
                  >
                    <Eye className="h-3.5 w-3.5" />
                    Раскрыть эффекты
                  </button>
                )}
              {onCopyToMasterBook && (
                <button
                  type="button"
                  onClick={() => onCopyToMasterBook(rec, opts.ownerName || 'Игрок')}
                  className="flex items-center gap-1 rounded border border-[#3E3020] bg-[#14100C] px-2.5 py-1 text-xs font-medium text-[#D9A441] hover:border-[#D9A441]"
                >
                  <CopyPlus className="h-3.5 w-3.5" />В книгу Мастера
                </button>
              )}
            </div>
          )}
        </div>
      </div>
    );
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/82 p-2.5 sm:p-5"
      role="dialog"
      aria-modal="true"
      aria-label="Книга рецептов"
    >
      <div className="alchemy-brass-glow relative flex h-full w-full flex-col overflow-hidden rounded-xl border border-[#4D3B26] bg-[#14100C] shadow-2xl">
        {/* Corner Ornaments */}
        <span className="pointer-events-none absolute top-2.5 left-2.5 h-3 w-3 border-t border-l border-[#D9A441]/60" />
        <span className="pointer-events-none absolute top-2.5 right-2.5 h-3 w-3 border-t border-r border-[#D9A441]/60" />
        <span className="pointer-events-none absolute bottom-2.5 left-2.5 h-3 w-3 border-b border-l border-[#D9A441]/60" />
        <span className="pointer-events-none absolute right-2.5 bottom-2.5 h-3 w-3 border-r border-b border-[#D9A441]/60" />

        {/* Header */}
        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-[#34281A] bg-[#18130E] px-6 py-4">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-lg border border-[#D9A441]/45 bg-[#231B12] text-[#D9A441]">
              <BookOpen className="h-5 w-5" />
            </div>
            <div>
              <h2 className="font-display text-xl font-bold text-[#F7EEDB]">Гримуар рецептов</h2>
              <p className="text-xs text-[#9E8F79]">
                {isMaster
                  ? 'Книга Мастера и все отвары, созданные игроками'
                  : 'Сваренные отвары, папки и избранные пресеты'}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <button
              type="button"
              onClick={() => setShowEffectDetails((v) => !v)}
              className="flex items-center gap-1.5 rounded-lg border border-[#3E3020] bg-[#120E0B] px-3 py-2 text-xs font-medium text-[#D8CBB4] transition-colors hover:border-[#D9A441] hover:text-[#F5E6C4]"
            >
              {showEffectDetails ? (
                <EyeOff className="h-3.5 w-3.5 text-[#D9A441]" />
              ) : (
                <Eye className="h-3.5 w-3.5 text-[#D9A441]" />
              )}
              <span>{showEffectDetails ? 'Скрыть описания' : 'Показать описания'}</span>
            </button>

            <div className="relative">
              <Search className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-[#9E8F79]" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Поиск по названию, эффекту, составу..."
                className="w-56 rounded-lg border border-[#3E3020] bg-[#0E0B09] py-2 pr-3 pl-9 text-xs text-[#F7EEDB] placeholder-[#6B5E4C] focus:border-[#D9A441] focus:outline-none sm:w-72"
              />
            </div>

            <button
              type="button"
              onClick={onClose}
              aria-label="Закрыть книгу рецептов"
              className="flex h-9 w-9 items-center justify-center rounded-lg border border-[#3E3020] text-[#A69780] transition-colors hover:border-[#D9A441] hover:text-[#F7EEDB]"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Master Sub-Tabs / Filter Bar */}
        {isMaster && (
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#302518] bg-[#120E0B] px-6 py-2.5 text-xs">
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => {
                  setMasterTab('master_book');
                  setFolderFilter('all');
                }}
                className={`rounded-md px-3.5 py-1.5 font-semibold transition-colors ${
                  masterTab === 'master_book'
                    ? 'bg-[#D9A441] text-[#14100B]'
                    : 'text-[#A69780] hover:bg-[#221A12] hover:text-[#F7EEDB]'
                }`}
              >
                Книга Мастера ({masterRecipeBook.length})
              </button>
              <button
                type="button"
                onClick={() => {
                  setMasterTab('players_books');
                  setFolderFilter('all');
                }}
                className={`rounded-md px-3.5 py-1.5 font-semibold transition-colors ${
                  masterTab === 'players_books'
                    ? 'bg-[#D9A441] text-[#14100B]'
                    : 'text-[#A69780] hover:bg-[#221A12] hover:text-[#F7EEDB]'
                }`}
              >
                Рецепты игроков ({allPlayers.reduce((s, p) => s + p.recipeBook.length, 0)})
              </button>
            </div>

            {masterTab === 'players_books' && allPlayers.length > 0 && (
              <select
                value={playerFilterId}
                onChange={(e) => setPlayerFilterId(e.target.value)}
                className="rounded-md border border-[#3E3020] bg-[#0F0C09] px-3 py-1.5 text-xs text-[#F0E6D2]"
              >
                <option value="all">Все игроки</option>
                {allPlayers.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name} ({p.recipeBook.length})
                  </option>
                ))}
              </select>
            )}
          </div>
        )}

        {/* Folder & Favorites Strip */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#2C2116] bg-[#16120D] px-6 py-2.5 text-xs">
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => setFolderFilter('all')}
              className={`rounded-md px-2.5 py-1 font-medium transition-colors ${
                folderFilter === 'all'
                  ? 'bg-[#2D2317] text-[#F5E6C4]'
                  : 'text-[#9E8F79] hover:text-[#F0E6D2]'
              }`}
            >
              Все
            </button>
            <button
              type="button"
              onClick={() => setFolderFilter('favorites')}
              className={`flex items-center gap-1 rounded-md px-2.5 py-1 font-medium transition-colors ${
                folderFilter === 'favorites'
                  ? 'bg-[#2D2317] text-[#D9A441]'
                  : 'text-[#9E8F79] hover:text-[#D9A441]'
              }`}
            >
              <Star className="h-3 w-3" fill={folderFilter === 'favorites' ? '#D9A441' : 'none'} />
              Избранное
            </button>
            <button
              type="button"
              onClick={() => setFolderFilter('none')}
              className={`rounded-md px-2.5 py-1 font-medium transition-colors ${
                folderFilter === 'none'
                  ? 'bg-[#2D2317] text-[#F5E6C4]'
                  : 'text-[#9E8F79] hover:text-[#F0E6D2]'
              }`}
            >
              Без папки
            </button>
            {activeFolders.map((fld) => (
              <div
                key={fld.id}
                className={`flex items-center gap-1 rounded-md border px-2 py-0.5 transition-colors ${
                  folderFilter === fld.id
                    ? 'border-[#D9A441]/60 bg-[#2A2014] text-[#F5E6C4]'
                    : 'border-[#322619] bg-[#120E0A] text-[#A69780]'
                }`}
              >
                <button
                  type="button"
                  onClick={() => setFolderFilter(fld.id)}
                  className="flex items-center gap-1 py-0.5 font-medium"
                >
                  <Folder className="h-3 w-3 text-[#D9A441]" />
                  {fld.name}
                </button>
                {canManageFolders && onDeleteFolder && (
                  <button
                    type="button"
                    onClick={() => {
                      if (folderFilter === fld.id) setFolderFilter('all');
                      onDeleteFolder(viewingMasterBook, fld.id);
                    }}
                    title="Удалить папку"
                    className="ml-0.5 text-[#7A6D5A] hover:text-[#FBB6BE]"
                  >
                    <X className="h-3 w-3" />
                  </button>
                )}
              </div>
            ))}
          </div>

          {canManageFolders && onCreateFolder && (
            <form onSubmit={handleCreateFolderSubmit} className="flex items-center gap-1.5">
              <input
                type="text"
                value={newFolderName}
                onChange={(e) => setNewFolderName(e.target.value)}
                placeholder="Новая папка..."
                maxLength={28}
                className="w-36 rounded border border-[#3E3020] bg-[#0E0B09] px-2.5 py-1 text-xs text-[#F7EEDB] placeholder-[#6B5E4C] focus:border-[#D9A441] focus:outline-none"
              />
              <button
                type="submit"
                className="flex items-center gap-1 rounded border border-[#D9A441]/55 bg-[#231B12] px-2.5 py-1 text-xs font-medium text-[#F5E6C4] hover:bg-[#D9A441] hover:text-[#14100B]"
              >
                <FolderPlus className="h-3.5 w-3.5" />
                Создать
              </button>
            </form>
          )}
        </div>

        {/* Body */}
        <div className="alchemy-scroll flex-1 overflow-y-auto p-6">
          {placed.length > 0 && (isCraftingView || viewingMasterBook) && (
            <form
              onSubmit={handleSaveCurrentDraft}
              className="mb-6 flex flex-wrap items-center gap-3 rounded-xl border border-[#D9A441]/35 bg-[#1C1610] p-4"
            >
              <div className="flex items-center gap-2 text-xs font-semibold text-[#D9A441]">
                <BookmarkPlus className="h-4 w-4" />
                <span>Сохранить текущую схему с поля ({placed.length} шаг.):</span>
              </div>
              <input
                type="text"
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
                placeholder="Название рецепта..."
                required
                className="min-w-[180px] flex-1 rounded border border-[#3E3020] bg-[#0E0B09] px-3 py-1.5 text-xs text-[#F7EEDB] placeholder-[#6B5E4C] focus:border-[#D9A441] focus:outline-none"
              />
              <input
                type="text"
                value={newNotes}
                onChange={(e) => setNewNotes(e.target.value)}
                placeholder="Заметка (необязательно)..."
                className="min-w-[180px] flex-1 rounded border border-[#3E3020] bg-[#0E0B09] px-3 py-1.5 text-xs text-[#F7EEDB] placeholder-[#6B5E4C] focus:border-[#D9A441] focus:outline-none"
              />
              <button
                type="submit"
                className="rounded-md bg-[#D9A441] px-4 py-1.5 text-xs font-semibold text-[#14100B] hover:bg-[#E6B85C]"
              >
                {viewingMasterBook ? 'Сохранить в книгу Мастера' : 'Записать в книгу'}
              </button>
            </form>
          )}

          {viewingMasterBook ? (
            filteredMasterRecipes.length === 0 ? (
              <div className="rounded-xl border border-[#34281A] bg-[#18130E] p-10 text-center text-sm text-[#9E8F79]">
                Книга Мастера пуста или нет рецептов в выбранной папке.
              </div>
            ) : (
              <div className="grid grid-cols-1 gap-4 lg:grid-cols-2 xl:grid-cols-3">
                {filteredMasterRecipes.map((rec) =>
                  renderRecipeCard(rec, {
                    isMasterBookEntry: true,
                    canEdit: true,
                    canDelete: true,
                  })
                )}
              </div>
            )
          ) : filteredPlayerRecipes.length === 0 ? (
            <div className="rounded-xl border border-[#34281A] bg-[#18130E] p-10 text-center text-sm text-[#9E8F79]">
              Рецептов пока нет. Приготовьте отвар на алхимическом поле — он автоматически попадёт сюда!
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-4 lg:grid-cols-2 xl:grid-cols-3">
              {filteredPlayerRecipes.map((item) =>
                renderRecipeCard(item.recipe, {
                  isMasterBookEntry: false,
                  ownerId: item.ownerId,
                  ownerName: isMaster ? item.ownerName : undefined,
                  canEdit: !isMaster || activePlayer?.id === item.ownerId,
                  canDelete: !isMaster || Boolean(onDeletePlayerRecipe),
                })
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
