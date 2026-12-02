import React, { useMemo, useState } from 'react';
import {
  X,
  Undo2,
  RotateCcw,
  Upload,
  Trash2,
  Plus,
  Hexagon,
  Spline,
  Waves,
  Scissors,
  Play,
  Flag,
  Eraser,
  Minus,
} from 'lucide-react';
import {
  COMMON_EFFECT_SYMBOLS_COUNT,
  EFFECT_COLORS,
  EFFECT_SYMBOLS,
  getCategoryStyle,
} from '../constants/alchemyDefaults.ts';
import { gameTransport } from '../services/gameTransport.ts';
import type {
  CustomCategoryDefinition,
  EffectSymbolId,
  GridVertex,
  HexCell,
  IngredientCategory,
  IngredientDefinition,
  IngredientPattern,
  PatternBenzeneRing,
  PatternSegment,
  PrepType,
} from '../types/alchemy.ts';
import {
  buildHexCell,
  chevronPathD,
  computeAnchorDirection,
  directionBetweenVertices,
  edgeKey,
  getDefaultPrepState,
  getIngredientPattern,
  vertexToPixel,
  wavyEdgePathD,
} from '../utils/hexGrid.ts';
import { compressImageToDataUrl } from '../utils/imageUpload.ts';
import { EffectIcon } from './EffectIcon';
import { FixedPatternMiniSvg } from './IngredientCard';

interface IngredientBuilderModalProps {
  isOpen: boolean;
  onClose: () => void;
  token: string;
  categories: CustomCategoryDefinition[];
  editingIngredient: IngredientDefinition | null;
  onToast: (msg: string) => void;
}

type BuilderTool = 'line' | 'gap' | 'wavy' | 'benzene' | 'start' | 'finish' | 'erase';

const BUILDER_HEX_RADIUS = 32;

export const IngredientBuilderModal: React.FC<IngredientBuilderModalProps> = ({
  isOpen,
  onClose,
  token,
  categories,
  editingIngredient,
  onToast,
}) => {
  const [name, setName] = useState('');
  const [category, setCategory] = useState<IngredientCategory>(categories[0]?.id ?? 'plant');
  const [description, setDescription] = useState('');
  const [toxicity, setToxicity] = useState(0);
  const [imageUrl, setImageUrl] = useState<string | undefined>(undefined);
  const [supportedPreps, setSupportedPreps] = useState<PrepType[]>(['mortar', 'dry', 'ether']);
  const [mandatoryPrep, setMandatoryPrep] = useState<PrepType | ''>('');

  const [tool, setTool] = useState<BuilderTool>('line');
  const [dashedMode, setDashedMode] = useState(false);
  const [pendingVertex, setPendingVertex] = useState<GridVertex | null>(null);
  const [pattern, setPattern] = useState<IngredientPattern>({
    segments: [],
    benzeneRings: [],
    starts: [],
    finishes: [],
  });
  const [history, setHistory] = useState<IngredientPattern[]>([]);
  const [saving, setSaving] = useState(false);

  // Quick category creator
  const [showNewCat, setShowNewCat] = useState(false);
  const [newCatName, setNewCatName] = useState('');
  const [newCatSingular, setNewCatSingular] = useState('');
  const [newCatColor, setNewCatColor] = useState<string>(EFFECT_COLORS[4]);
  const [newCatIcon, setNewCatIcon] = useState<EffectSymbolId>('leaf');
  const [showAllNewCatIcons, setShowAllNewCatIcons] = useState(false);

  React.useEffect(() => {
    if (!isOpen) return;
    if (editingIngredient) {
      setName(editingIngredient.name);
      setCategory(editingIngredient.category);
      setDescription(editingIngredient.description);
      setToxicity(editingIngredient.toxicity);
      setImageUrl(editingIngredient.imageUrl);
      setSupportedPreps([...editingIngredient.supportedPreps]);
      setMandatoryPrep(editingIngredient.mandatoryPrep ?? '');
      setPattern(structuredClone(getIngredientPattern(editingIngredient)));
    } else {
      setName('');
      setCategory(categories[0]?.id ?? 'plant');
      setDescription('');
      setToxicity(0);
      setImageUrl(undefined);
      setSupportedPreps(['mortar', 'dry', 'ether']);
      setMandatoryPrep('');
      setPattern({ segments: [], benzeneRings: [], starts: [], finishes: [] });
    }
    setHistory([]);
    setPendingVertex(null);
    setTool('line');
    setDashedMode(false);
  }, [isOpen, editingIngredient]);

  // 37-hex honeycomb (radius 3)
  const lattice = useMemo(() => {
    const cells: HexCell[] = [];
    for (let q = -3; q <= 3; q++) {
      for (let r = -3; r <= 3; r++) {
        if (Math.abs(q + r) <= 3) {
          cells.push(buildHexCell(q, r));
        }
      }
    }
    const vertMap = new Map<string, GridVertex>();
    const edgeMap = new Map<string, { a: GridVertex; b: GridVertex }>();
    for (const c of cells) {
      for (let i = 0; i < 6; i++) {
        const a = c.vertices[i];
        const b = c.vertices[(i + 1) % 6];
        vertMap.set(a.key, a);
        const ek = edgeKey(a, b);
        if (!edgeMap.has(ek)) edgeMap.set(ek, { a, b });
      }
    }
    const vertices = Array.from(vertMap.values());
    const edges = Array.from(edgeMap.entries());

    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;
    for (const v of vertices) {
      const p = vertexToPixel(v, BUILDER_HEX_RADIUS);
      if (p.x < minX) minX = p.x;
      if (p.x > maxX) maxX = p.x;
      if (p.y < minY) minY = p.y;
      if (p.y > maxY) maxY = p.y;
    }
    const pad = 22;
    return {
      cells,
      vertices,
      edges,
      vb: `${minX - pad} ${minY - pad} ${maxX - minX + pad * 2} ${maxY - minY + pad * 2}`,
    };
  }, []);

  if (!isOpen) return null;

  const style = getCategoryStyle(category, categories);

  const commitPattern = (next: IngredientPattern) => {
    setHistory((h) => [...h.slice(-24), pattern]);
    setPattern(next);
  };

  const handleUndo = () => {
    setPendingVertex(null);
    setHistory((h) => {
      if (h.length === 0) return h;
      setPattern(h[h.length - 1]);
      return h.slice(0, -1);
    });
  };

  const handleReset = () => {
    setPendingVertex(null);
    commitPattern({ segments: [], benzeneRings: [], starts: [], finishes: [] });
  };

  const addOrToggleSegment = (a: GridVertex, b: GridVertex, kind: 'normal' | 'gap' | 'wavy') => {
    if (a.key === b.key) return;
    const ek = edgeKey(a, b);
    const isHexEdge = directionBetweenVertices(a, b) !== null;
    if (kind === 'wavy' && !isHexEdge) {
      onToast('Волнистая линия должна быть длиной ровно в 1 грань гексагона');
      return;
    }

    const existingIdx = pattern.segments.findIndex(
      (s) => edgeKey(s.a, s.b) === ek && s.kind === kind && Boolean(s.dashed) === dashedMode
    );
    if (existingIdx !== -1) {
      commitPattern({
        ...pattern,
        segments: pattern.segments.filter((_, idx) => idx !== existingIdx),
      });
      return;
    }

    const seg: PatternSegment = {
      id: `seg_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
      a,
      b,
      kind,
      dashed: dashedMode,
      isHexEdge,
    };
    // Replace any segment on same exact vertex pair
    const filtered = pattern.segments.filter((s) => edgeKey(s.a, s.b) !== ek);
    commitPattern({
      ...pattern,
      segments: [...filtered, seg],
    });
  };

  const handleVertexClick = (v: GridVertex) => {
    if (tool === 'start') {
      const exists = pattern.starts.some((s) => s.key === v.key);
      if (exists) {
        commitPattern({
          ...pattern,
          starts: pattern.starts.filter((s) => s.key !== v.key),
        });
      } else {
        if (pattern.starts.length >= 16) {
          onToast('Максимум 16 точек старта');
          return;
        }
        commitPattern({ ...pattern, starts: [...pattern.starts, v] });
      }
      return;
    }

    if (tool === 'finish') {
      const exists = pattern.finishes.some((f) => f.key === v.key);
      if (exists) {
        commitPattern({
          ...pattern,
          finishes: pattern.finishes.filter((f) => f.key !== v.key),
        });
      } else {
        if (pattern.finishes.length >= 16) {
          onToast('Максимум 16 точек финиша');
          return;
        }
        commitPattern({ ...pattern, finishes: [...pattern.finishes, v] });
      }
      return;
    }

    if (tool === 'erase') {
      commitPattern({
        ...pattern,
        starts: pattern.starts.filter((s) => s.key !== v.key),
        finishes: pattern.finishes.filter((f) => f.key !== v.key),
        segments: pattern.segments.filter((s) => s.a.key !== v.key && s.b.key !== v.key),
      });
      setPendingVertex(null);
      return;
    }

    if (tool === 'line' || tool === 'gap' || tool === 'wavy') {
      if (!pendingVertex) {
        setPendingVertex(v);
        return;
      }
      if (pendingVertex.key === v.key) {
        setPendingVertex(null);
        return;
      }
      const segKind = tool === 'line' ? 'normal' : tool;
      addOrToggleSegment(pendingVertex, v, segKind);
      // Keep chaining for normal/gap lines, reset for wavy 1-edge attachment
      setPendingVertex(tool === 'wavy' ? null : v);
    }
  };

  const handleEdgeClick = (a: GridVertex, b: GridVertex) => {
    if (tool === 'erase') {
      const ek = edgeKey(a, b);
      commitPattern({
        ...pattern,
        segments: pattern.segments.filter((s) => edgeKey(s.a, s.b) !== ek),
      });
      return;
    }
    if (tool === 'wavy' || tool === 'line' || tool === 'gap') {
      const segKind = tool === 'line' ? 'normal' : tool;
      addOrToggleSegment(a, b, segKind);
      setPendingVertex(null);
    }
  };

  const handleHexClick = (cell: HexCell) => {
    if (tool === 'benzene') {
      const existing = pattern.benzeneRings.find((r) => r.q === cell.q && r.r === cell.r);
      if (existing) {
        if (Boolean(existing.dashed) !== dashedMode) {
          commitPattern({
            ...pattern,
            benzeneRings: pattern.benzeneRings.map((r) =>
              r.id === existing.id ? { ...r, dashed: dashedMode } : r
            ),
          });
        } else {
          commitPattern({
            ...pattern,
            benzeneRings: pattern.benzeneRings.filter((r) => r.id !== existing.id),
          });
        }
      } else {
        const ring: PatternBenzeneRing = {
          id: `benz_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 5)}`,
          q: cell.q,
          r: cell.r,
          dashed: dashedMode,
        };
        commitPattern({
          ...pattern,
          benzeneRings: [...pattern.benzeneRings, ring],
        });
      }
      return;
    }
    if (tool === 'erase') {
      commitPattern({
        ...pattern,
        benzeneRings: pattern.benzeneRings.filter((r) => !(r.q === cell.q && r.r === cell.r)),
      });
    }
  };

  const handleImageFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const url = await compressImageToDataUrl(file, 160);
      setImageUrl(url);
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Ошибка загрузки изображения');
    } finally {
      e.target.value = '';
    }
  };

  const handleCreateCategory = async () => {
    if (newCatName.trim().length < 2) {
      onToast('Введите название типа (от 2 символов)');
      return;
    }
    const res = await gameTransport.apiFetch('/api/master/categories', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        name: newCatName.trim(),
        singularLabel: newCatSingular.trim() || newCatName.trim(),
        accent: newCatColor,
        icon: newCatIcon,
      }),
    });
    const data = await res.json();
    if (!res.ok) {
      onToast(data?.error || 'Не удалось создать тип');
      return;
    }
    setCategory(data.category.id);
    setNewCatName('');
    setNewCatSingular('');
    setNewCatIcon('leaf');
    setShowAllNewCatIcons(false);
    setShowNewCat(false);
    onToast(`Тип «${data.category.name}» создан`);
  };

  const handleSaveIngredient = async (e: React.FormEvent) => {
    e.preventDefault();
    if (saving) return;
    if (pattern.segments.length === 0 && pattern.benzeneRings.length === 0) {
      onToast('Нарисуйте хотя бы одну линию или бензольное кольцо');
      return;
    }
    if (pattern.starts.length === 0 || pattern.finishes.length === 0) {
      onToast('Отметьте на схеме хотя бы 1 Старт и 1 Финиш');
      return;
    }

    setSaving(true);
    try {
      const url = editingIngredient
        ? `/api/master/ingredients/${editingIngredient.id}`
        : '/api/master/ingredients';
      const method = editingIngredient ? 'PATCH' : 'POST';
      const res = await gameTransport.apiFetch(url, {
        method,
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          name: name.trim(),
          category,
          description: description.trim(),
          toxicity,
          imageUrl: imageUrl === undefined ? null : imageUrl,
          pattern,
          supportedPreps,
          mandatoryPrep: mandatoryPrep || '',
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        onToast(data?.error || 'Не удалось сохранить ингредиент');
        return;
      }
      onToast(
        editingIngredient
          ? `Ингредиент «${data.ingredient.name}» обновлён`
          : `Ингредиент «${data.ingredient.name}» создан`
      );
      onClose();
    } finally {
      setSaving(false);
    }
  };

  const previewIng: IngredientDefinition = {
    id: editingIngredient?.id ?? 'preview',
    name: name || 'Новый реагент',
    category,
    categoryLabel: style.label,
    description,
    imageUrl,
    pattern,
    toxicity,
    supportedPreps,
    mandatoryPrep: mandatoryPrep || undefined,
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/82 p-3 sm:p-5"
      role="dialog"
      aria-modal="true"
      aria-label="Расширенный редактор ингредиента"
    >
      <div className="alchemy-brass-glow relative flex max-h-[95vh] w-full max-w-6xl flex-col overflow-hidden rounded-xl border border-[#473723] bg-[#15110D] shadow-2xl">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-[#34281A] bg-[#18130E] px-5 py-3.5">
          <div>
            <h2 className="font-display text-lg font-bold text-[#F7EEDB]">
              {editingIngredient ? 'Редактирование ингредиента' : 'Конструктор схемы ингредиента'}
            </h2>
            <p className="text-xs text-[#9E8F79]">
              Рисуйте грани, хорды, пунктиры, бензольные кольца, промежутки, волнистые линии, старты и финиши
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Закрыть редактор"
            className="flex h-9 w-9 items-center justify-center rounded-lg border border-[#3E3020] text-[#A69780] hover:border-[#D9A441] hover:text-[#F7EEDB]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <form
          onSubmit={handleSaveIngredient}
          className="alchemy-scroll grid flex-1 grid-cols-1 gap-5 overflow-y-auto p-5 lg:grid-cols-12"
        >
          {/* Left: Spacious Honeycomb Painter */}
          <div className="flex flex-col gap-3 lg:col-span-8">
            {/* Drawing Toolbar */}
            <div className="flex flex-wrap items-center gap-1.5 rounded-lg border border-[#34281A] bg-[#110D0A] p-2 text-xs">
              {(
                [
                  { id: 'line', label: 'Линия', icon: Spline },
                  { id: 'benzene', label: 'Бензол', icon: Hexagon },
                  { id: 'gap', label: 'Промежуток', icon: Scissors },
                  { id: 'wavy', label: 'Волнистая', icon: Waves },
                  { id: 'start', label: `Старт (${pattern.starts.length})`, icon: Play },
                  { id: 'finish', label: `Финиш (${pattern.finishes.length})`, icon: Flag },
                  { id: 'erase', label: 'Ластик', icon: Eraser },
                ] as const
              ).map((item) => {
                const Icon = item.icon;
                const active = tool === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      setTool(item.id);
                      setPendingVertex(null);
                    }}
                    className={`flex items-center gap-1.5 rounded-md border px-2.5 py-1.5 font-medium transition-colors ${
                      active
                        ? 'border-[#D9A441] bg-[#D9A441] text-[#14100B]'
                        : 'border-[#322719] bg-[#1A1510] text-[#D8CBB4] hover:border-[#6E5536]'
                    }`}
                  >
                    <Icon className="h-3.5 w-3.5" />
                    {item.label}
                  </button>
                );
              })}

              <div className="ml-auto flex items-center rounded-md border border-[#322719] bg-[#16120D] p-0.5">
                <button
                  type="button"
                  onClick={() => setDashedMode(false)}
                  className={`rounded px-2 py-1 text-[11px] font-medium transition-colors ${
                    !dashedMode
                      ? 'bg-[#2D2317] text-[#F5E6C4]'
                      : 'text-[#8C7E6A] hover:text-[#D8CBB4]'
                  }`}
                >
                  Сплошная
                </button>
                <button
                  type="button"
                  onClick={() => setDashedMode(true)}
                  className={`flex items-center gap-1 rounded px-2 py-1 text-[11px] font-medium transition-colors ${
                    dashedMode
                      ? 'bg-[#4DA6C9]/25 text-[#BAE6FD]'
                      : 'text-[#8C7E6A] hover:text-[#D8CBB4]'
                  }`}
                >
                  <Minus className="h-3 w-3" />
                  Пунктир
                </button>
              </div>
            </div>

            {/* Canvas */}
            <div className="relative flex flex-1 flex-col items-center justify-center rounded-xl border border-[#382B1D] bg-[#0D0B08] p-3">
              <div className="mb-2 flex w-full items-center justify-between text-[11px] text-[#9E8F79]">
                <span>
                  {tool === 'line' &&
                    (pendingVertex
                      ? `Выберите вторую точку (${dashedMode ? 'пунктир' : 'сплошная'}) или грань`
                      : `Кликните на точку старта (${dashedMode ? 'пунктир' : 'сплошная'}) или прямо на грань`)}
                  {tool === 'gap' &&
                    (pendingVertex
                      ? 'Выберите вторую точку для разрыва/промежутка'
                      : 'Кликните на две точки или на грань, чтобы сделать промежуток')}
                  {tool === 'wavy' &&
                    `Кликните на грань (1 ребро) для боковой волнистой линии (${dashedMode ? 'пунктиром' : 'сплошной'})`}
                  {tool === 'benzene' &&
                    `Кликните в центр гексагона для бензольного кольца (${dashedMode ? 'пунктиром' : 'сплошным'})`}
                  {tool === 'start' && 'Нажмите на любые вершины для назначения Стартов'}
                  {tool === 'finish' && 'Нажмите на любые вершины для назначения Финишей'}
                  {tool === 'erase' && 'Кликните по линии, кольцу, старту или финишу для удаления'}
                </span>

                <div className="flex shrink-0 items-center gap-1.5">
                  <button
                    type="button"
                    disabled={history.length === 0}
                    onClick={handleUndo}
                    className="flex items-center gap-1 rounded border border-[#3B2E1E] px-2 py-1 text-[11px] text-[#C5B59B] hover:border-[#D9A441] disabled:opacity-40"
                  >
                    <Undo2 className="h-3 w-3" />
                    Отменить
                  </button>
                  <button
                    type="button"
                    onClick={handleReset}
                    className="flex items-center gap-1 rounded border border-[#3B2E1E] px-2 py-1 text-[11px] text-[#C5B59B] hover:border-[#C94A5A] hover:text-[#FBB6BE]"
                  >
                    <RotateCcw className="h-3 w-3" />
                    Очистить
                  </button>
                </div>
              </div>

              <svg
                viewBox={lattice.vb}
                className="h-[460px] w-full select-none sm:h-[530px]"
                role="img"
                aria-label="Большой гексагональный холст для рисования ингредиента"
              >
                {/* Hex cells (clickable for benzene / erase) */}
                {lattice.cells.map((c) => {
                  const pts = c.vertices
                    .map((v) => {
                      const p = vertexToPixel(v, BUILDER_HEX_RADIUS);
                      return `${p.x.toFixed(1)},${p.y.toFixed(1)}`;
                    })
                    .join(' ');
                  const hasRing = pattern.benzeneRings.some((r) => r.q === c.q && r.r === c.r);
                  const center = vertexToPixel(
                    { vx: 3 * c.q, vy: c.q + 2 * c.r },
                    BUILDER_HEX_RADIUS
                  );
                  return (
                    <g
                      key={c.key}
                      onClick={() => handleHexClick(c)}
                      className={tool === 'benzene' || tool === 'erase' ? 'cursor-pointer' : ''}
                    >
                      <polygon
                        points={pts}
                        fill={hasRing ? style.accent : '#16120E'}
                        fillOpacity={hasRing ? 0.14 : 0.95}
                        stroke="#2D2318"
                        strokeWidth="1"
                      />
                      {tool === 'benzene' && (
                        <circle
                          cx={center.x}
                          cy={center.y}
                          r="7"
                          fill="#120E0B"
                          stroke="#D9A441"
                          strokeOpacity="0.45"
                          strokeWidth="1.2"
                        />
                      )}
                    </g>
                  );
                })}

                {/* Grid Edges */}
                {lattice.edges.map(([ek, { a, b }]) => {
                  const p1 = vertexToPixel(a, BUILDER_HEX_RADIUS);
                  const p2 = vertexToPixel(b, BUILDER_HEX_RADIUS);
                  return (
                    <g
                      key={ek}
                      onClick={() => handleEdgeClick(a, b)}
                      className={
                        tool === 'line' || tool === 'gap' || tool === 'wavy' || tool === 'erase'
                          ? 'cursor-pointer'
                          : 'pointer-events-none'
                      }
                    >
                      <line
                        x1={p1.x}
                        y1={p1.y}
                        x2={p2.x}
                        y2={p2.y}
                        stroke="#3B2E20"
                        strokeWidth="1.4"
                      />
                      <line
                        x1={p1.x}
                        y1={p1.y}
                        x2={p2.x}
                        y2={p2.y}
                        stroke="transparent"
                        strokeWidth="11"
                      />
                    </g>
                  );
                })}

                {/* Drawn Benzene Rings */}
                {pattern.benzeneRings.map((ring) => {
                  const c = buildHexCell(ring.q, ring.r);
                  const pts = c.vertices
                    .map((v) => {
                      const p = vertexToPixel(v, BUILDER_HEX_RADIUS);
                      return `${p.x.toFixed(1)},${p.y.toFixed(1)}`;
                    })
                    .join(' ');
                  const center = vertexToPixel(
                    { vx: 3 * ring.q, vy: ring.q + 2 * ring.r },
                    BUILDER_HEX_RADIUS
                  );
                  return (
                    <g key={ring.id} pointerEvents="none">
                      <polygon
                        points={pts}
                        fill="none"
                        stroke={style.accent}
                        strokeWidth="4"
                        strokeDasharray={ring.dashed ? '8 6' : undefined}
                        strokeLinecap={ring.dashed ? 'butt' : 'round'}
                        strokeLinejoin={ring.dashed ? 'miter' : 'round'}
                      />
                      <circle
                        cx={center.x}
                        cy={center.y}
                        r={BUILDER_HEX_RADIUS * 0.54}
                        fill="none"
                        stroke={style.accent}
                        strokeWidth="2"
                        strokeDasharray={ring.dashed ? '6 5' : undefined}
                        strokeLinecap={ring.dashed ? 'butt' : 'round'}
                      />
                    </g>
                  );
                })}

                {/* Drawn Segments */}
                {pattern.segments.map((seg) => {
                  const p1 = vertexToPixel(seg.a, BUILDER_HEX_RADIUS);
                  const p2 = vertexToPixel(seg.b, BUILDER_HEX_RADIUS);
                  if (seg.kind === 'wavy') {
                    return (
                      <path
                        key={seg.id}
                        d={wavyEdgePathD(p1, p2, 4.5, 3)}
                        fill="none"
                        stroke="#2DD4BF"
                        strokeWidth="3.6"
                        strokeDasharray={seg.dashed ? '6 5' : undefined}
                        strokeLinecap={seg.dashed ? 'butt' : 'round'}
                        pointerEvents="none"
                      />
                    );
                  }
                  if (seg.kind === 'gap') {
                    return (
                      <line
                        key={seg.id}
                        x1={p1.x}
                        y1={p1.y}
                        x2={p2.x}
                        y2={p2.y}
                        stroke={style.accent}
                        strokeOpacity="0.55"
                        strokeWidth="2.8"
                        strokeDasharray="6 6"
                        strokeLinecap="butt"
                        pointerEvents="none"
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
                      stroke={style.accent}
                      strokeWidth="4.2"
                      strokeDasharray={seg.dashed ? '9 7' : undefined}
                      strokeLinecap={seg.dashed ? 'butt' : 'round'}
                      pointerEvents="none"
                    />
                  );
                })}

                {/* Clickable Vertices */}
                {lattice.vertices.map((v) => {
                  const p = vertexToPixel(v, BUILDER_HEX_RADIUS);
                  const isStart = pattern.starts.some((s) => s.key === v.key);
                  const isFinish = pattern.finishes.some((f) => f.key === v.key);
                  const isPending = pendingVertex?.key === v.key;
                  return (
                    <g
                      key={v.key}
                      onClick={() => handleVertexClick(v)}
                      className="cursor-pointer"
                    >
                      <circle cx={p.x} cy={p.y} r="9" fill="transparent" />
                      {isPending && (
                        <circle
                          cx={p.x}
                          cy={p.y}
                          r="8.5"
                          fill="none"
                          stroke="#D9A441"
                          strokeWidth="1.8"
                        />
                      )}
                      {isStart || isFinish ? (
                        <>
                          {isStart && (() => {
                            const dir = computeAnchorDirection(
                              v,
                              false,
                              pattern.segments,
                              pattern.benzeneRings,
                              BUILDER_HEX_RADIUS
                            );
                            const d = chevronPathD(p, dir, BUILDER_HEX_RADIUS);
                            return (
                              <>
                                <path
                                  d={d}
                                  fill="none"
                                  stroke="#14100B"
                                  strokeWidth="5.2"
                                  strokeLinecap="round"
                                  strokeLinejoin="round"
                                />
                                <path
                                  d={d}
                                  fill="none"
                                  stroke="#F5E6C4"
                                  strokeWidth="2.8"
                                  strokeLinecap="round"
                                  strokeLinejoin="round"
                                />
                              </>
                            );
                          })()}
                          {isFinish && (() => {
                            const dir = computeAnchorDirection(
                              v,
                              true,
                              pattern.segments,
                              pattern.benzeneRings,
                              BUILDER_HEX_RADIUS
                            );
                            const d = chevronPathD(p, dir, BUILDER_HEX_RADIUS);
                            return (
                              <>
                                <path
                                  d={d}
                                  fill="none"
                                  stroke="#14100B"
                                  strokeWidth="5.2"
                                  strokeLinecap="round"
                                  strokeLinejoin="round"
                                />
                                <path
                                  d={d}
                                  fill="none"
                                  stroke={style.accent}
                                  strokeWidth="2.8"
                                  strokeLinecap="round"
                                  strokeLinejoin="round"
                                />
                              </>
                            );
                          })()}
                        </>
                      ) : (
                        <circle
                          cx={p.x}
                          cy={p.y}
                          r={isPending ? 4.5 : 2.8}
                          fill={isPending ? '#D9A441' : '#6B563F'}
                        />
                      )}
                    </g>
                  );
                })}
              </svg>
            </div>
          </div>

          {/* Right: Properties & Live Preview */}
          <div className="flex flex-col gap-3.5 text-xs lg:col-span-4">
            <div className="flex items-center gap-3 rounded-lg border border-[#34281A] bg-[#1A140F] p-3">
              <FixedPatternMiniSvg
                ingredient={previewIng}
                prep={getDefaultPrepState()}
                color={style.accent}
                size={68}
              />
              <div className="min-w-0 flex-1">
                <div className="truncate text-sm font-bold text-[#F7EEDB]">
                  {name || 'Предпросмотр'}
                </div>
                <div className="mt-0.5 text-[11px]" style={{ color: style.accent }}>
                  {style.label} · Яд {toxicity}
                </div>
                <div className="mt-1 text-[10px] text-[#9E8F79]">
                  Сегментов: {pattern.segments.length} · Колец: {pattern.benzeneRings.length}
                </div>
              </div>
            </div>

            <div>
              <label className="mb-1 block text-[#A69780]">Название ингредиента</label>
              <input
                type="text"
                value={name}
                onChange={(e) => setName(e.target.value)}
                required
                minLength={2}
                maxLength={48}
                placeholder="Например: Лунная роса"
                className="w-full rounded-lg border border-[#3E3020] bg-[#0E0B09] px-3 py-2 text-xs text-[#F7EEDB] placeholder-[#6B5E4C] focus:border-[#D9A441] focus:outline-none"
              />
            </div>

            <div className="grid grid-cols-2 gap-2.5">
              <div>
                <div className="mb-1 flex items-center justify-between">
                  <label className="text-[#A69780]">Тип ингредиента</label>
                  <button
                    type="button"
                    onClick={() => setShowNewCat((v) => !v)}
                    className="flex items-center gap-0.5 text-[11px] text-[#D9A441] hover:underline"
                  >
                    <Plus className="h-3 w-3" />
                    Новый тип
                  </button>
                </div>
                <select
                  value={category}
                  onChange={(e) => setCategory(e.target.value)}
                  className="w-full rounded-lg border border-[#3E3020] bg-[#0E0B09] px-2.5 py-2 text-xs text-[#F7EEDB]"
                >
                  {categories.map((cat) => (
                    <option key={cat.id} value={cat.id}>
                      {cat.singularLabel}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="mb-1 block text-[#A69780]">Токсичность</label>
                <input
                  type="number"
                  min={0}
                  max={20}
                  value={toxicity}
                  onChange={(e) => setToxicity(Number(e.target.value))}
                  className="font-mono-nums w-full rounded-lg border border-[#3E3020] bg-[#0E0B09] px-3 py-2 text-xs font-bold text-[#A3E635]"
                />
              </div>
            </div>

            {showNewCat && (
              <div className="space-y-2 rounded-lg border border-[#D9A441]/40 bg-[#1F1810] p-2.5">
                <div className="font-semibold text-[#F5E6C4]">Создать новый тип</div>
                <div className="grid grid-cols-2 gap-2">
                  <input
                    type="text"
                    value={newCatName}
                    onChange={(e) => setNewCatName(e.target.value)}
                    placeholder="Во множеств. (Кристаллы)"
                    className="rounded border border-[#3E3020] bg-[#0E0B09] px-2 py-1 text-xs text-[#F7EEDB]"
                  />
                  <input
                    type="text"
                    value={newCatSingular}
                    onChange={(e) => setNewCatSingular(e.target.value)}
                    placeholder="В ед. числе (Кристалл)"
                    className="rounded border border-[#3E3020] bg-[#0E0B09] px-2 py-1 text-xs text-[#F7EEDB]"
                  />
                </div>
                <div className="flex items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-1.5">
                    {EFFECT_COLORS.map((col) => (
                      <button
                        key={col}
                        type="button"
                        onClick={() => setNewCatColor(col)}
                        style={{ backgroundColor: col }}
                        className={`h-5 w-5 rounded-full border-2 ${
                          newCatColor === col ? 'border-white' : 'border-transparent'
                        }`}
                      />
                    ))}
                    <label
                      title="Выбрать произвольный цвет из палитры"
                      className="flex h-5 cursor-pointer items-center gap-1 rounded-full border border-[#4D3B26] bg-[#120E0B] px-1.5 text-[10px] text-[#F5E6C4] hover:border-[#D9A441]"
                    >
                      <span
                        className="h-3 w-3 rounded-full border border-white/40"
                        style={{ backgroundColor: newCatColor }}
                      />
                      <span>Палитра</span>
                      <input
                        type="color"
                        value={newCatColor}
                        onChange={(e) => setNewCatColor(e.target.value)}
                        className="sr-only"
                      />
                    </label>
                  </div>
                  <button
                    type="button"
                    onClick={handleCreateCategory}
                    className="rounded bg-[#D9A441] px-2.5 py-1 text-[11px] font-semibold text-[#14100B]"
                  >
                    Добавить тип
                  </button>
                </div>
                <div className="space-y-1.5 border-t border-[#34281A] pt-2">
                  <div className="flex items-center justify-between text-[10px] text-[#A69780]">
                    <span>Иконка типа на карточке:</span>
                    <button
                      type="button"
                      onClick={() => setShowAllNewCatIcons((v) => !v)}
                      className="text-[#D9A441] hover:underline"
                    >
                      {showAllNewCatIcons
                        ? 'Свернуть'
                        : `Ещё (${EFFECT_SYMBOLS.length - COMMON_EFFECT_SYMBOLS_COUNT})`}
                    </button>
                  </div>
                  <div className="grid grid-cols-10 gap-1">
                    {(showAllNewCatIcons
                      ? EFFECT_SYMBOLS
                      : EFFECT_SYMBOLS.slice(0, COMMON_EFFECT_SYMBOLS_COUNT)
                    ).map((sym) => (
                      <button
                        key={sym.id}
                        type="button"
                        title={sym.label}
                        onClick={() => setNewCatIcon(sym.id)}
                        className={`flex h-6 items-center justify-center rounded border transition-colors ${
                          newCatIcon === sym.id
                            ? 'border-[#D9A441] bg-[#2C2216]'
                            : 'border-[#322619] bg-[#120E0B] hover:border-[#6B553A]'
                        }`}
                      >
                        <EffectIcon symbol={sym.id} color={newCatColor} size={14} />
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            )}

            <div>
              <label className="mb-1 block text-[#A69780]">Изображение (опционально)</label>
              <div className="flex items-center gap-2.5">
                <label className="flex cursor-pointer items-center gap-1.5 rounded-lg border border-[#3E3020] bg-[#1C1611] px-3 py-1.5 text-xs font-medium text-[#F5E6C4] hover:border-[#D9A441]">
                  <Upload className="h-3.5 w-3.5 text-[#D9A441]" />
                  Загрузить PNG/JPG
                  <input
                    type="file"
                    accept="image/png,image/jpeg,image/webp,image/gif"
                    onChange={handleImageFile}
                    className="hidden"
                  />
                </label>
                {imageUrl && (
                  <>
                    <img
                      src={imageUrl}
                      alt=""
                      className="h-9 w-9 rounded border border-[#D9A441]/50 object-cover"
                    />
                    <button
                      type="button"
                      onClick={() => setImageUrl(undefined)}
                      className="text-[#A69780] hover:text-[#FBB6BE]"
                      title="Убрать картинку"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </>
                )}
              </div>
            </div>

            <div>
              <label className="mb-1 block text-[#A69780]">Описание</label>
              <input
                type="text"
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="Свойства или заметка для игроков..."
                className="w-full rounded-lg border border-[#3E3020] bg-[#0E0B09] px-3 py-2 text-xs text-[#F7EEDB] placeholder-[#6B5E4C]"
              />
            </div>

            <div className="space-y-2 rounded-lg border border-[#34281A] bg-[#18130E] p-3">
              <div className="text-[11px] font-medium text-[#A69780]">Доступные предобработки:</div>
              <div className="flex flex-wrap gap-3">
                {(
                  [
                    { id: 'mortar', label: 'Ступка' },
                    { id: 'dry', label: 'Сушка' },
                    { id: 'ether', label: 'Эфир' },
                  ] as const
                ).map((pr) => (
                  <label key={pr.id} className="flex items-center gap-1.5 text-[#E6D9C2]">
                    <input
                      type="checkbox"
                      checked={supportedPreps.includes(pr.id)}
                      onChange={(e) => {
                        if (e.target.checked) setSupportedPreps([...supportedPreps, pr.id]);
                        else {
                          setSupportedPreps(supportedPreps.filter((x) => x !== pr.id));
                          if (mandatoryPrep === pr.id) setMandatoryPrep('');
                        }
                      }}
                    />
                    {pr.label}
                  </label>
                ))}
              </div>
              <select
                value={mandatoryPrep}
                onChange={(e) => setMandatoryPrep(e.target.value as PrepType | '')}
                className="w-full rounded border border-[#3E3020] bg-[#0E0B09] px-2.5 py-1.5 text-xs text-[#F7EEDB]"
              >
                <option value="">Без обязательной обработки</option>
                <option value="mortar">Обязательно в кружке: Ступка</option>
                <option value="dry">Обязательно в кружке: Сушка</option>
                <option value="ether">Обязательно в кружке: Эфир</option>
              </select>
            </div>

            <div className="mt-auto flex items-center gap-2 pt-2">
              <button
                type="button"
                onClick={onClose}
                className="rounded-lg border border-[#3E3020] px-4 py-2.5 text-xs font-medium text-[#A69780] hover:text-[#F7EEDB]"
              >
                Отмена
              </button>
              <button
                type="submit"
                disabled={saving}
                className="flex-1 rounded-lg bg-[#D9A441] py-2.5 text-xs font-bold text-[#14100B] hover:bg-[#E6B85C] disabled:opacity-50"
              >
                {saving
                  ? 'Сохранение...'
                  : editingIngredient
                  ? 'Сохранить изменения'
                  : 'Добавить ингредиент в базу'}
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
};
