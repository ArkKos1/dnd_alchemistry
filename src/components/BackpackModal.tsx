import React, { useMemo, useState } from 'react';
import { X, Backpack, FlaskConical, Search, Skull, Sun, Wind, Package, Trash2, Eye, EyeOff } from 'lucide-react';
import { getCategoryStyle } from '../constants/alchemyDefaults.ts';
import type {
  BagItem,
  CustomCategoryDefinition,
  CustomEffectDefinition,
  IngredientCategory,
  IngredientDefinition,
  PrepState,
  PublicBrewedPotion,
} from '../types/alchemy.ts';
import { resolvePotionEffectDisplay } from '../utils/effectFormat.ts';
import { getDefaultPrepState, getIngredientPattern } from '../utils/hexGrid.ts';
import { FixedPatternMiniSvg } from './IngredientCard';
import { EffectIcon, MortarSvg } from './EffectIcon';

interface BackpackModalProps {
  isOpen: boolean;
  onClose: () => void;
  categories: CustomCategoryDefinition[];
  effectsCatalog?: Record<string, CustomEffectDefinition>;
  ingredients: IngredientDefinition[];
  inventory: Record<string, number>;
  bagItems: BagItem[];
  draftUsedCounts: Record<string, number>;
  prepById: Record<string, PrepState>;
  potions: PublicBrewedPotion[];
  selectedIngredientId: string | null;
  onSelectIngredient: (ingredientId: string) => void;
  onApplyPotion: (potionId: string) => void;
  onDeletePotion?: (potionId: string) => void;
}

export const BackpackModal: React.FC<BackpackModalProps> = ({
  isOpen,
  onClose,
  categories,
  effectsCatalog,
  ingredients,
  inventory,
  bagItems,
  draftUsedCounts,
  prepById,
  potions,
  selectedIngredientId,
  onSelectIngredient,
  onApplyPotion,
  onDeletePotion,
}) => {
  const [tab, setTab] = useState<'ingredients' | 'potions' | 'items'>('ingredients');
  const [search, setSearch] = useState('');
  const [categoryFilter, setCategoryFilter] = useState<'all' | IngredientCategory>('all');
  const [showEffectDetails, setShowEffectDetails] = useState(true);

  const ownedIngredients = useMemo(() => {
    const q = search.trim().toLowerCase();
    return ingredients.filter((ing) => {
      const total = inventory[ing.id] ?? 0;
      if (total <= 0) return false;
      if (categoryFilter !== 'all' && ing.category !== categoryFilter) return false;
      if (!q) return true;
      return (
        ing.name.toLowerCase().includes(q) ||
        ing.categoryLabel.toLowerCase().includes(q) ||
        ing.description.toLowerCase().includes(q)
      );
    });
  }, [ingredients, inventory, search, categoryFilter]);

  const totalItemsCount = useMemo(
    () => Object.values(inventory).reduce((sum, n) => sum + (n > 0 ? n : 0), 0),
    [inventory]
  );

  const totalPotionsCount = useMemo(
    () => potions.reduce((sum, p) => sum + Math.max(1, p.quantity ?? 1), 0),
    [potions]
  );

  const totalBagItemsCount = useMemo(
    () => bagItems.reduce((sum, b) => sum + Math.max(1, b.quantity), 0),
    [bagItems]
  );

  if (!isOpen) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-3 sm:p-6"
      role="dialog"
      aria-modal="true"
      aria-label="Рюкзак алхимика"
      onClick={onClose}
    >
      <div
        className="alchemy-brass-glow relative flex max-h-[88vh] w-full max-w-4xl flex-col overflow-hidden rounded-xl border border-[#473723] bg-[#17130F] shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <span className="pointer-events-none absolute top-2.5 left-2.5 h-2.5 w-2.5 border-t border-l border-[#D9A441]/55" />
        <span className="pointer-events-none absolute top-2.5 right-2.5 h-2.5 w-2.5 border-t border-r border-[#D9A441]/55" />

        {/* Header */}
        <div className="flex items-center justify-between border-b border-[#34281A] px-5 py-4">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-lg border border-[#D9A441]/45 bg-[#231B12] text-[#D9A441]">
              <Backpack className="h-5 w-5" />
            </div>
            <div>
              <h2 className="font-display text-lg font-bold text-[#F7EEDB]">Рюкзак алхимика</h2>
              <p className="text-xs text-[#9E8F79]">
                Реагенты ({totalItemsCount} шт.) · Зелья ({totalPotionsCount} шт.) · Предметы ({totalBagItemsCount} шт.)
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Закрыть рюкзак"
            className="flex h-9 w-9 items-center justify-center rounded-lg border border-[#3E3020] text-[#A69780] transition-colors hover:border-[#D9A441] hover:text-[#F7EEDB]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Tabs */}
        <div className="grid grid-cols-3 gap-1 border-b border-[#34281A] bg-[#120F0B] p-1.5 text-xs">
          <button
            type="button"
            onClick={() => setTab('ingredients')}
            className={`flex items-center justify-center gap-1.5 rounded-md py-2 font-medium transition-colors ${
              tab === 'ingredients'
                ? 'bg-[#2A2116] text-[#F5E6C4]'
                : 'text-[#9E8F79] hover:text-[#F0E6D2]'
            }`}
          >
            <Backpack className="h-3.5 w-3.5" />
            Ингредиенты ({totalItemsCount})
          </button>
          <button
            type="button"
            onClick={() => setTab('potions')}
            className={`flex items-center justify-center gap-1.5 rounded-md py-2 font-medium transition-colors ${
              tab === 'potions'
                ? 'bg-[#2A2116] text-[#F5E6C4]'
                : 'text-[#9E8F79] hover:text-[#F0E6D2]'
            }`}
          >
            <FlaskConical className="h-3.5 w-3.5" />
            Сваренные зелья ({totalPotionsCount})
          </button>
          <button
            type="button"
            onClick={() => setTab('items')}
            className={`flex items-center justify-center gap-1.5 rounded-md py-2 font-medium transition-colors ${
              tab === 'items'
                ? 'bg-[#2A2116] text-[#F5E6C4]'
                : 'text-[#9E8F79] hover:text-[#F0E6D2]'
            }`}
          >
            <Package className="h-3.5 w-3.5" />
            Предметы ({totalBagItemsCount})
          </button>
        </div>

        {/* Body */}
        <div className="alchemy-scroll flex-1 overflow-y-auto p-5">
          {tab === 'ingredients' && (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="relative flex-1 min-w-[200px]">
                  <Search className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-[#9E8F79]" />
                  <input
                    type="text"
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    placeholder="Поиск ингредиента в рюкзаке..."
                    className="w-full rounded-lg border border-[#3B2E1E] bg-[#0F0C09] py-2 pr-3 pl-9 text-xs text-[#F7EEDB] placeholder-[#6B5E4C] focus:border-[#D9A441] focus:outline-none"
                  />
                </div>
                <div className="flex flex-wrap items-center gap-1 rounded-lg border border-[#322719] bg-[#120F0B] p-1 text-xs">
                  <button
                    type="button"
                    onClick={() => setCategoryFilter('all')}
                    className={`whitespace-nowrap rounded px-2.5 py-1 font-medium transition-colors ${
                      categoryFilter === 'all'
                        ? 'bg-[#2D2317] text-[#F5E6C4]'
                        : 'text-[#9E8F79] hover:text-[#F0E6D2]'
                    }`}
                  >
                    Все
                  </button>
                  {categories.map((cat) => (
                    <button
                      key={cat.id}
                      type="button"
                      onClick={() => setCategoryFilter(cat.id)}
                      className={`whitespace-nowrap rounded px-2.5 py-1 font-medium transition-colors ${
                        categoryFilter === cat.id
                          ? 'bg-[#2D2317] text-[#F5E6C4]'
                          : 'text-[#9E8F79] hover:text-[#F0E6D2]'
                      }`}
                    >
                      {cat.name}
                    </button>
                  ))}
                </div>
              </div>

              {ownedIngredients.length === 0 ? (
                <div className="rounded-lg border border-[#34281A] bg-[#120F0B] p-8 text-center text-xs text-[#9E8F79]">
                  {totalItemsCount === 0
                    ? 'В рюкзаке пока нет ингредиентов. Попросите Мастера выдать вам реагенты.'
                    : 'По вашему запросу в рюкзаке ничего не найдено.'}
                </div>
              ) : (
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
                  {ownedIngredients.map((ing) => {
                    const style = getCategoryStyle(ing.category, categories);
                    const totalOwned = inventory[ing.id] ?? 0;
                    const used = draftUsedCounts[ing.id] ?? 0;
                    const remaining = Math.max(0, totalOwned - used);
                    const prep = prepById[ing.id] ?? getDefaultPrepState();
                    const isSelected = selectedIngredientId === ing.id;
                    const pat = getIngredientPattern(ing);
                    const linesCount = pat.segments.length + pat.benzeneRings.length;

                    return (
                      <div
                        key={ing.id}
                        style={{
                          backgroundColor: style.bg,
                          borderColor: isSelected ? style.activeBorder : style.border,
                        }}
                        className="flex flex-col justify-between rounded-lg border p-3.5"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="flex min-w-0 items-center gap-2">
                            {ing.imageUrl && (
                              <img
                                src={ing.imageUrl}
                                alt=""
                                className="h-7 w-7 shrink-0 rounded border border-white/15 object-cover"
                              />
                            )}
                            <div className="min-w-0">
                              <div className="truncate text-sm font-semibold text-[#F7EEDB]">
                                {ing.name}
                              </div>
                              <div className="mt-0.5 text-[11px]" style={{ color: style.accent }}>
                                {ing.categoryLabel} · {linesCount} эл.
                              </div>
                            </div>
                          </div>
                          <div className="text-right">
                            <span className="font-mono-nums text-xs font-bold text-[#F5E6C4]">
                              ×{remaining}
                            </span>
                            {used > 0 && (
                              <div className="font-mono-nums text-[10px] text-[#9E8F79]">
                                на столе: {used}
                              </div>
                            )}
                          </div>
                        </div>

                        <div className="my-2.5 flex items-center gap-3 rounded border border-black/35 bg-[#0D0B09]/75 p-2.5">
                          <FixedPatternMiniSvg
                            ingredient={ing}
                            prep={prep}
                            color={style.accent}
                            size={54}
                          />
                          <div className="min-w-0 flex-1 space-y-1 text-[11px] text-[#C5B59B]">
                            <div className="flex items-center gap-1 text-[#A3E635]">
                              <Skull className="h-3 w-3" />
                              <span>Яд: {ing.toxicity}</span>
                            </div>
                            {ing.description && (
                              <p className="line-clamp-2 text-[#9E8F79]">{ing.description}</p>
                            )}
                            <div className="flex items-center gap-1.5 pt-0.5 text-[#A69780]">
                              {ing.supportedPreps.includes('mortar') && (
                                <span
                                  title="Ступка"
                                  className={
                                    ing.mandatoryPrep === 'mortar'
                                      ? 'rounded-full border border-[#D9A441] p-0.5 text-[#EBB956]'
                                      : ''
                                  }
                                >
                                  <MortarSvg className="h-3 w-3" />
                                </span>
                              )}
                              {ing.supportedPreps.includes('dry') && (
                                <span
                                  title="Сушка"
                                  className={
                                    ing.mandatoryPrep === 'dry'
                                      ? 'rounded-full border border-[#D9A441] p-0.5 text-[#EBB956]'
                                      : ''
                                  }
                                >
                                  <Sun className="h-3 w-3" />
                                </span>
                              )}
                              {ing.supportedPreps.includes('ether') && (
                                <span
                                  title="Эфир"
                                  className={
                                    ing.mandatoryPrep === 'ether'
                                      ? 'rounded-full border border-[#D9A441] p-0.5 text-[#EBB956]'
                                      : ''
                                  }
                                >
                                  <Wind className="h-3 w-3" />
                                </span>
                              )}
                            </div>
                          </div>
                        </div>

                        <button
                          type="button"
                          disabled={remaining <= 0}
                          onClick={() => {
                            onSelectIngredient(ing.id);
                            onClose();
                          }}
                          className={`w-full rounded-md py-1.5 text-xs font-semibold transition-colors ${
                            remaining <= 0
                              ? 'cursor-not-allowed bg-black/25 text-[#6B5E4C]'
                              : 'border border-[#D9A441]/55 bg-[#221A10] text-[#F5E6C4] hover:bg-[#D9A441] hover:text-[#14100B]'
                          }`}
                        >
                          {remaining <= 0
                            ? 'Все на столе'
                            : isSelected
                            ? 'Выбран (к карте)'
                            : 'Выбрать для варки'}
                        </button>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {tab === 'potions' && (
            <div className="space-y-3">
              {potions.length === 0 ? (
                <div className="rounded-lg border border-[#34281A] bg-[#120F0B] p-8 text-center text-xs text-[#9E8F79]">
                  Вы ещё не сварили ни одного зелья. Выложите цепочку ингредиентов на поле и нажмите «Приготовить».
                </div>
              ) : (
                <>
                  <div className="flex justify-end">
                    <button
                      type="button"
                      onClick={() => setShowEffectDetails((v) => !v)}
                      className="flex items-center gap-1.5 rounded-lg border border-[#3E3020] bg-[#120E0B] px-2.5 py-1.5 text-xs font-medium text-[#D8CBB4] hover:border-[#D9A441] hover:text-[#F5E6C4]"
                    >
                      {showEffectDetails ? (
                        <EyeOff className="h-3.5 w-3.5 text-[#D9A441]" />
                      ) : (
                        <Eye className="h-3.5 w-3.5 text-[#D9A441]" />
                      )}
                      <span>
                        {showEffectDetails ? 'Скрыть описания и эффекты' : 'Показать описания и эффекты'}
                      </span>
                    </button>
                  </div>
                  <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                  {potions.map((pot) => {
                    const qty = Math.max(1, pot.quantity ?? 1);
                    const isRevealed = Boolean(pot.applied || pot.revealedAt);
                    return (
                      <div
                        key={pot.id}
                        className="flex flex-col justify-between rounded-lg border border-[#3A2D1F] bg-[#1D1712] p-4"
                      >
                        <div>
                          <div className="flex items-start justify-between gap-2">
                            <div className="min-w-0">
                              <div className="text-[11px] font-medium text-[#4DA6C9]">
                                {pot.startSolventName}
                              </div>
                              <div className="mt-0.5 flex items-center gap-2 text-sm font-semibold text-[#F7EEDB]">
                                <span className="truncate">{pot.title}</span>
                                {qty > 1 && (
                                  <span className="font-mono-nums shrink-0 rounded border border-[#D9A441]/45 bg-[#251D12] px-1.5 py-0.5 text-xs font-bold text-[#F5E6C4]">
                                    ×{qty}
                                  </span>
                                )}
                              </div>
                            </div>
                            <div className="flex shrink-0 items-center gap-2">
                              <span
                                className={`text-[11px] font-semibold ${
                                  isRevealed ? 'text-[#4ADE80]' : 'text-[#EBB956]'
                                }`}
                              >
                                {pot.applied ? 'Раскрыто' : isRevealed ? 'Известно' : 'Неопознано'}
                              </span>
                              {onDeletePotion && (
                                <button
                                  type="button"
                                  onClick={() => onDeletePotion(pot.id)}
                                  title="Удалить зелье из инвентаря"
                                  aria-label="Удалить зелье из инвентаря"
                                  className="flex h-7 w-7 items-center justify-center rounded border border-[#3E3020] text-[#A69780] transition-colors hover:border-[#C94A5A] hover:text-[#FBB6BE]"
                                >
                                  <Trash2 className="h-3.5 w-3.5" />
                                </button>
                              )}
                            </div>
                          </div>

                          <div className="mt-2 text-xs text-[#B7AA94]">
                            Состав: {pot.ingredientNames.join(' → ')}
                          </div>

                          {isRevealed ? (
                            <div className="mt-3 space-y-1.5 border-t border-[#34281A] pt-2.5">
                              {pot.isPurePoison ? (
                                <div className="flex items-center gap-2 text-xs text-[#A3E635]">
                                  <Skull className="h-4 w-4 shrink-0" />
                                  <span>
                                    Перегрузка токсичности ({pot.totalToxicity}/{pot.maxCapacity}) — чистый яд!
                                  </span>
                                </div>
                              ) : (
                                <>
                                  {pot.transmutedSolvent && (
                                    <div className="text-xs font-medium text-[#4DA6C9]">
                                      Трансмутация: {pot.transmutedSolvent.name} (Ур. {pot.transmutedSolvent.level})
                                    </div>
                                  )}
                                  {pot.effects && pot.effects.length > 0 ? (
                                    pot.effects.map((eff) => {
                                      const { shortDesc, effectText } = resolvePotionEffectDisplay(
                                        eff,
                                        effectsCatalog
                                      );
                                      return (
                                        <div key={eff.hexKey} className="space-y-0.5 text-xs">
                                          <div className="flex items-center gap-2">
                                            <EffectIcon
                                              symbol={eff.symbol}
                                              color={eff.color}
                                              imageUrl={eff.imageUrl}
                                              size={18}
                                            />
                                            <span className="font-semibold" style={{ color: eff.color }}>
                                              {eff.name} Ур. {eff.level}
                                            </span>
                                          </div>
                                          {showEffectDetails && (
                                            <div className="space-y-0.5 pl-6 text-[11px] leading-snug">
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
                                    })
                                  ) : (
                                    !pot.transmutedSolvent && (
                                      <div className="text-xs text-[#9E8F79]">
                                        Эффекты не задеты — получился пустой отвар.
                                      </div>
                                    )
                                  )}
                                </>
                              )}
                            </div>
                          ) : (
                            <div className="mt-3 space-y-1.5 border-t border-[#34281A] pt-2.5">
                              {showEffectDetails &&
                                pot.previewDescriptions &&
                                pot.previewDescriptions.length > 0 && (
                                  <div className="space-y-0.5 text-[11px] leading-snug">
                                    {pot.previewDescriptions.map((desc, idx) => (
                                      <div key={idx} className="text-[#9E8F79]">
                                        <span className="text-[#7E705D]">Описание:</span> {desc}
                                      </div>
                                    ))}
                                  </div>
                                )}
                              <div className="flex items-center gap-1.5 text-[11px] text-[#9E8F79]">
                                <EyeOff className="h-3.5 w-3.5 shrink-0 text-[#D9A441]" />
                                <span>Эффекты скрыты до раскрытия</span>
                              </div>
                            </div>
                          )}
                        </div>

                        {!pot.applied && (
                          <button
                            type="button"
                            onClick={() => onApplyPotion(pot.id)}
                            className="mt-3.5 w-full rounded-md border border-[#D9A441]/60 bg-[#251D12] py-2 text-xs font-semibold text-[#F5E6C4] transition-colors hover:bg-[#D9A441] hover:text-[#14100B]"
                          >
                            {isRevealed
                              ? qty > 1
                                ? 'Применить 1 шт.'
                                : 'Применить в игре'
                              : qty > 1
                              ? 'Применить 1 шт. (раскрыть свойства)'
                              : 'Применить в игре (раскрыть свойства)'}
                          </button>
                        )}
                      </div>
                    );
                  })}
                  </div>
                </>
              )}
            </div>
          )}

          {tab === 'items' && (
            <div className="space-y-3">
              {bagItems.length === 0 ? (
                <div className="rounded-lg border border-[#34281A] bg-[#120F0B] p-8 text-center text-xs text-[#9E8F79]">
                  Дополнительных предметов пока нет. Мастер может положить в ваш рюкзак склянки, рецептурные свитки или особое снаряжение.
                </div>
              ) : (
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  {bagItems.map((item) => (
                    <div
                      key={item.id}
                      className="flex items-start justify-between gap-3 rounded-lg border border-[#3B2E1E] bg-[#1B1611] p-3.5"
                    >
                      <div className="min-w-0">
                        <div className="text-sm font-semibold text-[#F7EEDB]">{item.name}</div>
                        {item.notes && (
                          <p className="mt-1 text-xs text-[#A69780]">{item.notes}</p>
                        )}
                      </div>
                      <span className="font-mono-nums shrink-0 rounded border border-[#D9A441]/40 bg-[#231B12] px-2 py-0.5 text-xs font-bold text-[#F5E6C4]">
                        ×{item.quantity}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
