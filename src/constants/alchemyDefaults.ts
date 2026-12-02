import type {
  BoardHexEntry,
  CustomCategoryDefinition,
  EffectSymbolId,
} from '../types/alchemy.ts';

export const DEFAULT_CATEGORIES: CustomCategoryDefinition[] = [
  {
    id: 'herb',
    name: 'Травы',
    singularLabel: 'Трава',
    accent: '#3A9B78',
    icon: 'leaf',
    isDefault: true,
  },
  {
    id: 'mineral',
    name: 'Минералы',
    singularLabel: 'Минерал',
    accent: '#4DA6C9',
    icon: 'gem',
    isDefault: true,
  },
  {
    id: 'extract',
    name: 'Экстракты',
    singularLabel: 'Экстракт',
    accent: '#A855F7',
    icon: 'flask',
    isDefault: true,
  },
];

export const EFFECT_COLORS: string[] = [
  '#D9A441',
  '#3A9B78',
  '#4DA6C9',
  '#C94A5A',
  '#A855F7',
  '#EA580C',
  '#EAB308',
  '#EC4899',
  '#14B8A6',
  '#6366F1',
];

export const COMMON_EFFECT_SYMBOLS_COUNT = 20;

export const EFFECT_SYMBOLS: Array<{ id: EffectSymbolId; label: string }> = [
  // Top 20 most common symbols
  { id: 'drop', label: 'Капля' },
  { id: 'flame', label: 'Пламя' },
  { id: 'snowflake', label: 'Лёд' },
  { id: 'skull', label: 'Череп' },
  { id: 'shield', label: 'Щит' },
  { id: 'eye', label: 'Око' },
  { id: 'bolt', label: 'Молния' },
  { id: 'star', label: 'Звезда' },
  { id: 'moon', label: 'Луна' },
  { id: 'sun', label: 'Солнце' },
  { id: 'heart', label: 'Сердце' },
  { id: 'dagger', label: 'Клинок' },
  { id: 'leaf', label: 'Лист' },
  { id: 'spiral', label: 'Спираль' },
  { id: 'crown', label: 'Корона' },
  { id: 'hourglass', label: 'Песочные часы' },
  { id: 'mushroom', label: 'Гриб' },
  { id: 'gem', label: 'Кристалл' },
  { id: 'flask', label: 'Колба' },
  { id: 'feather', label: 'Перо' },
  // Extended alchemical & fantasy symbols
  { id: 'flower', label: 'Цветок' },
  { id: 'root', label: 'Корень' },
  { id: 'berry', label: 'Ягода' },
  { id: 'seed', label: 'Семя' },
  { id: 'wing', label: 'Крыло' },
  { id: 'claw', label: 'Коготь' },
  { id: 'bone', label: 'Кость' },
  { id: 'spider', label: 'Паук' },
  { id: 'serpent', label: 'Змей' },
  { id: 'paw', label: 'След' },
  { id: 'cloud', label: 'Туман' },
  { id: 'wave', label: 'Волна' },
  { id: 'mountain', label: 'Скала' },
  { id: 'eclipse', label: 'Затмение' },
  { id: 'orb', label: 'Сфера' },
  { id: 'rune', label: 'Руна' },
  { id: 'key', label: 'Ключ' },
  { id: 'lock', label: 'Замок' },
  { id: 'chain', label: 'Цепи' },
  { id: 'bell', label: 'Колокол' },
  { id: 'book', label: 'Гримуар' },
  { id: 'scroll', label: 'Свиток' },
  { id: 'cauldron', label: 'Котёл' },
  { id: 'scales', label: 'Весы' },
  { id: 'compass', label: 'Компас' },
  { id: 'anchor', label: 'Якорь' },
];

export const INITIAL_BOARD_HEXES: Record<string, BoardHexEntry> = {};

function hexToRgba(hex: string, alpha: number): string {
  const cleaned = hex.replace('#', '').trim();
  const full =
    cleaned.length === 3
      ? cleaned
          .split('')
          .map((ch) => ch + ch)
          .join('')
      : cleaned;
  if (!/^[0-9A-Fa-f]{6}$/.test(full)) {
    return `rgba(217, 164, 65, ${alpha})`;
  }
  const r = parseInt(full.slice(0, 2), 16);
  const g = parseInt(full.slice(2, 4), 16);
  const b = parseInt(full.slice(4, 6), 16);
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

export function getCategoryStyle(
  categoryId: string,
  categories: CustomCategoryDefinition[] = DEFAULT_CATEGORIES
): {
  label: string;
  accent: string;
  icon: EffectSymbolId;
  bg: string;
  border: string;
  activeBorder: string;
} {
  const found =
    categories.find((c) => c.id === categoryId) ??
    DEFAULT_CATEGORIES.find((c) => c.id === categoryId);
  const fallbackDefault = DEFAULT_CATEGORIES.find((c) => c.id === categoryId);
  const accent = found?.accent ?? '#D9A441';
  const label = found?.singularLabel ?? (categoryId || 'Реагент');
  const icon: EffectSymbolId = found?.icon ?? fallbackDefault?.icon ?? 'leaf';
  return {
    label,
    accent,
    icon,
    bg: hexToRgba(accent, 0.08),
    border: hexToRgba(accent, 0.3),
    activeBorder: accent,
  };
}
