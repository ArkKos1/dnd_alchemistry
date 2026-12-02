import JSZip from 'jszip';
import type {
  BoardHexEntry,
  CustomCategoryDefinition,
  CustomEffectDefinition,
  IngredientDefinition,
  PlayerSummary,
  SavedRecipePreset,
} from '../types/alchemy.ts';
import { formatEffectText } from './effectFormat.ts';

export interface ExportDatabasePayload {
  categories: CustomCategoryDefinition[];
  effectsCatalog: Record<string, CustomEffectDefinition>;
  boardHexes: Record<string, BoardHexEntry>;
  discoveredHexKeys?: string[];
  discoveredHexKeysByPlayer?: Record<string, string[]>;
  ingredients: IngredientDefinition[];
  players: PlayerSummary[];
  masterRecipeBook: SavedRecipePreset[];
  masterRecipeFolders?: Array<{ id: string; name: string }>;
  potions?: unknown[];
}

export type ExportEntityKind =
  | 'effects'
  | 'ingredients'
  | 'categories'
  | 'board'
  | 'recipes'
  | 'players';

function csvCell(val: unknown): string {
  const str = val === null || val === undefined ? '' : String(val);
  if (/[",\n\r]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

function buildCsvString(headers: string[], rows: unknown[][]): string {
  const lines = [headers.map(csvCell).join(',')];
  for (const row of rows) {
    lines.push(row.map(csvCell).join(','));
  }
  return '\uFEFF' + lines.join('\r\n');
}

export function buildEffectsCsv(effectsCatalog: Record<string, CustomEffectDefinition>): string {
  const headers = [
    'ID',
    'Название',
    'Описание',
    'Шаблон эффекта',
    'Символ',
    'Цвет',
    'Уровень 1',
    'Уровень 2',
    'Уровень 3',
    'Уровень 4',
    'Уровень 5',
  ];
  const rows = Object.values(effectsCatalog).map((e) => [
    e.id,
    e.name,
    e.shortDesc ?? '',
    e.effectTemplate ?? '',
    e.symbol,
    e.color,
    e.levelDescriptions?.[0] ?? '',
    e.levelDescriptions?.[1] ?? '',
    e.levelDescriptions?.[2] ?? '',
    e.levelDescriptions?.[3] ?? '',
    e.levelDescriptions?.[4] ?? '',
  ]);
  return buildCsvString(headers, rows);
}

export function buildIngredientsCsv(ingredients: IngredientDefinition[]): string {
  const headers = [
    'ID',
    'Название',
    'Категория',
    'Описание',
    'Токсичность',
    'Доступная обработка',
    'Обязательная обработка',
    'Сегментов',
    'Бензольных колец',
  ];
  const rows = ingredients.map((ing) => [
    ing.id,
    ing.name,
    ing.categoryLabel || ing.category,
    ing.description ?? '',
    ing.toxicity,
    (ing.supportedPreps ?? []).join('; '),
    ing.mandatoryPrep ?? '',
    ing.pattern?.segments?.length ?? 0,
    ing.pattern?.benzeneRings?.length ?? 0,
  ]);
  return buildCsvString(headers, rows);
}

export function buildRecipesCsv(
  masterRecipeBook: SavedRecipePreset[],
  players: PlayerSummary[]
): string {
  const headers = [
    'Книга',
    'ID',
    'Название',
    'Растворитель',
    'Ингредиенты',
    'Эффекты',
    'Чистый яд',
    'Заметки',
  ];
  const rows: unknown[][] = [];

  const pushRecipe = (owner: string, r: SavedRecipePreset) => {
    const effectsSummary = (r.revealedEffects ?? [])
      .map((ef) => `${ef.name} Ур.${ef.level}: ${ef.description}`)
      .join(' | ');
    rows.push([
      owner,
      r.id,
      r.name,
      r.startSolventName,
      (r.ingredientNames ?? []).join(' -> '),
      effectsSummary,
      r.isPurePoison ? 'Да' : 'Нет',
      r.notes ?? '',
    ]);
  };

  for (const r of masterRecipeBook) pushRecipe('Мастер', r);
  for (const p of players) {
    for (const r of p.recipeBook ?? []) {
      pushRecipe(p.name, r);
    }
  }
  return buildCsvString(headers, rows);
}

export function buildBoardCsv(
  boardHexes: Record<string, BoardHexEntry>,
  effectsCatalog: Record<string, CustomEffectDefinition>
): string {
  const headers = [
    'Координаты',
    'q',
    'r',
    'Тип',
    'Название',
    'Вместимость яда',
    'Уровень 1 эффект',
    'Виден сразу',
  ];
  const rows = Object.values(boardHexes).map((hex) => {
    const eff = hex.effectId ? effectsCatalog[hex.effectId] : undefined;
    return [
      hex.key,
      hex.q,
      hex.r,
      hex.kind === 'solvent' ? 'Растворитель' : 'Эффект',
      hex.kind === 'solvent' ? hex.solventName ?? 'Растворитель' : eff?.name ?? hex.effectId ?? '',
      hex.kind === 'solvent' ? hex.toxicityCapacity ?? 3 : '',
      eff ? formatEffectText(eff, 1) : '',
      hex.visibleToPlayers !== false ? 'Да' : 'Нет',
    ];
  });
  return buildCsvString(headers, rows);
}

export function buildCategoriesCsv(categories: CustomCategoryDefinition[]): string {
  const headers = ['ID', 'Название', 'Единственное число', 'Цвет', 'Иконка', 'Базовая'];
  const rows = categories.map((c) => [c.id, c.name, c.singularLabel, c.accent, c.icon ?? '', c.isDefault ? 'Да' : 'Нет']);
  return buildCsvString(headers, rows);
}

export function buildPlayersCsv(players: PlayerSummary[]): string {
  const headers = ['ID', 'Имя', 'Уровень алхимика', 'Модификатор яда', 'Код доступа', 'Рецептов'];
  const rows = players.map((p) => [
    p.id,
    p.name,
    p.alchemistLevel,
    p.toxicityModifier,
    p.accessCode ?? '',
    p.recipeBook?.length ?? 0,
  ]);
  return buildCsvString(headers, rows);
}

export function downloadBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  window.setTimeout(() => URL.revokeObjectURL(url), 1200);
}

export function downloadTextFile(text: string, filename: string, mime = 'text/plain;charset=utf-8'): void {
  downloadBlob(new Blob([text], { type: mime }), filename);
}

export function exportEntityJsonFile(
  kind: ExportEntityKind,
  db: ExportDatabasePayload
): void {
  const stamp = new Date().toISOString().slice(0, 10);
  if (kind === 'effects') {
    const payload = { kind: 'effects', effectsCatalog: db.effectsCatalog };
    downloadTextFile(JSON.stringify(payload, null, 2), `alchemy-effects-${stamp}.json`, 'application/json;charset=utf-8');
  } else if (kind === 'ingredients') {
    const payload = { kind: 'ingredients', categories: db.categories, ingredients: db.ingredients };
    downloadTextFile(JSON.stringify(payload, null, 2), `alchemy-ingredients-${stamp}.json`, 'application/json;charset=utf-8');
  } else if (kind === 'categories') {
    const payload = { kind: 'categories', categories: db.categories };
    downloadTextFile(JSON.stringify(payload, null, 2), `alchemy-categories-${stamp}.json`, 'application/json;charset=utf-8');
  } else if (kind === 'board') {
    const payload = { kind: 'board', boardHexes: db.boardHexes };
    downloadTextFile(JSON.stringify(payload, null, 2), `alchemy-board-${stamp}.json`, 'application/json;charset=utf-8');
  } else if (kind === 'recipes') {
    const payload = {
      kind: 'recipes',
      masterRecipeBook: db.masterRecipeBook,
      masterRecipeFolders: db.masterRecipeFolders ?? [],
    };
    downloadTextFile(JSON.stringify(payload, null, 2), `alchemy-recipes-${stamp}.json`, 'application/json;charset=utf-8');
  } else if (kind === 'players') {
    const payload = { kind: 'players', players: db.players };
    downloadTextFile(JSON.stringify(payload, null, 2), `alchemy-players-${stamp}.json`, 'application/json;charset=utf-8');
  }
}

export async function exportFullDatabaseZip(db: ExportDatabasePayload): Promise<void> {
  const zip = new JSZip();
  const stamp = new Date().toISOString().slice(0, 10);

  zip.file('database.json', JSON.stringify(db, null, 2));
  zip.file('json/effects.json', JSON.stringify({ kind: 'effects', effectsCatalog: db.effectsCatalog }, null, 2));
  zip.file(
    'json/ingredients.json',
    JSON.stringify({ kind: 'ingredients', categories: db.categories, ingredients: db.ingredients }, null, 2)
  );
  zip.file('json/categories.json', JSON.stringify({ kind: 'categories', categories: db.categories }, null, 2));
  zip.file('json/board.json', JSON.stringify({ kind: 'board', boardHexes: db.boardHexes }, null, 2));
  zip.file(
    'json/recipes.json',
    JSON.stringify(
      {
        kind: 'recipes',
        masterRecipeBook: db.masterRecipeBook,
        masterRecipeFolders: db.masterRecipeFolders ?? [],
      },
      null,
      2
    )
  );
  zip.file('json/players.json', JSON.stringify({ kind: 'players', players: db.players }, null, 2));

  zip.file('csv/effects.csv', buildEffectsCsv(db.effectsCatalog));
  zip.file('csv/ingredients.csv', buildIngredientsCsv(db.ingredients));
  zip.file('csv/categories.csv', buildCategoriesCsv(db.categories));
  zip.file('csv/board.csv', buildBoardCsv(db.boardHexes, db.effectsCatalog));
  zip.file('csv/recipes.csv', buildRecipesCsv(db.masterRecipeBook, db.players));
  zip.file('csv/players.csv', buildPlayersCsv(db.players));

  const blob = await zip.generateAsync({ type: 'blob', compression: 'DEFLATE' });
  downloadBlob(blob, `alchemy-database-${stamp}.zip`);
}

export async function parseSmartImportFile(file: File): Promise<unknown> {
  if (file.name.toLowerCase().endsWith('.zip')) {
    const zip = await JSZip.loadAsync(file);
    const dbFile = zip.file('database.json');
    if (dbFile) {
      const text = await dbFile.async('string');
      return JSON.parse(text);
    }
    const merged: Record<string, unknown> = {};
    const names = Object.keys(zip.files).filter((n) => n.toLowerCase().endsWith('.json') && !zip.files[n].dir);
    if (names.length === 0) {
      throw new Error('В ZIP-архиве не найдено JSON-файлов');
    }
    for (const name of names) {
      const text = await zip.files[name].async('string');
      const obj = JSON.parse(text) as Record<string, unknown>;
      if (obj && typeof obj === 'object' && !Array.isArray(obj)) {
        Object.assign(merged, obj);
      }
    }
    return merged;
  }

  const text = await file.text();
  return JSON.parse(text);
}
