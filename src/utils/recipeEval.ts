import { getCategoryStyle } from '../constants/alchemyDefaults.ts';
import type {
  BoardHexEntry,
  BrewedPotion,
  CustomCategoryDefinition,
  CustomEffectDefinition,
  IngredientDefinition,
  PlacedIngredient,
  PotionEffectResult,
  PotionSolventResult,
  PrepState,
  PublicBrewedPotion,
  RecipePresetStep,
  SavedRecipePreset,
} from '../types/alchemy.ts';
import { formatEffectText } from './effectFormat.ts';
import {
  buildHexCell,
  computeChainState,
  evaluateActiveHexes,
  validatePatternPlacement,
} from './hexGrid.ts';

export function buildRecipeSignature(
  startSolventHexKey: string,
  steps: RecipePresetStep[]
): string {
  const normSteps = steps.map((s) => ({
    ingredientId: s.ingredientId,
    prep: {
      mortarTrim: s.prep?.mortarTrim ?? null,
      dry: Boolean(s.prep?.dry),
      ether: Boolean(s.prep?.ether),
      order: Array.isArray(s.prep?.order) ? s.prep.order : [],
    },
    startVertexKey: s.startVertex?.key ?? `${s.startVertex?.vx ?? 0},${s.startVertex?.vy ?? 0}`,
    chosenStartIndex: s.chosenStartIndex ?? 0,
    chosenRouteIndex: s.chosenRouteIndex ?? 0,
    chosenDashedIds: Array.isArray(s.chosenDashedIds) ? [...s.chosenDashedIds].sort() : [],
  }));
  return JSON.stringify({ startSolventHexKey, steps: normSteps });
}

export function buildPotionOutcomeSignature(p: BrewedPotion): string {
  const sortedEffects = [...p.effects]
    .sort((a, b) => a.hexKey.localeCompare(b.hexKey) || a.effectId.localeCompare(b.effectId))
    .map((e) => `${e.hexKey}:${e.effectId}:${e.level}`);
  const solv = p.transmutedSolvent
    ? `${p.transmutedSolvent.hexKey}:${p.transmutedSolvent.level}`
    : '';
  return JSON.stringify({
    playerId: p.playerId,
    startSolventHexKey: p.startSolventHexKey,
    isPurePoison: p.isPurePoison,
    totalToxicity: p.totalToxicity,
    maxCapacity: p.maxCapacity,
    effects: sortedEffects,
    transmutedSolvent: solv,
  });
}

export function findDuplicateRecipe(
  book: SavedRecipePreset[],
  startSolventHexKey: string,
  steps: RecipePresetStep[]
): SavedRecipePreset | undefined {
  const sig = buildRecipeSignature(startSolventHexKey, steps);
  return book.find((r) => buildRecipeSignature(r.startSolventHexKey, r.steps) === sig);
}

export function isRecipeRevealed(rec: SavedRecipePreset): boolean {
  return (
    rec.revealedEffects !== undefined ||
    rec.revealedSolvent !== undefined ||
    rec.isPurePoison !== undefined
  );
}

export function isBlindRecipePlaceholderName(name: string): boolean {
  return /^Отвар №\d+/.test(name.trim());
}

export function resolveKnownPotionTitle(recipeName: string, generatedTitle: string): string {
  const trimmed = recipeName.trim();
  if (trimmed && !isBlindRecipePlaceholderName(trimmed)) {
    return trimmed;
  }
  return generatedTitle;
}

export function getLastStepEffectHexKeys(params: {
  startSolventHexKey: string;
  steps: RecipePresetStep[];
  boardHexes: Record<string, BoardHexEntry>;
  ingredients: IngredientDefinition[];
}): Set<string> | null {
  const { startSolventHexKey, steps, boardHexes, ingredients } = params;
  const solventEntry = boardHexes[startSolventHexKey];
  if (!solventEntry || solventEntry.kind !== 'solvent' || steps.length === 0) {
    return null;
  }

  const startHex = buildHexCell(solventEntry.q, solventEntry.r, boardHexes);
  const placedSteps: PlacedIngredient[] = [];
  for (let i = 0; i < steps.length; i++) {
    const step = steps[i];
    const ing = ingredients.find((x) => x.id === step.ingredientId);
    if (!ing) return null;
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
      startHex,
      startIdx,
      routeIdx,
      step.chosenDashedIds
    );
    if (!check.valid) return null;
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
      color: '#D9A441',
    });
  }

  const lastStep = placedSteps[placedSteps.length - 1];
  if (!lastStep) return null;
  const endKeys = new Set(lastStep.finishVertices.map((v) => v.key));
  const result = new Set<string>();
  for (const entry of Object.values(boardHexes)) {
    if (entry.kind !== 'effect') continue;
    const cell = buildHexCell(entry.q, entry.r, boardHexes);
    if (cell.vertices.some((v) => endKeys.has(v.key))) {
      result.add(cell.key);
    }
  }
  return result;
}

export function extractPreviewDescriptions(
  effects: PotionEffectResult[],
  effectsCatalog: Record<string, CustomEffectDefinition>,
  finalEffectHexKeys?: Set<string> | null
): string[] {
  const sourceEffects =
    finalEffectHexKeys !== undefined && finalEffectHexKeys !== null
      ? effects.filter((e) => finalEffectHexKeys.has(e.hexKey))
      : effects;
  const out: string[] = [];
  const seen = new Set<string>();
  for (const eff of sourceEffects) {
    const raw = (effectsCatalog[eff.effectId]?.shortDesc ?? eff.shortDesc ?? '').trim();
    if (raw && !seen.has(raw)) {
      seen.add(raw);
      out.push(raw);
    }
  }
  return out;
}

export function buildPotionTitleFromOutcome(params: {
  isPurePoison: boolean;
  totalToxicity: number;
  activeEffects: PotionEffectResult[];
  transmutedSolvent: PotionSolventResult | null;
}): string {
  const { isPurePoison, totalToxicity, activeEffects, transmutedSolvent } = params;
  if (isPurePoison) {
    return `Чистый яд (${totalToxicity}d6)`;
  }
  if (activeEffects.length > 0) {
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
    let title = `${prefix}: ${activeEffects.map((e) => e.name.toLowerCase()).join(' и ')}`;
    if (transmutedSolvent) {
      title += ` (${transmutedSolvent.name})`;
    }
    return title;
  }
  if (transmutedSolvent) {
    return `Трансмутация: ${transmutedSolvent.name} (Ур. ${transmutedSolvent.level})`;
  }
  return 'Пустой отвар';
}

export interface EvaluatedRecipeOutcome {
  valid: boolean;
  isPurePoison: boolean;
  totalToxicity: number;
  maxCapacity: number;
  effects: PotionEffectResult[];
  transmutedSolvent: PotionSolventResult | null;
  collectedHexKeys: string[];
  finalEffectHexKeys: string[];
  generatedTitle: string;
}

export function evaluateRecipeOutcome(params: {
  startSolventHexKey: string;
  steps: RecipePresetStep[];
  boardHexes: Record<string, BoardHexEntry>;
  effectsCatalog: Record<string, CustomEffectDefinition>;
  ingredients: IngredientDefinition[];
  categories: CustomCategoryDefinition[];
  alchemistLevel?: number;
  toxicityModifier?: number;
}): EvaluatedRecipeOutcome {
  const {
    startSolventHexKey,
    steps,
    boardHexes,
    effectsCatalog,
    ingredients,
    categories,
    alchemistLevel = 5,
    toxicityModifier = 0,
  } = params;

  const solventEntry = boardHexes[startSolventHexKey];
  if (!solventEntry || solventEntry.kind !== 'solvent' || steps.length === 0) {
    return {
      valid: false,
      isPurePoison: false,
      totalToxicity: 0,
      maxCapacity: 0,
      effects: [],
      transmutedSolvent: null,
      collectedHexKeys: [],
      finalEffectHexKeys: [],
      generatedTitle: 'Пустой отвар',
    };
  }

  const startHex = buildHexCell(solventEntry.q, solventEntry.r, boardHexes);
  const placedSteps: PlacedIngredient[] = [];
  for (let i = 0; i < steps.length; i++) {
    const step = steps[i];
    const ing = ingredients.find((x) => x.id === step.ingredientId);
    if (!ing) {
      return {
        valid: false,
        isPurePoison: false,
        totalToxicity: 0,
        maxCapacity: 0,
        effects: [],
        transmutedSolvent: null,
        collectedHexKeys: [],
        finalEffectHexKeys: [],
        generatedTitle: 'Пустой отвар',
      };
    }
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
      startHex,
      startIdx,
      routeIdx,
      step.chosenDashedIds
    );
    if (!check.valid) {
      return {
        valid: false,
        isPurePoison: false,
        totalToxicity: 0,
        maxCapacity: 0,
        effects: [],
        transmutedSolvent: null,
        collectedHexKeys: [],
        finalEffectHexKeys: [],
        generatedTitle: 'Пустой отвар',
      };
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
      color: getCategoryStyle(ing.category, categories).accent,
    });
  }

  const chainState = computeChainState(placedSteps, startHex);
  const { effects, endSolvents } = evaluateActiveHexes(
    chainState.touchedHexCoords,
    boardHexes,
    effectsCatalog,
    chainState.occupiedEdges,
    chainState.openEndpoints,
    startHex.key,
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
  const maxCapacity = Math.max(0, baseSolventCap + alchemistLevel + toxicityModifier);
  const totalToxicity = chainState.totalToxicity;
  const isPurePoison = totalToxicity > maxCapacity;

  const collectedHexKeys: string[] = [];
  if (!isPurePoison) {
    for (const e of activeEffects) collectedHexKeys.push(e.hexKey);
    if (transmutedSolvent) collectedHexKeys.push(transmutedSolvent.hexKey);
  }

  const lastPlaced = placedSteps[placedSteps.length - 1];
  const lastEndKeys = new Set(lastPlaced ? lastPlaced.finishVertices.map((v) => v.key) : []);
  const finalEffectHexKeys: string[] = [];
  for (const eff of activeEffects) {
    const entry = boardHexes[eff.hexKey];
    if (!entry) continue;
    const cell = buildHexCell(entry.q, entry.r, boardHexes);
    if (cell.vertices.some((v) => lastEndKeys.has(v.key))) {
      finalEffectHexKeys.push(eff.hexKey);
    }
  }

  return {
    valid: true,
    isPurePoison,
    totalToxicity,
    maxCapacity,
    effects: isPurePoison ? [] : activeEffects,
    transmutedSolvent: isPurePoison ? null : transmutedSolvent,
    collectedHexKeys,
    finalEffectHexKeys,
    generatedTitle: buildPotionTitleFromOutcome({
      isPurePoison,
      totalToxicity,
      activeEffects,
      transmutedSolvent,
    }),
  };
}

export function sanitizeRecipeForViewer(
  rec: SavedRecipePreset,
  includeSecrets: boolean,
  ctx: {
    potions: BrewedPotion[];
    boardHexes: Record<string, BoardHexEntry>;
    effectsCatalog: Record<string, CustomEffectDefinition>;
    ingredients: IngredientDefinition[];
    categories: CustomCategoryDefinition[];
    alchemistLevel?: number;
    toxicityModifier?: number;
  }
): SavedRecipePreset {
  const linked = rec.linkedPotionId
    ? ctx.potions.find((p) => p.id === rec.linkedPotionId)
    : undefined;

  const revealedToPlayer =
    isRecipeRevealed(rec) || Boolean(linked && (linked.applied || linked.revealedAt));

  const finalHexKeySet = getLastStepEffectHexKeys({
    startSolventHexKey: rec.startSolventHexKey,
    steps: rec.steps,
    boardHexes: ctx.boardHexes,
    ingredients: ctx.ingredients,
  });

  if (revealedToPlayer) {
    const resolvedEffects =
      rec.revealedEffects !== undefined
        ? rec.revealedEffects
        : linked
        ? linked.isPurePoison
          ? []
          : linked.effects
        : undefined;
    const resolvedSolvent =
      rec.revealedSolvent !== undefined
        ? rec.revealedSolvent
        : linked
        ? linked.isPurePoison
          ? null
          : linked.transmutedSolvent
        : undefined;
    const resolvedPoison =
      rec.isPurePoison !== undefined ? rec.isPurePoison : linked?.isPurePoison;

    return {
      ...rec,
      revealedEffects: resolvedEffects,
      revealedSolvent: resolvedSolvent,
      isPurePoison: resolvedPoison,
      effectsRevealed: true,
      previewDescriptions: resolvedPoison
        ? []
        : extractPreviewDescriptions(resolvedEffects ?? [], ctx.effectsCatalog, finalHexKeySet),
    };
  }

  // Not yet revealed to player
  let rawEffects: PotionEffectResult[] = [];
  let rawSolvent: PotionSolventResult | null = null;
  let rawPoison = false;
  let hasOutcome = false;

  if (linked) {
    rawEffects = linked.isPurePoison ? [] : linked.effects;
    rawSolvent = linked.isPurePoison ? null : linked.transmutedSolvent;
    rawPoison = linked.isPurePoison;
    hasOutcome = true;
  } else {
    const evaluated = evaluateRecipeOutcome({
      startSolventHexKey: rec.startSolventHexKey,
      steps: rec.steps,
      boardHexes: ctx.boardHexes,
      effectsCatalog: ctx.effectsCatalog,
      ingredients: ctx.ingredients,
      categories: ctx.categories,
      alchemistLevel: ctx.alchemistLevel,
      toxicityModifier: ctx.toxicityModifier,
    });
    if (evaluated.valid) {
      rawEffects = evaluated.effects;
      rawSolvent = evaluated.transmutedSolvent;
      rawPoison = evaluated.isPurePoison;
      hasOutcome = true;
    }
  }

  const previewDescriptions =
    hasOutcome && !rawPoison
      ? extractPreviewDescriptions(rawEffects, ctx.effectsCatalog, finalHexKeySet)
      : [];

  if (includeSecrets) {
    return {
      ...rec,
      revealedEffects: hasOutcome ? rawEffects : rec.revealedEffects,
      revealedSolvent: hasOutcome ? rawSolvent : rec.revealedSolvent,
      isPurePoison: hasOutcome ? rawPoison : rec.isPurePoison,
      previewDescriptions,
      effectsRevealed: false,
    };
  }

  return {
    ...rec,
    revealedEffects: undefined,
    revealedSolvent: undefined,
    isPurePoison: undefined,
    previewDescriptions,
    effectsRevealed: false,
  };
}

export function sanitizePotionForViewer(
  p: BrewedPotion,
  includeSecrets: boolean,
  ctx: {
    effectsCatalog: Record<string, CustomEffectDefinition>;
    boardHexes?: Record<string, BoardHexEntry>;
    ingredients?: IngredientDefinition[];
    matchedRecipe?: SavedRecipePreset;
  }
): PublicBrewedPotion {
  const matchedKnown = Boolean(ctx.matchedRecipe && isRecipeRevealed(ctx.matchedRecipe));
  const isRevealed = includeSecrets || p.applied || Boolean(p.revealedAt) || matchedKnown;
  const resolvedTitle =
    matchedKnown && ctx.matchedRecipe
      ? resolveKnownPotionTitle(ctx.matchedRecipe.name, p.title)
      : p.title;

  const base: PublicBrewedPotion = {
    id: p.id,
    playerId: p.playerId,
    playerName: p.playerName,
    title: isRevealed ? resolvedTitle : 'Неопознанное зелье',
    quantity: Math.max(1, p.quantity ?? 1),
    startSolventName: p.startSolventName,
    ingredientNames: p.ingredientNames,
    applied: p.applied,
    createdAt: p.createdAt,
    revealedAt: p.revealedAt ?? (matchedKnown ? ctx.matchedRecipe?.createdAt : undefined),
  };

  if (isRevealed) {
    base.totalToxicity = p.totalToxicity;
    base.maxCapacity = p.maxCapacity;
    base.isPurePoison = p.isPurePoison;
    base.effects = p.effects;
    base.transmutedSolvent = p.transmutedSolvent;
  } else {
    const finalHexKeys =
      ctx.boardHexes && ctx.ingredients
        ? getLastStepEffectHexKeys({
            startSolventHexKey: p.startSolventHexKey,
            steps: p.steps,
            boardHexes: ctx.boardHexes,
            ingredients: ctx.ingredients,
          })
        : null;
    base.previewDescriptions = p.isPurePoison
      ? []
      : extractPreviewDescriptions(p.effects, ctx.effectsCatalog, finalHexKeys);
  }

  if (includeSecrets) {
    base.steps = p.steps;
    base.startSolventHexKey = p.startSolventHexKey;
  }

  return base;
}
