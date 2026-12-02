import React, { memo, useMemo, useRef, useState } from 'react';
import type {
  BoardHexEntry,
  CustomEffectDefinition,
  GridVertex,
  HexCell,
  HexEffectStatus,
  HexSolventStatus,
  IngredientPattern,
  PlacedIngredient,
  PlacementPreview,
} from '../types/alchemy.ts';
import {
  buildHexCell,
  chevronPathD,
  computeAnchorDirection,
  edgeKey,
  findNearestBoardVertex,
  findNearestVertexInCoords,
  getVertexParity,
  HEX_RADIUS,
  pixelToAxial,
  pruneConnectedRoute,
  SQRT3,
  vertexToPixel,
  wavyEdgePathD,
} from '../utils/hexGrid.ts';
import { EffectGlyph, SolventGlyph } from './EffectIcon';

interface InfiniteHexBoardProps {
  boardHexes: Record<string, BoardHexEntry>;
  discoveredHexKeys: Set<string>;
  isMasterView: boolean;
  isBlindMode: boolean;
  selectedMasterHexKey?: string | null;
  effectsCatalog: Record<string, CustomEffectDefinition>;
  effectStatuses: HexEffectStatus[];
  endSolventStatuses: HexSolventStatus[];
  placed: PlacedIngredient[];
  startSolventHex: HexCell | null;
  openEndpoints: GridVertex[];
  availableWavyVertices: Map<string, string>;
  isCircuitClosed: boolean;
  allowedStartParities: number[] | null;
  preview: PlacementPreview | null;
  previewEffects: HexEffectStatus[] | null;
  interactiveDashedDraft?: {
    shiftedPattern: IngredientPattern;
    anchorVertex: GridVertex;
    selectedDashedIds: Set<string>;
    conflictingIds: Set<string>;
    valid: boolean;
    color: string;
    onToggleDashedId: (id: string) => void;
  } | null;
  pan: { x: number; y: number };
  zoom: number;
  onPanChange: (nextPan: { x: number; y: number }) => void;
  onZoomChange: (nextZoom: number, centerOffset?: { dx: number; dy: number }) => void;
  onHoverVertexChange: (v: GridVertex | null) => void;
  onClickBoard: (v: GridVertex | null, clickedHex: HexCell) => void;
  onCycleStart?: () => void;
}

const BoardHexesLayer = memo<{
  visibleHexes: HexCell[];
  discoveredHexKeys: Set<string>;
  isMasterView: boolean;
  isBlindMode: boolean;
  selectedMasterHexKey?: string | null;
  startSolventHexKey: string | null;
  effectsCatalog: Record<string, CustomEffectDefinition>;
  effectStatusByHex: Map<string, HexEffectStatus>;
  solventStatusByHex: Map<string, HexSolventStatus>;
  previewEffectByHex: Map<string, HexEffectStatus>;
  previewValid: boolean;
}>(({
  visibleHexes,
  discoveredHexKeys,
  isMasterView,
  isBlindMode,
  selectedMasterHexKey,
  startSolventHexKey,
  effectsCatalog,
  effectStatusByHex,
  solventStatusByHex,
  previewEffectByHex,
  previewValid,
}) => {
  return (
    <g>
      {visibleHexes.map((hex) => {
        const points = hex.vertices
          .map((v) => {
            const p = vertexToPixel(v, HEX_RADIUS);
            return `${p.x.toFixed(1)},${p.y.toFixed(1)}`;
          })
          .join(' ');

        const entry = hex.entry;
        const isEffect = entry?.kind === 'effect' && entry.effectId;
        const isSolvent = entry?.kind === 'solvent';
        const effect = isEffect && entry.effectId ? effectsCatalog[entry.effectId] : undefined;
        const isDiscovered = discoveredHexKeys.has(hex.key);

        const isStartSolvent = !isMasterView && startSolventHexKey === hex.key;
        const isSelectedMaster = isMasterView && selectedMasterHexKey === hex.key;

        const effStatus = effectStatusByHex.get(hex.key);
        const solvStatus = solventStatusByHex.get(hex.key);
        const prevStatus = previewEffectByHex.get(hex.key);

        const activeLevel = !isBlindMode ? (effStatus?.level ?? 0) : 0;
        const previewLevel = !isBlindMode ? (prevStatus?.level ?? 0) : 0;
        const endSolventLevel = !isBlindMode ? (solvStatus?.level ?? 0) : 0;
        const isActive = activeLevel > 0;
        const willActivate = !isBlindMode && previewValid && previewLevel > 0;
        const occupiedEdges = !isBlindMode
          ? (effStatus?.occupiedEdges ?? solvStatus?.occupiedEdges ?? 0)
          : 0;

        return (
          <g key={hex.key}>
            <polygon
              points={points}
              fill={
                isSelectedMaster
                  ? '#2E2212'
                  : isStartSolvent
                  ? '#102633'
                  : isActive && effect
                  ? effect.color
                  : willActivate && effect
                  ? effect.color
                  : endSolventLevel > 0
                  ? '#4DA6C9'
                  : isSolvent
                  ? '#101F29'
                  : effect
                  ? '#1C1712'
                  : '#14110D'
              }
              fillOpacity={
                isStartSolvent || isSelectedMaster
                  ? 0.92
                  : isActive || endSolventLevel > 0
                  ? 0.2 + Math.max(activeLevel, endSolventLevel) * 0.03
                  : willActivate
                  ? 0.14
                  : 0.94
              }
              stroke={
                isSelectedMaster
                  ? '#D9A441'
                  : isStartSolvent
                  ? '#4DA6C9'
                  : isActive && effect
                  ? effect.color
                  : willActivate && effect
                  ? effect.color
                  : endSolventLevel > 0
                  ? '#4DA6C9'
                  : '#2A2218'
              }
              strokeWidth={
                isSelectedMaster || isStartSolvent || isActive || willActivate || endSolventLevel > 0
                  ? 2
                  : 0.8
              }
            />

            {effect && (
              <g transform={`translate(${hex.cx}, ${hex.cy})`}>
                <circle
                  cx="0"
                  cy="-4"
                  r="22.5"
                  fill="#110E0B"
                  fillOpacity="0.82"
                  stroke={effect.color}
                  strokeOpacity={isActive || isDiscovered || isMasterView ? 0.85 : 0.38}
                  strokeDasharray={isMasterView && !isDiscovered ? '3 2' : undefined}
                  strokeWidth={isActive ? 1.9 : 1.15}
                />
                <g transform="translate(0, -4)">
                  <EffectGlyph
                    symbol={effect.symbol}
                    color={effect.color}
                    imageUrl={effect.imageUrl}
                  />
                </g>
              </g>
            )}

            {isSolvent && entry && (
              <g transform={`translate(${hex.cx}, ${hex.cy})`}>
                <circle
                  cx="0"
                  cy="-4"
                  r="22.5"
                  fill="#0C171E"
                  fillOpacity="0.86"
                  stroke="#4DA6C9"
                  strokeOpacity={isStartSolvent || endSolventLevel > 0 ? 0.95 : 0.45}
                  strokeWidth={isStartSolvent ? 2.1 : 1.15}
                />
                <g transform="translate(0, -4)">
                  <SolventGlyph color="#4DA6C9" imageUrl={entry.solventImageUrl} />
                </g>
              </g>
            )}
          </g>
        );
      })}
    </g>
  );
});

const BoardHexLabelsLayer = memo<{
  visibleHexes: HexCell[];
  discoveredHexKeys: Set<string>;
  isMasterView: boolean;
  isBlindMode: boolean;
  startSolventHexKey: string | null;
  effectsCatalog: Record<string, CustomEffectDefinition>;
  effectStatusByHex: Map<string, HexEffectStatus>;
  solventStatusByHex: Map<string, HexSolventStatus>;
}>(({
  visibleHexes,
  discoveredHexKeys,
  isMasterView,
  isBlindMode,
  startSolventHexKey,
  effectsCatalog,
  effectStatusByHex,
  solventStatusByHex,
}) => {
  return (
    <g pointerEvents="none">
      {visibleHexes.map((hex) => {
        const entry = hex.entry;
        const isEffect = entry?.kind === 'effect' && entry.effectId;
        const isSolvent = entry?.kind === 'solvent';
        const effect = isEffect && entry.effectId ? effectsCatalog[entry.effectId] : undefined;
        const isDiscovered = discoveredHexKeys.has(hex.key);
        const isStartSolvent = !isMasterView && startSolventHexKey === hex.key;

        const effStatus = effectStatusByHex.get(hex.key);
        const solvStatus = solventStatusByHex.get(hex.key);

        const activeLevel = !isBlindMode ? (effStatus?.level ?? 0) : 0;
        const endSolventLevel = !isBlindMode ? (solvStatus?.level ?? 0) : 0;
        const isActive = activeLevel > 0;
        const occupiedEdges = !isBlindMode
          ? (effStatus?.occupiedEdges ?? solvStatus?.occupiedEdges ?? 0)
          : 0;

        if (effect) {
          return (
            <g key={`lbl_${hex.key}`} transform={`translate(${hex.cx}, ${hex.cy})`}>
              <text
                x="0"
                y="29"
                textAnchor="middle"
                fill={isActive || isDiscovered ? '#F7EEDB' : '#C5B89E'}
                stroke="#0D0A08"
                strokeWidth="3"
                paintOrder="stroke"
                strokeLinejoin="round"
                fontSize="9.5"
                fontWeight={isActive ? '700' : '600'}
                fontFamily="Plus Jakarta Sans, sans-serif"
              >
                {effect.name}
              </text>

              {!isMasterView && isActive && (
                <g transform="translate(0, -33)">
                  <rect x="-20" y="-8" width="40" height="15" rx="3" fill={effect.color} />
                  <text
                    x="0"
                    y="2.5"
                    textAnchor="middle"
                    fill="#120F0B"
                    fontSize="9.5"
                    fontWeight="700"
                    fontFamily="JetBrains Mono, monospace"
                  >
                    УР.{activeLevel}
                  </text>
                </g>
              )}

              {!isMasterView && !isActive && occupiedEdges > 0 && (
                <text
                  x="0"
                  y="-31"
                  textAnchor="middle"
                  fill={occupiedEdges >= 2 ? effect.color : '#9A8C77'}
                  stroke="#0D0A08"
                  strokeWidth="2.8"
                  paintOrder="stroke"
                  strokeLinejoin="round"
                  fontSize="9.5"
                  fontWeight="600"
                  fontFamily="JetBrains Mono, monospace"
                >
                  {occupiedEdges}/6
                </text>
              )}
            </g>
          );
        }

        if (isSolvent && entry) {
          return (
            <g key={`lbl_${hex.key}`} transform={`translate(${hex.cx}, ${hex.cy})`}>
              <text
                x="0"
                y="29"
                textAnchor="middle"
                fill={isStartSolvent || endSolventLevel > 0 ? '#E6F7FF' : '#96C9DF'}
                stroke="#0D0A08"
                strokeWidth="3"
                paintOrder="stroke"
                strokeLinejoin="round"
                fontSize="9"
                fontWeight="600"
                fontFamily="Plus Jakarta Sans, sans-serif"
              >
                {entry.solventName || 'Растворитель'}
              </text>

              <text
                x="0"
                y="-32"
                textAnchor="middle"
                fill="#4DA6C9"
                stroke="#0D0A08"
                strokeWidth="2.8"
                paintOrder="stroke"
                strokeLinejoin="round"
                fontSize="8.5"
                fontWeight="700"
                fontFamily="JetBrains Mono, monospace"
              >
                {isStartSolvent ? 'СТАРТ' : `ЯД +${entry.toxicityCapacity ?? 3}`}
              </text>
            </g>
          );
        }

        if (isMasterView && !entry) {
          return (
            <text
              key={`lbl_${hex.key}`}
              x={hex.cx}
              y={hex.cy + 3}
              textAnchor="middle"
              fill="#4E4030"
              fontSize="8.5"
              fontFamily="JetBrains Mono, monospace"
            >
              {hex.q},{hex.r}
            </text>
          );
        }

        return null;
      })}
    </g>
  );
});

const BoardGridEdgesLayer = memo<{
  visibleEdges: Array<[string, { a: GridVertex; b: GridVertex }]>;
}>(({ visibleEdges }) => (
  <g pointerEvents="none">
    {visibleEdges.map(([k, { a, b }]) => {
      const p1 = vertexToPixel(a, HEX_RADIUS);
      const p2 = vertexToPixel(b, HEX_RADIUS);
      return (
        <line
          key={k}
          x1={p1.x}
          y1={p1.y}
          x2={p2.x}
          y2={p2.y}
          stroke="#352B1F"
          strokeWidth="1.2"
          strokeLinecap="round"
        />
      );
    })}
  </g>
));

function renderPatternGeometry(
  segments: PlacedIngredient['segments'],
  benzeneRings: PlacedIngredient['benzeneRings'],
  strokeColor: string,
  options: { isPreview?: boolean; previewValid?: boolean } = {}
) {
  const { isPreview = false, previewValid = true } = options;
  const fallbackDash = isPreview && !previewValid ? '7 5' : undefined;

  return (
    <>
      {benzeneRings.map((ring) => {
        const cell = buildHexCell(ring.q, ring.r);
        const pts = cell.vertices
          .map((v) => {
            const p = vertexToPixel(v, HEX_RADIUS);
            return `${p.x.toFixed(1)},${p.y.toFixed(1)}`;
          })
          .join(' ');
        const dash = ring.dashed ? '10 8' : fallbackDash;
        const innerDash = ring.dashed ? '6 5' : undefined;
        return (
          <g key={ring.id}>
            <polygon
              points={pts}
              fill={strokeColor}
              fillOpacity="0.08"
              stroke="none"
            />
            <polygon
              points={pts}
              fill="none"
              stroke="#0A0806"
              strokeOpacity={isPreview ? 0.72 : 0.95}
              strokeWidth="7.2"
              strokeDasharray={dash}
              strokeLinecap={dash ? 'butt' : 'round'}
              strokeLinejoin={dash ? 'miter' : 'round'}
            />
            <polygon
              points={pts}
              fill="none"
              stroke={strokeColor}
              strokeWidth="4.4"
              strokeDasharray={dash}
              strokeLinecap={dash ? 'butt' : 'round'}
              strokeLinejoin={dash ? 'miter' : 'round'}
            />
            <circle
              cx={cell.cx}
              cy={cell.cy}
              r={HEX_RADIUS * 0.56}
              fill="none"
              stroke={strokeColor}
              strokeOpacity="0.65"
              strokeWidth="2"
              strokeDasharray={innerDash}
              strokeLinecap={innerDash ? 'butt' : 'round'}
            />
          </g>
        );
      })}

      {segments.map((seg) => {
        const p1 = vertexToPixel(seg.a, HEX_RADIUS);
        const p2 = vertexToPixel(seg.b, HEX_RADIUS);

        if (seg.kind === 'wavy') {
          const d = wavyEdgePathD(p1, p2, 5.5, 3);
          const wavyDash = seg.dashed ? '7 6' : fallbackDash;
          return (
            <g key={seg.id}>
              <path
                d={d}
                fill="none"
                stroke="#0A0806"
                strokeOpacity={isPreview ? 0.72 : 0.95}
                strokeWidth="7"
                strokeDasharray={wavyDash}
                strokeLinecap={wavyDash ? 'butt' : 'round'}
              />
              <path
                d={d}
                fill="none"
                stroke={isPreview ? strokeColor : '#2DD4BF'}
                strokeWidth="4.2"
                strokeDasharray={wavyDash}
                strokeLinecap={wavyDash ? 'butt' : 'round'}
              />
            </g>
          );
        }

        if (seg.kind === 'gap') {
          const mx = (p1.x + p2.x) / 2;
          const my = (p1.y + p2.y) / 2;
          return (
            <g key={seg.id}>
              <line
                x1={p1.x}
                y1={p1.y}
                x2={p2.x}
                y2={p2.y}
                stroke={strokeColor}
                strokeOpacity="0.48"
                strokeWidth="3.2"
                strokeDasharray="6 7"
                strokeLinecap="butt"
              />
              <circle cx={mx} cy={my} r="4" fill="#14100C" stroke={strokeColor} strokeWidth="1.5" />
            </g>
          );
        }

        const segDash = seg.dashed ? '10 8' : fallbackDash;
        return (
          <g key={seg.id}>
            <line
              x1={p1.x}
              y1={p1.y}
              x2={p2.x}
              y2={p2.y}
              stroke="#0A0806"
              strokeOpacity={isPreview ? 0.72 : 0.95}
              strokeWidth={segDash ? '7.4' : '9'}
              strokeDasharray={segDash}
              strokeLinecap={segDash ? 'butt' : 'round'}
            />
            <line
              x1={p1.x}
              y1={p1.y}
              x2={p2.x}
              y2={p2.y}
              stroke={strokeColor}
              strokeWidth={segDash ? '4.6' : '5'}
              strokeDasharray={segDash}
              strokeLinecap={segDash ? 'butt' : 'round'}
            />
          </g>
        );
      })}
    </>
  );
}

const PlacedChainsLayer = memo<{
  placed: PlacedIngredient[];
  openEndpointKeys: Set<string>;
}>(({ placed, openEndpointKeys }) => {
  return (
    <g pointerEvents="none">
      {placed.map((item) => {
        const firstSeg = item.segments[0];
        let labelX = vertexToPixel(item.startVertex, HEX_RADIUS).x;
        let labelY = vertexToPixel(item.startVertex, HEX_RADIUS).y;
        if (firstSeg) {
          const pA = vertexToPixel(firstSeg.a, HEX_RADIUS);
          const pB = vertexToPixel(firstSeg.b, HEX_RADIUS);
          labelX = (pA.x + pB.x) / 2;
          labelY = (pA.y + pB.y) / 2;
        } else if (item.benzeneRings[0]) {
          const c = buildHexCell(item.benzeneRings[0].q, item.benzeneRings[0].r);
          labelX = c.cx;
          labelY = c.cy;
        }

        const showStartChevron = item.stepIndex === 0;
        const startPt = vertexToPixel(item.startVertex, HEX_RADIUS);
        const startChev = showStartChevron
          ? chevronPathD(
              startPt,
              computeAnchorDirection(
                item.startVertex,
                false,
                item.segments,
                item.benzeneRings,
                HEX_RADIUS
              ),
              HEX_RADIUS
            )
          : '';

        return (
          <g key={item.stepIndex}>
            {renderPatternGeometry(item.segments, item.benzeneRings, item.color)}

            {showStartChevron && (
              <>
                <path
                  d={startChev}
                  fill="none"
                  stroke="#0A0806"
                  strokeWidth="5.4"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
                <path
                  d={startChev}
                  fill="none"
                  stroke="#F5E6C4"
                  strokeWidth="2.4"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </>
            )}

            {item.finishVertices
              .filter((fv) => openEndpointKeys.has(fv.key))
              .map((fv) => {
                const fp = vertexToPixel(fv, HEX_RADIUS);
                const fDir = computeAnchorDirection(
                  fv,
                  true,
                  item.segments,
                  item.benzeneRings,
                  HEX_RADIUS
                );
                const fChev = chevronPathD(fp, fDir, HEX_RADIUS);
                return (
                  <g key={fv.key}>
                    <path
                      d={fChev}
                      fill="none"
                      stroke="#0A0806"
                      strokeWidth="5.4"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    />
                    <path
                      d={fChev}
                      fill="none"
                      stroke={item.color}
                      strokeWidth="2.6"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    />
                  </g>
                );
              })}

            {item.blockedHexKeys.map((hk) => {
              const [qStr, rStr] = hk.split(',');
              const c = buildHexCell(Number(qStr), Number(rStr));
              return (
                <g key={hk} transform={`translate(${c.cx}, ${c.cy})`} opacity="0.65">
                  <line x1="-8" y1="-8" x2="8" y2="8" stroke="#C94A5A" strokeWidth="2.2" />
                  <line x1="8" y1="-8" x2="-8" y2="8" stroke="#C94A5A" strokeWidth="2.2" />
                </g>
              );
            })}

            <g transform={`translate(${labelX}, ${labelY})`}>
              <circle cx="0" cy="0" r="8.5" fill="#17130F" stroke={item.color} strokeWidth="1.5" />
              <text
                x="0"
                y="3.2"
                textAnchor="middle"
                fill="#F5EEDB"
                fontSize="9.5"
                fontWeight="700"
                fontFamily="JetBrains Mono, monospace"
              >
                {item.stepIndex + 1}
              </text>
            </g>
          </g>
        );
      })}
    </g>
  );
});

export const InfiniteHexBoard: React.FC<InfiniteHexBoardProps> = ({
  boardHexes,
  discoveredHexKeys,
  isMasterView,
  isBlindMode,
  selectedMasterHexKey,
  effectsCatalog,
  effectStatuses,
  endSolventStatuses,
  placed,
  startSolventHex,
  openEndpoints,
  availableWavyVertices,
  isCircuitClosed,
  allowedStartParities,
  preview,
  previewEffects,
  interactiveDashedDraft,
  pan,
  zoom,
  onPanChange,
  onZoomChange,
  onHoverVertexChange,
  onClickBoard,
  onCycleStart,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [viewport, setViewport] = useState({ w: 1000, h: 620 });
  const lastHoverKeyRef = useRef<string | null>(null);
  const rafPanRef = useRef<number | null>(null);
  const pendingPanRef = useRef<{ x: number; y: number } | null>(null);

  React.useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const update = () => {
      const rect = el.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        setViewport({ w: rect.width, h: rect.height });
      }
    };
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  React.useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const rect = el.getBoundingClientRect();
      const cx = e.clientX - rect.left - rect.width / 2;
      const cy = e.clientY - rect.top - rect.height / 2;
      const factor = e.deltaY < 0 ? 1.1 : 0.9;
      onZoomChange(zoom * factor, { dx: cx, dy: cy });
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [zoom, onZoomChange]);

  React.useEffect(() => {
    return () => {
      if (rafPanRef.current !== null) cancelAnimationFrame(rafPanRef.current);
    };
  }, []);

  const vbWidth = viewport.w / zoom;
  const vbHeight = viewport.h / zoom;
  const vbMinX = -pan.x - vbWidth / 2;
  const vbMinY = -pan.y - vbHeight / 2;

  // Quantize culling bounds so panning doesn't re-reconcile hundreds of SVG nodes on every pixel
  const quantX = Math.round(pan.x / 180) * 180;
  const quantY = Math.round(pan.y / 160) * 160;
  const quantZoom = Math.max(0.4, Math.round(zoom * 8) / 8);

  const visibleHexes = useMemo(() => {
    const qW = viewport.w / quantZoom;
    const qH = viewport.h / quantZoom;
    const qMinX = -quantX - qW / 2;
    const qMinY = -quantY - qH / 2;
    const margin = HEX_RADIUS * 5.8;
    const x0 = qMinX - margin;
    const x1 = qMinX + qW + margin;
    const y0 = qMinY - margin;
    const y1 = qMinY + qH + margin;

    const minQ = Math.floor(y0 / (HEX_RADIUS * 1.5)) - 1;
    const maxQ = Math.ceil(y1 / (HEX_RADIUS * 1.5)) + 1;

    const cells: HexCell[] = [];
    for (let q = minQ; q <= maxQ; q++) {
      const unitOldYMin = -x1 / ((HEX_RADIUS * SQRT3) / 2);
      const unitOldYMax = -x0 / ((HEX_RADIUS * SQRT3) / 2);
      const minR = Math.floor((unitOldYMin - q) / 2) - 1;
      const maxR = Math.ceil((unitOldYMax - q) / 2) + 1;
      for (let r = minR; r <= maxR; r++) {
        cells.push(buildHexCell(q, r, boardHexes));
      }
    }
    return cells;
  }, [quantX, quantY, quantZoom, viewport.w, viewport.h, boardHexes]);

  const visibleEdges = useMemo(() => {
    const map = new Map<string, { a: GridVertex; b: GridVertex }>();
    for (const hex of visibleHexes) {
      for (let i = 0; i < 6; i++) {
        const a = hex.vertices[i];
        const b = hex.vertices[(i + 1) % 6];
        const k = edgeKey(a, b);
        if (!map.has(k)) map.set(k, { a, b });
      }
    }
    return Array.from(map.entries());
  }, [visibleHexes]);

  const effectStatusByHex = useMemo(() => {
    const m = new Map<string, HexEffectStatus>();
    for (const s of effectStatuses) m.set(s.hexKey, s);
    return m;
  }, [effectStatuses]);

  const solventStatusByHex = useMemo(() => {
    const m = new Map<string, HexSolventStatus>();
    for (const s of endSolventStatuses) m.set(s.hexKey, s);
    return m;
  }, [endSolventStatuses]);

  const previewEffectByHex = useMemo(() => {
    const m = new Map<string, HexEffectStatus>();
    if (previewEffects) {
      for (const s of previewEffects) m.set(s.hexKey, s);
    }
    return m;
  }, [previewEffects]);

  const dragRef = useRef<{
    pointerId: number;
    button: number;
    startClientX: number;
    startClientY: number;
    startPanX: number;
    startPanY: number;
    didPan: boolean;
  } | null>(null);

  const clientToWorld = (clientX: number, clientY: number): { wx: number; wy: number } => {
    const el = containerRef.current;
    if (!el) return { wx: 0, wy: 0 };
    const rect = el.getBoundingClientRect();
    const sx = clientX - rect.left - rect.width / 2;
    const sy = clientY - rect.top - rect.height / 2;
    return {
      wx: sx / zoom - pan.x,
      wy: sy / zoom - pan.y,
    };
  };

  const resolveSnapVertex = (wx: number, wy: number): GridVertex | null => {
    if (isMasterView) return null;
    if (placed.length === 0 && startSolventHex) {
      const solventSnap = findNearestVertexInCoords(
        wx,
        wy,
        startSolventHex.vertices,
        HEX_RADIUS * 0.95
      );
      if (solventSnap) return solventSnap.vertex;
    } else if (placed.length > 0) {
      const anchorCandidates: GridVertex[] = [...openEndpoints];
      for (const vKey of availableWavyVertices.keys()) {
        if (!anchorCandidates.some((c) => c.key === vKey)) {
          const [vxStr, vyStr] = vKey.split(',');
          anchorCandidates.push({ vx: Number(vxStr), vy: Number(vyStr), key: vKey });
        }
      }
      const nearAnchor = findNearestVertexInCoords(wx, wy, anchorCandidates, HEX_RADIUS * 1.25);
      if (nearAnchor) return nearAnchor.vertex;
    }
    return findNearestBoardVertex(wx, wy, HEX_RADIUS * 0.75, boardHexes);
  };

  const emitHoverVertex = (next: GridVertex | null) => {
    const nextKey = next?.key ?? null;
    if (nextKey === lastHoverKeyRef.current) return;
    lastHoverKeyRef.current = nextKey;
    onHoverVertexChange(next);
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 && e.button !== 1) return;
    if (e.button === 0 && (e.target as Element | null)?.closest('[data-dashed-pick]')) {
      return;
    }
    if (e.button === 1) e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    dragRef.current = {
      pointerId: e.pointerId,
      button: e.button,
      startClientX: e.clientX,
      startClientY: e.clientY,
      startPanX: pan.x,
      startPanY: pan.y,
      didPan: false,
    };
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const d = dragRef.current;
    if (d && d.pointerId === e.pointerId) {
      const dx = e.clientX - d.startClientX;
      const dy = e.clientY - d.startClientY;
      if (d.didPan || Math.hypot(dx, dy) > 5) {
        d.didPan = true;
        emitHoverVertex(null);
        pendingPanRef.current = {
          x: d.startPanX + dx / zoom,
          y: d.startPanY + dy / zoom,
        };
        if (rafPanRef.current === null) {
          rafPanRef.current = requestAnimationFrame(() => {
            rafPanRef.current = null;
            if (pendingPanRef.current) {
              onPanChange(pendingPanRef.current);
            }
          });
        }
        return;
      }
    }
    if (interactiveDashedDraft) {
      emitHoverVertex(null);
      return;
    }
    const { wx, wy } = clientToWorld(e.clientX, e.clientY);
    emitHoverVertex(resolveSnapVertex(wx, wy));
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    const d = dragRef.current;
    if (!d || d.pointerId !== e.pointerId) return;
    dragRef.current = null;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }

    if (!d.didPan && d.button === 0) {
      if (interactiveDashedDraft) return;
      const { wx, wy } = clientToWorld(e.clientX, e.clientY);
      const axial = pixelToAxial(wx, wy, HEX_RADIUS);
      const clickedHex = buildHexCell(axial.q, axial.r, boardHexes);
      const v = resolveSnapVertex(wx, wy);
      onClickBoard(v, clickedHex);
    }
  };

  const availableWavyNodes = useMemo(() => {
    const nodes: GridVertex[] = [];
    for (const vKey of availableWavyVertices.keys()) {
      const [vxStr, vyStr] = vKey.split(',');
      nodes.push({ vx: Number(vxStr), vy: Number(vyStr), key: vKey });
    }
    return nodes;
  }, [availableWavyVertices]);

  const openEndpointKeys = useMemo(
    () => new Set(openEndpoints.map((ep) => ep.key)),
    [openEndpoints]
  );

  return (
    <div
      ref={containerRef}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onPointerCancel={handlePointerUp}
      onPointerLeave={() => emitHoverVertex(null)}
      onAuxClick={(e) => {
        if (e.button === 1) e.preventDefault();
      }}
      onContextMenu={(e) => {
        if (!isMasterView && !interactiveDashedDraft && onCycleStart) {
          e.preventDefault();
          onCycleStart();
        }
      }}
      style={{
        background:
          'radial-gradient(circle at 50% 45%, #1A1510 0%, #0E0C0A 72%, #090806 100%)',
      }}
      className="relative h-full w-full cursor-grab overflow-hidden touch-none select-none active:cursor-grabbing"
    >
      <svg
        width="100%"
        height="100%"
        viewBox={`${vbMinX.toFixed(1)} ${vbMinY.toFixed(1)} ${vbWidth.toFixed(1)} ${vbHeight.toFixed(1)}`}
        className="block h-full w-full"
        role="img"
        aria-label="Бесконечное алхимическое гексагональное поле"
      >
        {/* Subtle Hermetic Astrolabe Compass Watermark around (0,0) */}
        <g pointerEvents="none" opacity="0.22">
          <circle cx="0" cy="0" r="190" fill="none" stroke="#8C6730" strokeWidth="0.8" strokeDasharray="6 6" />
          <circle cx="0" cy="0" r="360" fill="none" stroke="#6E5126" strokeWidth="0.7" strokeDasharray="3 8" />
          <circle cx="0" cy="0" r="540" fill="none" stroke="#57401E" strokeWidth="0.6" />
        </g>

        {/* Layer 1: Visible Hexes */}
        <BoardHexesLayer
          visibleHexes={visibleHexes}
          discoveredHexKeys={discoveredHexKeys}
          isMasterView={isMasterView}
          isBlindMode={isBlindMode}
          selectedMasterHexKey={selectedMasterHexKey}
          startSolventHexKey={startSolventHex?.key ?? null}
          effectsCatalog={effectsCatalog}
          effectStatusByHex={effectStatusByHex}
          solventStatusByHex={solventStatusByHex}
          previewEffectByHex={previewEffectByHex}
          previewValid={Boolean(preview?.valid)}
        />

        {/* Layer 2: Brass/Sepia Grid lines */}
        <BoardGridEdgesLayer visibleEdges={visibleEdges} />

        {/* Layer 3: Placed Ingredient Paths */}
        {!isMasterView && (
          <PlacedChainsLayer placed={placed} openEndpointKeys={openEndpointKeys} />
        )}

        {/* Layer 3b: Hex Labels & Level Badges above borders and placed edges */}
        <BoardHexLabelsLayer
          visibleHexes={visibleHexes}
          discoveredHexKeys={discoveredHexKeys}
          isMasterView={isMasterView}
          isBlindMode={isBlindMode}
          startSolventHexKey={startSolventHex?.key ?? null}
          effectsCatalog={effectsCatalog}
          effectStatusByHex={effectStatusByHex}
          solventStatusByHex={solventStatusByHex}
        />

        {/* Layer 4: Starting Solvent 6 corners */}
        {!isMasterView && placed.length === 0 && startSolventHex && (
          <g pointerEvents="none">
            {startSolventHex.vertices.map((v) => {
              const pt = vertexToPixel(v, HEX_RADIUS);
              const parityMatches =
                !allowedStartParities ||
                allowedStartParities.length === 0 ||
                allowedStartParities.includes(getVertexParity(v.vx));
              return (
                <g key={v.key} transform={`translate(${pt.x}, ${pt.y})`}>
                  <circle
                    cx="0"
                    cy="0"
                    r={parityMatches ? 7.5 : 5}
                    fill="#0E171D"
                    stroke={parityMatches ? '#4DA6C9' : '#574A3A'}
                    strokeWidth={parityMatches ? 2.2 : 1.4}
                  />
                  {parityMatches && <circle cx="0" cy="0" r="2.8" fill="#4DA6C9" />}
                </g>
              );
            })}
          </g>
        )}

        {/* Layer 5: Open Entry Point Beacons (supports split branches + wavy jump nodes) */}
        {!isMasterView && placed.length > 0 && (
          <g pointerEvents="none">
            {availableWavyNodes.map((wv) => {
              const pt = vertexToPixel(wv, HEX_RADIUS);
              return (
                <g key={`wavy_${wv.key}`} transform={`translate(${pt.x}, ${pt.y})`}>
                  <circle
                    cx="0"
                    cy="0"
                    r="11"
                    fill="none"
                    stroke="#2DD4BF"
                    strokeOpacity="0.65"
                    strokeWidth="1.5"
                    strokeDasharray="3 2"
                  />
                  <circle cx="0" cy="0" r="5" fill="#0B1E1C" stroke="#2DD4BF" strokeWidth="1.8" />
                </g>
              );
            })}

            {openEndpoints.map((ep) => {
              const pt = vertexToPixel(ep, HEX_RADIUS);
              return (
                <g key={`ep_${ep.key}`} transform={`translate(${pt.x}, ${pt.y})`}>
                  {isCircuitClosed ? (
                    <>
                      <circle cx="0" cy="0" r="11" fill="#17130F" stroke="#F59E0B" strokeWidth="2.2" />
                      <polygon points="0,-5 5,0 0,5 -5,0" fill="#F59E0B" />
                    </>
                  ) : (
                    <>
                      <circle
                        cx="0"
                        cy="0"
                        r="13"
                        fill="none"
                        stroke="#D9A441"
                        strokeOpacity="0.55"
                        strokeWidth="1.5"
                        strokeDasharray="3 3"
                      />
                      <circle cx="0" cy="0" r="7.5" fill="#17130F" stroke="#F5E6C4" strokeWidth="2.2" />
                      <polygon points="0,-4 4,0 0,4 -4,0" fill="#D9A441" />
                    </>
                  )}
                </g>
              );
            })}
          </g>
        )}

        {/* Layer 6: Live Placement Preview */}
        {!isMasterView && !interactiveDashedDraft && preview && (
          <g pointerEvents="none">
            {(() => {
              const strokeColor = preview.valid ? '#3A9B78' : '#C94A5A';
              const startPt = vertexToPixel(preview.startVertex, HEX_RADIUS);
              const startDir = computeAnchorDirection(
                preview.startVertex,
                false,
                preview.segments,
                preview.benzeneRings,
                HEX_RADIUS
              );
              const startChev = chevronPathD(startPt, startDir, HEX_RADIUS);

              return (
                <>
                  {renderPatternGeometry(preview.segments, preview.benzeneRings, strokeColor, {
                    isPreview: true,
                    previewValid: preview.valid,
                  })}
                  <path
                    d={startChev}
                    fill="none"
                    stroke="#0A0806"
                    strokeWidth="6"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                  <path
                    d={startChev}
                    fill="none"
                    stroke="#F5E6C4"
                    strokeWidth="3"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                  {preview.inactiveStartVertices?.map((sv) => {
                    const sPt = vertexToPixel(sv, HEX_RADIUS);
                    const sDir = computeAnchorDirection(
                      sv,
                      false,
                      preview.segments,
                      preview.benzeneRings,
                      HEX_RADIUS
                    );
                    const sChev = chevronPathD(sPt, sDir, HEX_RADIUS);
                    return (
                      <g key={`alt_start_${sv.key}`} opacity="0.58">
                        <path
                          d={sChev}
                          fill="none"
                          stroke="#0A0806"
                          strokeWidth="4.6"
                          strokeLinecap="round"
                          strokeLinejoin="round"
                        />
                        <path
                          d={sChev}
                          fill="none"
                          stroke="#D9A441"
                          strokeWidth="2.2"
                          strokeDasharray="3 2"
                          strokeLinecap="round"
                          strokeLinejoin="round"
                        />
                      </g>
                    );
                  })}
                  {preview.finishVertices.map((fv) => {
                    const endPt = vertexToPixel(fv, HEX_RADIUS);
                    const fDir = computeAnchorDirection(
                      fv,
                      true,
                      preview.segments,
                      preview.benzeneRings,
                      HEX_RADIUS
                    );
                    const fChev = chevronPathD(endPt, fDir, HEX_RADIUS);
                    return (
                      <g key={fv.key}>
                        <path
                          d={fChev}
                          fill="none"
                          stroke="#0A0806"
                          strokeWidth="6"
                          strokeLinecap="round"
                          strokeLinejoin="round"
                        />
                        <path
                          d={fChev}
                          fill="none"
                          stroke={strokeColor}
                          strokeWidth="3"
                          strokeLinecap="round"
                          strokeLinejoin="round"
                        />
                      </g>
                    );
                  })}
                </>
              );
            })()}
          </g>
        )}

        {/* Layer 7: Interactive Dashed Selection Overlay */}
        {!isMasterView && interactiveDashedDraft && (
          <g>
            {(() => {
              const {
                shiftedPattern,
                anchorVertex,
                selectedDashedIds,
                conflictingIds,
                valid,
                color,
                onToggleDashedId,
              } = interactiveDashedDraft;

              const dashedSegs = shiftedPattern.segments.filter((s) => Boolean(s.dashed));
              const dashedRings = shiftedPattern.benzeneRings.filter((b) => Boolean(b.dashed));

              const activeSegs = shiftedPattern.segments.filter(
                (s) => !s.dashed || selectedDashedIds.has(s.id)
              );
              const activeRings = shiftedPattern.benzeneRings.filter(
                (b) => !b.dashed || selectedDashedIds.has(b.id)
              );
              const prunedActive = pruneConnectedRoute(anchorVertex.key, activeSegs, activeRings);
              const visibleSolidSegs = prunedActive.segments.filter((s) => !s.dashed);
              const visibleSolidRings = prunedActive.benzeneRings.filter((b) => !b.dashed);

              const startPt = vertexToPixel(anchorVertex, HEX_RADIUS);
              const startDir = computeAnchorDirection(
                anchorVertex,
                false,
                prunedActive.segments.length > 0 ? prunedActive.segments : shiftedPattern.segments,
                prunedActive.benzeneRings.length > 0 ? prunedActive.benzeneRings : shiftedPattern.benzeneRings,
                HEX_RADIUS
              );
              const startChev = chevronPathD(startPt, startDir, HEX_RADIUS);

              return (
                <>
                  {/* Connected solid base geometry (disconnected wavy/other pieces are pruned) */}
                  <g pointerEvents="none">
                    {renderPatternGeometry(visibleSolidSegs, visibleSolidRings, color, {
                      isPreview: true,
                      previewValid: true,
                    })}
                  </g>

                  {/* Clickable dashed benzene rings */}
                  {dashedRings.map((ring) => {
                    const cell = buildHexCell(ring.q, ring.r);
                    const pts = cell.vertices
                      .map((v) => {
                        const p = vertexToPixel(v, HEX_RADIUS);
                        return `${p.x.toFixed(1)},${p.y.toFixed(1)}`;
                      })
                      .join(' ');
                    const picked = selectedDashedIds.has(ring.id);
                    const isConflicting = conflictingIds.has(ring.id) && !picked;
                    const strokeCol = isConflicting
                      ? '#C94A5A'
                      : picked
                      ? valid
                        ? '#3A9B78'
                        : '#D9A441'
                      : '#D8CBB4';
                    const ringDash = picked ? '10 8' : '7 7';
                    return (
                      <g
                        key={ring.id}
                        data-dashed-pick="true"
                        onClick={(e) => {
                          e.stopPropagation();
                          onToggleDashedId(ring.id);
                        }}
                        className={isConflicting ? 'cursor-not-allowed' : 'cursor-pointer'}
                      >
                        <polygon
                          points={pts}
                          fill={strokeCol}
                          fillOpacity={isConflicting ? 0.04 : picked ? 0.16 : 0.05}
                          stroke="transparent"
                          strokeWidth="18"
                          strokeLinejoin="round"
                        />
                        <polygon
                          points={pts}
                          fill="none"
                          stroke="#0A0806"
                          strokeOpacity={isConflicting ? 0.4 : picked ? 0.92 : 0.65}
                          strokeWidth={picked ? '7.2' : '6.2'}
                          strokeDasharray={ringDash}
                          strokeLinecap="butt"
                          strokeLinejoin="miter"
                        />
                        <polygon
                          points={pts}
                          fill="none"
                          stroke={strokeCol}
                          strokeOpacity={isConflicting ? 0.45 : picked ? 1 : 0.85}
                          strokeWidth={picked ? '4.8' : '3.8'}
                          strokeDasharray={ringDash}
                          strokeLinecap="butt"
                          strokeLinejoin="miter"
                        />
                        <circle
                          cx={cell.cx}
                          cy={cell.cy}
                          r={HEX_RADIUS * 0.56}
                          fill="none"
                          stroke={strokeCol}
                          strokeOpacity={isConflicting ? 0.35 : picked ? 0.95 : 0.65}
                          strokeWidth={picked ? '2.4' : '1.8'}
                          strokeDasharray="6 5"
                          strokeLinecap="butt"
                        />
                      </g>
                    );
                  })}

                  {/* Clickable dashed segments */}
                  {dashedSegs.map((seg) => {
                    const p1 = vertexToPixel(seg.a, HEX_RADIUS);
                    const p2 = vertexToPixel(seg.b, HEX_RADIUS);
                    const picked = selectedDashedIds.has(seg.id);
                    const isConflicting = conflictingIds.has(seg.id) && !picked;
                    const strokeCol = isConflicting
                      ? '#C94A5A'
                      : picked
                      ? seg.kind === 'wavy'
                        ? '#2DD4BF'
                        : valid
                        ? '#3A9B78'
                        : '#D9A441'
                      : '#D8CBB4';

                    if (seg.kind === 'wavy') {
                      const d = wavyEdgePathD(p1, p2, 5.5, 3);
                      const wavyDash = picked ? '7 6' : '6 6';
                      return (
                        <g
                          key={seg.id}
                          data-dashed-pick="true"
                          onClick={(e) => {
                            e.stopPropagation();
                            onToggleDashedId(seg.id);
                          }}
                          className={isConflicting ? 'cursor-not-allowed' : 'cursor-pointer'}
                        >
                          <path d={d} fill="none" stroke="transparent" strokeWidth="20" strokeLinecap="round" />
                          <path
                            d={d}
                            fill="none"
                            stroke="#0A0806"
                            strokeOpacity={isConflicting ? 0.4 : picked ? 0.92 : 0.65}
                            strokeWidth="7"
                            strokeDasharray={wavyDash}
                            strokeLinecap="butt"
                          />
                          <path
                            d={d}
                            fill="none"
                            stroke={strokeCol}
                            strokeOpacity={isConflicting ? 0.45 : picked ? 1 : 0.85}
                            strokeWidth={picked ? '4.4' : '3.6'}
                            strokeDasharray={wavyDash}
                            strokeLinecap="butt"
                          />
                        </g>
                      );
                    }

                    const segDash = picked ? '10 8' : '7 7';
                    return (
                      <g
                        key={seg.id}
                        data-dashed-pick="true"
                        onClick={(e) => {
                          e.stopPropagation();
                          onToggleDashedId(seg.id);
                        }}
                        className={isConflicting ? 'cursor-not-allowed' : 'cursor-pointer'}
                      >
                        <line
                          x1={p1.x}
                          y1={p1.y}
                          x2={p2.x}
                          y2={p2.y}
                          stroke="transparent"
                          strokeWidth="20"
                          strokeLinecap="round"
                        />
                        <line
                          x1={p1.x}
                          y1={p1.y}
                          x2={p2.x}
                          y2={p2.y}
                          stroke="#0A0806"
                          strokeOpacity={isConflicting ? 0.4 : picked ? 0.92 : 0.65}
                          strokeWidth="7.4"
                          strokeDasharray={segDash}
                          strokeLinecap="butt"
                        />
                        <line
                          x1={p1.x}
                          y1={p1.y}
                          x2={p2.x}
                          y2={p2.y}
                          stroke={strokeCol}
                          strokeOpacity={isConflicting ? 0.45 : picked ? 1 : 0.85}
                          strokeWidth={picked ? '4.8' : '4'}
                          strokeDasharray={segDash}
                          strokeLinecap="butt"
                        />
                      </g>
                    );
                  })}

                  {/* Start & Finish Chevrons */}
                  <g pointerEvents="none">
                    <path
                      d={startChev}
                      fill="none"
                      stroke="#0A0806"
                      strokeWidth="6"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    />
                    <path
                      d={startChev}
                      fill="none"
                      stroke="#F5E6C4"
                      strokeWidth="3"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    />
                    {shiftedPattern.finishes
                      .filter((fv) => prunedActive.reachable.has(fv.key))
                      .map((fv) => {
                        const fp = vertexToPixel(fv, HEX_RADIUS);
                        const fDir = computeAnchorDirection(
                          fv,
                          true,
                          prunedActive.segments.length > 0 ? prunedActive.segments : shiftedPattern.segments,
                          prunedActive.benzeneRings.length > 0
                            ? prunedActive.benzeneRings
                            : shiftedPattern.benzeneRings,
                          HEX_RADIUS
                        );
                        const fChev = chevronPathD(fp, fDir, HEX_RADIUS);
                        return (
                          <g key={fv.key}>
                            <path
                              d={fChev}
                              fill="none"
                              stroke="#0A0806"
                              strokeWidth="6"
                              strokeLinecap="round"
                              strokeLinejoin="round"
                            />
                            <path
                              d={fChev}
                              fill="none"
                              stroke={valid ? '#3A9B78' : '#D9A441'}
                              strokeWidth="3"
                              strokeLinecap="round"
                              strokeLinejoin="round"
                            />
                          </g>
                        );
                      })}
                  </g>
                </>
              );
            })()}
          </g>
        )}
      </svg>

      {!isMasterView && !interactiveDashedDraft && preview && !preview.valid && preview.reasonText && (
        <div className="pointer-events-none absolute bottom-3 left-1/2 -translate-x-1/2 rounded-md border border-[#C94A5A]/50 bg-[#231416]/95 px-3.5 py-1.5 text-xs font-medium text-[#FBB6BE] shadow-lg">
          {preview.reasonText}
        </div>
      )}
    </div>
  );
};
