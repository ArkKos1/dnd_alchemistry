import React from 'react';
import { Sun, Wind, Skull, Droplets } from 'lucide-react';
import { getCategoryStyle } from '../constants/alchemyDefaults.ts';
import type {
  BoardHexEntry,
  CustomCategoryDefinition,
  IngredientDefinition,
  PrepState,
  PrepType,
} from '../types/alchemy.ts';
import {
  buildHexCell,
  chevronPathD,
  computeAnchorDirection,
  getIngredientPattern,
  transformPattern,
  vertexToPixel,
  wavyEdgePathD,
} from '../utils/hexGrid.ts';
import { EffectIcon, MortarSvg } from './EffectIcon';

interface IngredientCardProps {
  ingredient: IngredientDefinition;
  categories?: CustomCategoryDefinition[];
  prep: PrepState;
  isSelected: boolean;
  ownedCount: number;
  unlimited?: boolean;
  onSelect: () => void;
}

export const FixedPatternMiniSvg: React.FC<{
  ingredient: IngredientDefinition;
  prep: PrepState;
  color: string;
  size?: number;
}> = ({ ingredient, prep, color, size = 58 }) => {
  const transformed = transformPattern(getIngredientPattern(ingredient), prep);
  const R = 16;

  const pts: Array<{ x: number; y: number }> = [];
  for (const s of transformed.segments) {
    pts.push(vertexToPixel(s.a, R), vertexToPixel(s.b, R));
  }
  for (const b of transformed.benzeneRings) {
    const cell = buildHexCell(b.q, b.r);
    for (const v of cell.vertices) pts.push(vertexToPixel(v, R));
  }
  for (const st of transformed.starts) pts.push(vertexToPixel(st, R));
  for (const fn of transformed.finishes) pts.push(vertexToPixel(fn, R));

  if (pts.length === 0) {
    pts.push({ x: 0, y: 0 });
  }

  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (const p of pts) {
    if (p.x < minX) minX = p.x;
    if (p.x > maxX) maxX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.y > maxY) maxY = p.y;
  }

  const cx = (minX + maxX) / 2;
  const cy = (minY + maxY) / 2;
  const span = Math.max(maxX - minX, maxY - minY, 34);
  const pad = 14;
  const vbSize = span + pad * 2;
  const vbX = cx - vbSize / 2;
  const vbY = cy - vbSize / 2;

  return (
    <svg
      width={size}
      height={size}
      viewBox={`${vbX.toFixed(1)} ${vbY.toFixed(1)} ${vbSize.toFixed(1)} ${vbSize.toFixed(1)}`}
      className="shrink-0 overflow-visible"
      aria-hidden="true"
    >
      {/* Benzene Rings */}
      {transformed.benzeneRings.map((ring) => {
        const cell = buildHexCell(ring.q, ring.r);
        const hexPts = cell.vertices
          .map((v) => {
            const p = vertexToPixel(v, R);
            return `${p.x.toFixed(1)},${p.y.toFixed(1)}`;
          })
          .join(' ');
        const center = vertexToPixel({ vx: 3 * ring.q, vy: ring.q + 2 * ring.r }, R);
        return (
          <g key={ring.id}>
            <polygon
              points={hexPts}
              fill={color}
              fillOpacity="0.1"
              stroke={color}
              strokeWidth="2.6"
              strokeDasharray={ring.dashed ? '5 4' : undefined}
              strokeLinecap={ring.dashed ? 'butt' : 'round'}
              strokeLinejoin={ring.dashed ? 'miter' : 'round'}
            />
            <circle
              cx={center.x}
              cy={center.y}
              r={R * 0.48}
              fill="none"
              stroke={color}
              strokeWidth="1.6"
              strokeDasharray={ring.dashed ? '3.5 3' : undefined}
              strokeLinecap={ring.dashed ? 'butt' : 'round'}
            />
          </g>
        );
      })}

      {/* Segments */}
      {transformed.segments.map((seg) => {
        const p1 = vertexToPixel(seg.a, R);
        const p2 = vertexToPixel(seg.b, R);
        if (seg.kind === 'wavy') {
          return (
            <path
              key={seg.id}
              d={wavyEdgePathD(p1, p2, 3, 2)}
              fill="none"
              stroke={color}
              strokeWidth="2.4"
              strokeDasharray={seg.dashed ? '4 3.5' : undefined}
              strokeLinecap={seg.dashed ? 'butt' : 'round'}
            />
          );
        }
        if (seg.kind === 'gap') {
          const mx = (p1.x + p2.x) / 2;
          const my = (p1.y + p2.y) / 2;
          const q1x = p1.x + (mx - p1.x) * 0.55;
          const q1y = p1.y + (my - p1.y) * 0.55;
          const q2x = p2.x + (mx - p2.x) * 0.55;
          const q2y = p2.y + (my - p2.y) * 0.55;
          return (
            <g key={seg.id}>
              <line
                x1={p1.x}
                y1={p1.y}
                x2={q1x}
                y2={q1y}
                stroke={color}
                strokeWidth="2.8"
                strokeLinecap="round"
              />
              <line
                x1={q2x}
                y1={q2y}
                x2={p2.x}
                y2={p2.y}
                stroke={color}
                strokeWidth="2.8"
                strokeLinecap="round"
              />
              <circle cx={mx} cy={my} r="1.5" fill={color} fillOpacity="0.65" />
            </g>
          );
        }
        return (
          <line
            key={seg.id}
            x1={p1.x}
            y1={p1.y}
            x2={p2.x}
            y2={p2.y}
            stroke={color}
            strokeWidth={seg.isHexEdge ? '2.8' : '2.4'}
            strokeDasharray={seg.dashed ? '5 4' : undefined}
            strokeLinecap={seg.dashed ? 'butt' : 'round'}
          />
        );
      })}

      {/* Start markers (chevron pointing into recipe) */}
      {transformed.starts.map((st, i) => {
        const sp = vertexToPixel(st, R);
        const dir = computeAnchorDirection(
          st,
          false,
          transformed.segments,
          transformed.benzeneRings,
          R
        );
        const d = chevronPathD(sp, dir, R);
        return (
          <g key={`st-${i}`}>
            <path
              d={d}
              fill="none"
              stroke="#120F0B"
              strokeWidth="3.8"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
            <path
              d={d}
              fill="none"
              stroke="#F5E6C4"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </g>
        );
      })}

      {/* Finish markers (chevron pointing away from recipe) */}
      {transformed.finishes.map((fn, i) => {
        const ep = vertexToPixel(fn, R);
        const dir = computeAnchorDirection(
          fn,
          true,
          transformed.segments,
          transformed.benzeneRings,
          R
        );
        const d = chevronPathD(ep, dir, R);
        return (
          <g key={`fn-${i}`}>
            <path
              d={d}
              fill="none"
              stroke="#120F0B"
              strokeWidth="3.8"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
            <path
              d={d}
              fill="none"
              stroke={color}
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </g>
        );
      })}
    </svg>
  );
};

const PrepBadgeIcon: React.FC<{
  type: PrepType;
  active: boolean;
  mandatory: boolean;
  accent: string;
}> = ({ type, active, mandatory, accent }) => {
  const icon =
    type === 'mortar' ? (
      <MortarSvg className="h-3 w-3" />
    ) : type === 'dry' ? (
      <Sun className="h-3 w-3" />
    ) : (
      <Wind className="h-3 w-3" />
    );

  const label = type === 'mortar' ? 'Перемол' : type === 'dry' ? 'Сушка' : 'Эфир';

  return (
    <span
      title={mandatory ? `${label} (обязательно)` : label}
      className={`inline-flex h-6 w-6 items-center justify-center transition-colors ${
        mandatory ? 'rounded-full border-[1.75px]' : 'rounded'
      }`}
      style={{
        borderColor: mandatory ? (active ? accent : '#D9A441') : 'transparent',
        backgroundColor: active ? `${accent}26` : 'rgba(255,235,195,0.05)',
        color: active ? accent : mandatory ? '#EBB956' : '#9E8F79',
      }}
    >
      {icon}
    </span>
  );
};

export const IngredientCard: React.FC<IngredientCardProps> = ({
  ingredient,
  categories,
  prep,
  isSelected,
  ownedCount,
  unlimited = false,
  onSelect,
}) => {
  const style = getCategoryStyle(ingredient.category, categories);
  const disabled = !unlimited && ownedCount <= 0;
  const pattern = getIngredientPattern(ingredient);
  const segCount = pattern.segments.length + pattern.benzeneRings.length * 6;

  return (
    <button
      type="button"
      disabled={disabled}
      onClick={onSelect}
      aria-pressed={isSelected}
      style={{
        backgroundColor: disabled ? '#15120E' : style.bg,
        borderColor: isSelected ? style.activeBorder : disabled ? '#2A2218' : style.border,
        boxShadow: isSelected ? `0 0 0 1px ${style.activeBorder}` : undefined,
      }}
      className={`flex w-[200px] shrink-0 flex-col justify-between rounded-lg border p-2.5 text-left transition-colors duration-150 select-none ${
        disabled ? 'cursor-not-allowed opacity-45' : 'cursor-pointer hover:brightness-110'
      }`}
    >
      <div className="flex items-start justify-between gap-2">
        <div className="flex min-w-0 items-center gap-1.5">
          {ingredient.imageUrl && (
            <img
              src={ingredient.imageUrl}
              alt=""
              className="h-6 w-6 shrink-0 rounded border border-white/15 object-cover"
            />
          )}
          <div className="min-w-0">
            <div className="truncate text-xs font-semibold text-[#F7EEDB]">{ingredient.name}</div>
            <div className="mt-0.5 flex items-center gap-1 text-[11px]" style={{ color: style.accent }}>
              <span className="truncate">{ingredient.categoryLabel}</span>
              <span aria-hidden="true">·</span>
              <span className="font-mono-nums shrink-0">{segCount} эл.</span>
            </div>
          </div>
        </div>
        <div
          className="flex shrink-0 items-center gap-1 text-[11px] font-semibold"
          style={{ color: ingredient.toxicity > 0 ? '#A3E635' : '#8A7D6A' }}
          title={`Токсичность: ${ingredient.toxicity}`}
        >
          <Skull className="h-3 w-3" />
          <span className="font-mono-nums">{ingredient.toxicity}</span>
        </div>
      </div>

      <div className="relative my-2 flex h-[62px] items-center justify-center rounded border border-black/35 bg-[#0D0B09]/80">
        <span
          className="pointer-events-none absolute top-1.5 right-1.5 opacity-90"
          title={ingredient.categoryLabel}
        >
          <EffectIcon symbol={style.icon} color={style.accent} size={14} />
        </span>
        <FixedPatternMiniSvg
          ingredient={ingredient}
          prep={prep}
          color={style.accent}
          size={56}
        />
      </div>

      <div className="flex items-center justify-between gap-1">
        <div className="flex items-center gap-1">
          {ingredient.supportedPreps.map((pType) => {
            const active =
              pType === 'mortar'
                ? prep.mortarTrim !== null
                : pType === 'dry'
                ? prep.dry
                : prep.ether;
            return (
              <PrepBadgeIcon
                key={pType}
                type={pType}
                active={active}
                mandatory={ingredient.mandatoryPrep === pType}
                accent={style.accent}
              />
            );
          })}
        </div>
        <span
          className="font-mono-nums text-[11px] font-semibold"
          style={{ color: disabled ? '#6E6252' : isSelected ? style.accent : '#D6C9B2' }}
        >
          {unlimited ? '∞' : `×${ownedCount}`}
        </span>
      </div>
    </button>
  );
};

export const SolventCard: React.FC<{
  entry: BoardHexEntry;
  isSelected: boolean;
  disabled: boolean;
  onSelect: () => void;
}> = ({ entry, isSelected, disabled, onSelect }) => {
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={onSelect}
      aria-pressed={isSelected}
      className={`flex w-[168px] shrink-0 flex-col justify-between rounded-lg border p-2.5 text-left transition-colors duration-150 select-none ${
        disabled
          ? 'cursor-not-allowed border-[#1F303B] bg-[#0F1920]/70 opacity-60'
          : isSelected
          ? 'cursor-pointer border-[#4DA6C9] bg-[#122632] shadow-[0_0_0_1px_#4DA6C9]'
          : 'cursor-pointer border-[#244458] bg-[#0F1E28] hover:border-[#4DA6C9]/80'
      }`}
    >
      <div className="flex items-start justify-between gap-1.5">
        <div className="min-w-0">
          <div className="truncate text-xs font-semibold text-[#EAF6FF]">
            {entry.solventName || 'Растворитель'}
          </div>
          <div className="mt-0.5 text-[11px] text-[#4DA6C9]">
            Растворитель · ({entry.q},{entry.r})
          </div>
        </div>
        {entry.solventImageUrl ? (
          <img
            src={entry.solventImageUrl}
            alt=""
            className="h-6 w-6 shrink-0 rounded-full border border-[#4DA6C9]/60 object-cover"
          />
        ) : (
          <Droplets className="h-4 w-4 shrink-0 text-[#4DA6C9]" />
        )}
      </div>

      <div className="my-2 rounded border border-black/30 bg-[#0A1319]/80 px-2 py-2 text-[11px] leading-snug text-[#B8D7E8]">
        Стартуйте с любого из 6 узлов этого гексагона.
      </div>

      <div className="flex items-center justify-between text-[11px]">
        <span className="text-[#8AB4CE]">Лимит яда</span>
        <span className="font-mono-nums font-bold text-[#4DA6C9]">
          +{entry.toxicityCapacity ?? 3}
        </span>
      </div>
    </button>
  );
};
