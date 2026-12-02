import type {
  BoardHexEntry,
  CustomEffectDefinition,
  Direction,
  GridVertex,
  HexCell,
  HexEffectStatus,
  HexSolventStatus,
  IngredientDefinition,
  IngredientPattern,
  PatternBenzeneRing,
  PatternSegment,
  PlacedIngredient,
  PlacementPreview,
  PrepState,
  PrepType,
} from '../types/alchemy.ts';

export const HEX_RADIUS = 54;
export const SQRT3 = Math.sqrt(3);

export const DIR_VECTORS: ReadonlyArray<{ dx: number; dy: number }> = [
  { dx: 2, dy: 0 }, // 0: East
  { dx: 1, dy: 1 }, // 1: South-East
  { dx: -1, dy: 1 }, // 2: South-West
  { dx: -2, dy: 0 }, // 3: West
  { dx: -1, dy: -1 }, // 4: North-West
  { dx: 1, dy: -1 }, // 5: North-East
];

const CORNER_OFFSETS = [
  { dx: 2, dy: 0 },
  { dx: 1, dy: 1 },
  { dx: -1, dy: 1 },
  { dx: -2, dy: 0 },
  { dx: -1, dy: -1 },
  { dx: 1, dy: -1 },
];

export function vertexKey(vx: number, vy: number): string {
  return `${vx},${vy}`;
}

export function makeVertex(vx: number, vy: number): GridVertex {
  return { vx, vy, key: vertexKey(vx, vy) };
}

export function edgeKey(a: GridVertex, b: GridVertex): string {
  return a.key < b.key ? `${a.key}|${b.key}` : `${b.key}|${a.key}`;
}

export function directionBetweenVertices(a: GridVertex, b: GridVertex): Direction | null {
  const dx = b.vx - a.vx;
  const dy = b.vy - a.vy;
  for (let d = 0; d < 6; d++) {
    if (DIR_VECTORS[d].dx === dx && DIR_VECTORS[d].dy === dy) {
      return d as Direction;
    }
  }
  return null;
}

export function vertexToPixel(
  v: { vx: number; vy: number },
  radius = HEX_RADIUS
): { x: number; y: number } {
  return {
    x: -v.vy * ((radius * SQRT3) / 2),
    y: v.vx * (radius / 2),
  };
}

export function wavyEdgePathD(
  p1: { x: number; y: number },
  p2: { x: number; y: number },
  amplitude = 4.2,
  waves = 3
): string {
  const dx = p2.x - p1.x;
  const dy = p2.y - p1.y;
  const len = Math.hypot(dx, dy) || 1;
  const nx = -dy / len;
  const ny = dx / len;

  const segments = waves * 2;
  let d = `M ${p1.x.toFixed(1)} ${p1.y.toFixed(1)}`;
  for (let i = 0; i < segments; i++) {
    const tMid = (i + 0.5) / segments;
    const tEnd = (i + 1) / segments;
    const sign = i % 2 === 0 ? 1 : -1;
    const cx = p1.x + dx * tMid + nx * amplitude * sign;
    const cy = p1.y + dy * tMid + ny * amplitude * sign;
    const ex = p1.x + dx * tEnd;
    const ey = p1.y + dy * tEnd;
    d += ` Q ${cx.toFixed(1)} ${cy.toFixed(1)} ${ex.toFixed(1)} ${ey.toFixed(1)}`;
  }
  return d;
}

export function hasDashedElements(pattern: IngredientPattern): boolean {
  return (
    pattern.segments.some((s) => Boolean(s.dashed)) ||
    pattern.benzeneRings.some((b) => Boolean(b.dashed))
  );
}

export function computeAnchorDirection(
  vertex: GridVertex,
  isFinish: boolean,
  segments: PatternSegment[],
  benzeneRings: PatternBenzeneRing[],
  radius = HEX_RADIUS
): { ux: number; uy: number } {
  const origin = vertexToPixel(vertex, radius);
  let sumX = 0;
  let sumY = 0;
  let count = 0;

  for (const s of segments) {
    if (s.a.key === vertex.key || s.b.key === vertex.key) {
      const other = s.a.key === vertex.key ? s.b : s.a;
      const op = vertexToPixel(other, radius);
      const dx = isFinish ? origin.x - op.x : op.x - origin.x;
      const dy = isFinish ? origin.y - op.y : op.y - origin.y;
      const len = Math.hypot(dx, dy);
      if (len > 0.001) {
        sumX += dx / len;
        sumY += dy / len;
        count++;
      }
    }
  }

  if (count === 0) {
    for (const r of benzeneRings) {
      const cell = buildHexCell(r.q, r.r);
      if (cell.vertices.some((v) => v.key === vertex.key)) {
        const center = vertexToPixel({ vx: 3 * r.q, vy: r.q + 2 * r.r }, radius);
        const dx = isFinish ? origin.x - center.x : center.x - origin.x;
        const dy = isFinish ? origin.y - center.y : center.y - origin.y;
        const len = Math.hypot(dx, dy);
        if (len > 0.001) {
          sumX += dx / len;
          sumY += dy / len;
          count++;
        }
      }
    }
  }

  if (count === 0) {
    return { ux: 1, uy: 0 };
  }
  const mag = Math.hypot(sumX, sumY);
  if (mag < 0.001) {
    return { ux: 1, uy: 0 };
  }
  return { ux: sumX / mag, uy: sumY / mag };
}

export function chevronPathD(
  pt: { x: number; y: number },
  dir: { ux: number; uy: number },
  radius = HEX_RADIUS
): string {
  // Each arm of the chevron ("галочка") equals 1/3 of a hex edge length (radius / 3)
  const arm = Math.max(4, radius / 3);
  const nx = -dir.uy;
  const ny = dir.ux;
  // Angle ~42 deg sweep back: cos ~ 0.74, sin ~ 0.67 => sqrt(0.74^2 + 0.67^2) = 1.0
  const back = arm * 0.74;
  const side = arm * 0.67;
  const tipX = pt.x + dir.ux * (arm * 0.25);
  const tipY = pt.y + dir.uy * (arm * 0.25);
  const w1x = tipX - dir.ux * back + nx * side;
  const w1y = tipY - dir.uy * back + ny * side;
  const w2x = tipX - dir.ux * back - nx * side;
  const w2y = tipY - dir.uy * back - ny * side;
  return `M ${w1x.toFixed(1)} ${w1y.toFixed(1)} L ${tipX.toFixed(1)} ${tipY.toFixed(1)} L ${w2x.toFixed(1)} ${w2y.toFixed(1)}`;
}

export function pixelToAxial(px: number, py: number, radius = HEX_RADIUS): { q: number; r: number } {
  const oldX = py;
  const oldY = -px;
  const qf = ((2 / 3) * oldX) / radius;
  const rf = ((-1 / 3) * oldX + (SQRT3 / 3) * oldY) / radius;
  const xf = qf;
  const zf = rf;
  const yf = -xf - zf;

  let rx = Math.round(xf);
  let ry = Math.round(yf);
  let rz = Math.round(zf);

  const xDiff = Math.abs(rx - xf);
  const yDiff = Math.abs(ry - yf);
  const zDiff = Math.abs(rz - zf);

  if (xDiff > yDiff && xDiff > zDiff) {
    rx = -ry - rz;
  } else if (yDiff > zDiff) {
    ry = -rx - rz;
  } else {
    rz = -rx - ry;
  }

  return { q: rx, r: rz };
}

export function getVertexParity(vx: number): 0 | 1 {
  const mod = ((vx % 3) + 3) % 3;
  return mod === 2 ? 0 : 1;
}

export function buildHexCell(
  q: number,
  r: number,
  boardHexes?: Record<string, BoardHexEntry>
): HexCell {
  const cxUnit = 3 * q;
  const cyUnit = q + 2 * r;
  const centerPx = vertexToPixel({ vx: cxUnit, vy: cyUnit });

  const vertices: GridVertex[] = CORNER_OFFSETS.map((off) =>
    makeVertex(cxUnit + off.dx, cyUnit + off.dy)
  );
  const edgeKeys: string[] = [];
  for (let i = 0; i < 6; i++) {
    edgeKeys.push(edgeKey(vertices[i], vertices[(i + 1) % 6]));
  }

  const key = `${q},${r}`;
  const entry = boardHexes ? boardHexes[key] : undefined;

  return {
    q,
    r,
    key,
    cx: centerPx.x,
    cy: centerPx.y,
    vertices,
    edgeKeys,
    entry,
  };
}

// Corner indices in CORNER_OFFSETS start at bottom (4) and wind clockwise:
// idx 0 -> 4 (bottom), idx 1 -> 5 (bottom-left), idx 2 -> 6 (top-left),
// idx 3 -> 1 (top), idx 4 -> 2 (top-right), idx 5 -> 3 (bottom-right)
const CLOCKWISE_CORNER_BY_IDX = [4, 5, 6, 1, 2, 3];

export function getHexCornerNumber(
  hexKey: string,
  vertex: GridVertex | undefined | null
): number | null {
  if (!hexKey || !vertex) return null;
  const parts = hexKey.split(',');
  if (parts.length !== 2) return null;
  const q = Number(parts[0]);
  const r = Number(parts[1]);
  if (!Number.isFinite(q) || !Number.isFinite(r)) return null;
  const cell = buildHexCell(q, r);
  const idx = cell.vertices.findIndex((v) => v.key === vertex.key);
  if (idx < 0) return null;
  return CLOCKWISE_CORNER_BY_IDX[idx] ?? null;
}

export function getDefaultPrepState(): PrepState {
  return {
    mortarTrim: null,
    dry: false,
    ether: false,
    order: [],
  };
}

export function canTogglePrep(
  prep: PrepState,
  target: PrepType
): { allowed: boolean; reason?: string } {
  if (target === 'mortar') {
    if (prep.mortarTrim !== null) return { allowed: true };
    if (prep.ether) {
      return { allowed: false, reason: 'Нельзя перемолоть дистиллят' };
    }
    return { allowed: true };
  }
  if (target === 'dry') {
    if (prep.dry) return { allowed: true };
    if (prep.ether) {
      return { allowed: false, reason: 'Нельзя высушить дистиллят' };
    }
    return { allowed: true };
  }
  if (target === 'ether') {
    if (prep.ether) return { allowed: true };
    if (prep.dry) {
      return { allowed: false, reason: 'Нельзя получить дистиллят из сушёного' };
    }
    return { allowed: true };
  }
  return { allowed: true };
}

export function traceFixedDirections(
  startVertex: GridVertex,
  dirs: Direction[]
): { vertices: GridVertex[]; edgeKeys: string[] } {
  const vertices: GridVertex[] = [startVertex];
  const edgeKeys: string[] = [];

  let current = startVertex;
  for (const d of dirs) {
    const vec = DIR_VECTORS[d];
    const next = makeVertex(current.vx + vec.dx, current.vy + vec.dy);
    vertices.push(next);
    edgeKeys.push(edgeKey(current, next));
    current = next;
  }

  return { vertices, edgeKeys };
}

export function patternFromDirs(dirs: Direction[]): IngredientPattern {
  const origin = makeVertex(2, 0);
  const { vertices } = traceFixedDirections(origin, dirs);
  const segments: PatternSegment[] = [];
  for (let i = 0; i < vertices.length - 1; i++) {
    segments.push({
      id: `s_${i}`,
      a: vertices[i],
      b: vertices[i + 1],
      kind: 'normal',
      dashed: false,
      isHexEdge: true,
    });
  }
  return {
    segments,
    benzeneRings: [],
    starts: [vertices[0]],
    finishes: [vertices[vertices.length - 1]],
  };
}

export function getIngredientPattern(ing: IngredientDefinition): IngredientPattern {
  if (ing.pattern && (ing.pattern.segments.length > 0 || ing.pattern.benzeneRings.length > 0)) {
    return ing.pattern;
  }
  if (ing.dirs && ing.dirs.length > 0) {
    return patternFromDirs(ing.dirs);
  }
  return patternFromDirs([0, 1]);
}

function mirrorVertexH(v: GridVertex): GridVertex {
  return makeVertex(v.vx, -v.vy);
}

function mirrorHexH(q: number, r: number): { q: number; r: number } {
  return { q, r: -q - r };
}

function trimEndpointInPattern(
  pattern: IngredientPattern,
  fromStart: boolean
): IngredientPattern {
  if (pattern.segments.length <= 1) return pattern;
  let segments = [...pattern.segments];
  const anchors = fromStart ? [...pattern.starts] : [...pattern.finishes];
  const nextAnchors: GridVertex[] = [];

  for (const anchor of anchors) {
    const incident = segments.filter((s) => s.a.key === anchor.key || s.b.key === anchor.key);
    if (incident.length === 1 && segments.length > 1) {
      const seg = incident[0];
      const other = seg.a.key === anchor.key ? seg.b : seg.a;
      segments = segments.filter((s) => s.id !== seg.id);
      nextAnchors.push(other);
    } else {
      nextAnchors.push(anchor);
    }
  }

  const seenKeys = new Set<string>();
  const dedupedAnchors = nextAnchors.filter((a) => {
    if (seenKeys.has(a.key)) return false;
    seenKeys.add(a.key);
    return true;
  });

  return {
    ...pattern,
    segments,
    starts: fromStart ? dedupedAnchors : pattern.starts,
    finishes: fromStart ? pattern.finishes : dedupedAnchors,
  };
}

function findReachableVerticesMulti(
  startKeys: string[],
  segments: PatternSegment[],
  rings: PatternBenzeneRing[]
): Set<string> {
  const adj = new Map<string, string[]>();
  const link = (k1: string, k2: string) => {
    const a = adj.get(k1);
    if (a) a.push(k2);
    else adj.set(k1, [k2]);
  };
  for (const s of segments) {
    link(s.a.key, s.b.key);
    link(s.b.key, s.a.key);
  }
  for (const r of rings) {
    const cell = buildHexCell(r.q, r.r);
    for (let i = 0; i < 6; i++) {
      const va = cell.vertices[i].key;
      const vb = cell.vertices[(i + 1) % 6].key;
      link(va, vb);
      link(vb, va);
    }
  }

  const visited = new Set<string>(startKeys);
  const queue = [...startKeys];
  while (queue.length > 0) {
    const cur = queue.shift()!;
    const neighbors = adj.get(cur) ?? [];
    for (const n of neighbors) {
      if (!visited.has(n)) {
        visited.add(n);
        queue.push(n);
      }
    }
  }
  return visited;
}

export function findReachableVertices(
  startKey: string,
  segments: PatternSegment[],
  rings: PatternBenzeneRing[]
): Set<string> {
  return findReachableVerticesMulti([startKey], segments, rings);
}

export function pruneConnectedRoute(
  startKey: string,
  segments: PatternSegment[],
  benzeneRings: PatternBenzeneRing[]
): {
  reachable: Set<string>;
  segments: PatternSegment[];
  benzeneRings: PatternBenzeneRing[];
} {
  const reachable = findReachableVertices(startKey, segments, benzeneRings);
  return {
    reachable,
    segments: segments.filter((s) => reachable.has(s.a.key) && reachable.has(s.b.key)),
    benzeneRings: benzeneRings.filter((r) =>
      buildHexCell(r.q, r.r).vertices.some((v) => reachable.has(v.key))
    ),
  };
}

export function transformPattern(
  basePattern: IngredientPattern,
  prep: PrepState
): IngredientPattern {
  let current: IngredientPattern = {
    segments: basePattern.segments.map((s) => ({ ...s })),
    benzeneRings: basePattern.benzeneRings.map((b) => ({ ...b })),
    starts: basePattern.starts.map((v) => ({ ...v })),
    finishes: basePattern.finishes.map((v) => ({ ...v })),
    singleFinishChoice: basePattern.singleFinishChoice,
  };

  for (const step of prep.order) {
    if (step === 'mortar' && prep.mortarTrim) {
      current = trimEndpointInPattern(current, prep.mortarTrim === 'start');
    } else if (step === 'dry' && prep.dry) {
      current = {
        ...current,
        segments: current.segments.map((s) => ({
          ...s,
          a: mirrorVertexH(s.a),
          b: mirrorVertexH(s.b),
        })),
        benzeneRings: current.benzeneRings.map((b) => {
          const m = mirrorHexH(b.q, b.r);
          return { ...b, q: m.q, r: m.r };
        }),
        starts: current.starts.map(mirrorVertexH),
        finishes: current.finishes.map(mirrorVertexH),
      };
    } else if (step === 'ether' && prep.ether) {
      const prevStartsCount = current.starts.length;
      const nextStarts = current.finishes;
      const nextFinishes = current.starts;
      let nextSegments = current.segments;
      let nextRings = current.benzeneRings;
      let singleFinishChoice = current.singleFinishChoice;

      if (prevStartsCount >= 2) {
        const startKeys = nextStarts.map((v) => v.key);
        const baselineReachable = findReachableVerticesMulti(startKeys, nextSegments, nextRings);
        const reachableFinishes = nextFinishes.filter((f) => baselineReachable.has(f.key));

        if (reachableFinishes.length >= 2) {
          singleFinishChoice = true;
          let markedCount = 0;

          nextSegments = nextSegments.map((s) => {
            const withoutS = nextSegments.filter((x) => x.id !== s.id);
            const rWithout = findReachableVerticesMulti(startKeys, withoutS, nextRings);
            const kept = reachableFinishes.filter((f) => rWithout.has(f.key)).length;
            const lost = reachableFinishes.length - kept;
            if (lost >= 1 && kept >= 1) {
              markedCount += 1;
              return { ...s, dashed: true };
            }
            return s;
          });

          nextRings = nextRings.map((r) => {
            const withoutR = nextRings.filter((x) => x.id !== r.id);
            const rWithout = findReachableVerticesMulti(startKeys, nextSegments, withoutR);
            const kept = reachableFinishes.filter((f) => rWithout.has(f.key)).length;
            const lost = reachableFinishes.length - kept;
            if (lost >= 1 && kept >= 1) {
              markedCount += 1;
              return { ...r, dashed: true };
            }
            return r;
          });

          // Fallback for cyclic graphs where removing a single edge didn't disconnect finishes:
          // mark segments directly incident to finishes as dashed choice arms.
          if (markedCount === 0) {
            const finishSet = new Set(reachableFinishes.map((f) => f.key));
            nextSegments = nextSegments.map((s) =>
              finishSet.has(s.a.key) || finishSet.has(s.b.key) ? { ...s, dashed: true } : s
            );
          }
        }
      }

      current = {
        ...current,
        segments: nextSegments,
        benzeneRings: nextRings,
        starts: nextStarts,
        finishes: nextFinishes,
        singleFinishChoice,
      };
    }
  }

  return current;
}

export interface PatternRouteOption {
  segments: PatternSegment[];
  benzeneRings: PatternBenzeneRing[];
  startVertex: GridVertex;
  finishVertices: GridVertex[];
}

function getAllPatternVertices(
  segments: PatternSegment[],
  rings: PatternBenzeneRing[]
): Set<string> {
  const set = new Set<string>();
  for (const s of segments) {
    set.add(s.a.key);
    set.add(s.b.key);
  }
  for (const r of rings) {
    const cell = buildHexCell(r.q, r.r);
    for (const v of cell.vertices) set.add(v.key);
  }
  return set;
}

export function enumeratePatternRoutes(
  pattern: IngredientPattern,
  startIndex: number
): PatternRouteOption[] {
  const startVertex = pattern.starts[startIndex] ?? pattern.starts[0];
  if (!startVertex) return [];

  const solidSegs = pattern.segments.filter((s) => !s.dashed);
  const dashedSegs = pattern.segments.filter((s) => s.dashed);
  const solidRings = pattern.benzeneRings.filter((b) => !b.dashed);
  const dashedRings = pattern.benzeneRings.filter((b) => b.dashed);

  if (dashedSegs.length === 0 && dashedRings.length === 0) {
    const pruned = pruneConnectedRoute(startVertex.key, solidSegs, solidRings);
    const activeFinishes = pattern.finishes.filter((f) => pruned.reachable.has(f.key));
    return [
      {
        segments: pruned.segments,
        benzeneRings: pruned.benzeneRings,
        startVertex,
        finishVertices: activeFinishes.length > 0 ? activeFinishes : pattern.finishes,
      },
    ];
  }

  // With dashed segments/rings: enumerate valid connected subsets reaching >=1 finish
  const dashedCount = dashedSegs.length + dashedRings.length;
  if (dashedCount > 9) {
    // Fallback single combined route for very dense custom dashed drawings
    const pruned = pruneConnectedRoute(startVertex.key, pattern.segments, pattern.benzeneRings);
    const activeFinishes = pattern.finishes.filter((f) => pruned.reachable.has(f.key));
    return [
      {
        segments: pruned.segments,
        benzeneRings: pruned.benzeneRings,
        startVertex,
        finishVertices: activeFinishes.length > 0 ? activeFinishes : pattern.finishes,
      },
    ];
  }

  const finishKeys = new Set(pattern.finishes.map((f) => f.key));
  const rawOptions: Array<{
    segments: PatternSegment[];
    benzeneRings: PatternBenzeneRing[];
    finishVertices: GridVertex[];
    dashedUsed: number;
  }> = [];

  const maxMask = 1 << dashedCount;
  const seenKey = new Set<string>();

  for (let mask = 0; mask < maxMask; mask++) {
    const chosenDashedSegs: PatternSegment[] = [];
    const chosenDashedRings: PatternBenzeneRing[] = [];
    for (let i = 0; i < dashedSegs.length; i++) {
      if (mask & (1 << i)) chosenDashedSegs.push(dashedSegs[i]);
    }
    for (let j = 0; j < dashedRings.length; j++) {
      if (mask & (1 << (dashedSegs.length + j))) chosenDashedRings.push(dashedRings[j]);
    }

    const candSegs = [...solidSegs, ...chosenDashedSegs];
    const candRings = [...solidRings, ...chosenDashedRings];
    const pruned = pruneConnectedRoute(startVertex.key, candSegs, candRings);
    const reachable = pruned.reachable;

    // Every chosen dashed item must be reachable from startVertex
    let allChosenReachable = true;
    for (const ds of chosenDashedSegs) {
      if (!reachable.has(ds.a.key) || !reachable.has(ds.b.key)) {
        allChosenReachable = false;
        break;
      }
    }
    if (!allChosenReachable) continue;
    for (const dr of chosenDashedRings) {
      const cell = buildHexCell(dr.q, dr.r);
      if (!cell.vertices.some((v) => reachable.has(v.key))) {
        allChosenReachable = false;
        break;
      }
    }
    if (!allChosenReachable) continue;

    // Must reach at least one finish (and strictly 1 when singleFinishChoice is active from ether)
    const reachedFinishes = pattern.finishes.filter((f) => reachable.has(f.key));
    if (reachedFinishes.length === 0) continue;
    if (pattern.singleFinishChoice && reachedFinishes.length > 1) continue;

    // Reject dangling dead-end dashed normal/gap segments (except wavy side lines!)
    const vertDegree = new Map<string, number>();
    for (const s of pruned.segments) {
      vertDegree.set(s.a.key, (vertDegree.get(s.a.key) ?? 0) + 1);
      vertDegree.set(s.b.key, (vertDegree.get(s.b.key) ?? 0) + 1);
    }
    for (const r of pruned.benzeneRings) {
      const cell = buildHexCell(r.q, r.r);
      for (const v of cell.vertices) {
        vertDegree.set(v.key, (vertDegree.get(v.key) ?? 0) + 2);
      }
    }
    let hasDanglingDashed = false;
    for (const ds of chosenDashedSegs) {
      if (ds.kind === 'wavy') continue;
      for (const endV of [ds.a, ds.b]) {
        if (
          endV.key !== startVertex.key &&
          !finishKeys.has(endV.key) &&
          (vertDegree.get(endV.key) ?? 0) <= 1
        ) {
          hasDanglingDashed = true;
          break;
        }
      }
      if (hasDanglingDashed) break;
    }
    if (hasDanglingDashed) continue;

    const sig = `${chosenDashedSegs.map((s) => s.id).join(',')}|${chosenDashedRings.map((r) => r.id).join(',')}`;
    if (!seenKey.has(sig)) {
      seenKey.add(sig);
      rawOptions.push({
        segments: pruned.segments,
        benzeneRings: pruned.benzeneRings,
        finishVertices: reachedFinishes,
        dashedUsed: chosenDashedSegs.length + chosenDashedRings.length,
      });
    }
  }

  if (rawOptions.length === 0) {
    // Fallback to connected portion if no strict subset matched
    const pruned = pruneConnectedRoute(startVertex.key, pattern.segments, pattern.benzeneRings);
    return [
      {
        segments: pruned.segments,
        benzeneRings: pruned.benzeneRings,
        startVertex,
        finishVertices: pattern.finishes,
      },
    ];
  }

  // Prefer minimal routes (don't include redundant extra dashed cycles if fewer dashed items already reach same finishes)
  rawOptions.sort((a, b) => a.dashedUsed - b.dashedUsed);
  return rawOptions.map((o) => ({
    segments: o.segments,
    benzeneRings: o.benzeneRings,
    startVertex,
    finishVertices: o.finishVertices,
  }));
}

function findBlockedHexesForSegment(a: GridVertex, b: GridVertex): string[] {
  const pA = vertexToPixel(a, HEX_RADIUS);
  const pB = vertexToPixel(b, HEX_RADIUS);
  const blocked = new Set<string>();
  const samples = [0.18, 0.34, 0.5, 0.66, 0.82];
  for (const t of samples) {
    const px = pA.x + (pB.x - pA.x) * t;
    const py = pA.y + (pB.y - pA.y) * t;
    const axial = pixelToAxial(px, py, HEX_RADIUS);
    const center = vertexToPixel({ vx: 3 * axial.q, vy: axial.q + 2 * axial.r }, HEX_RADIUS);
    const dist = Math.hypot(px - center.x, py - center.y);
    if (dist < HEX_RADIUS * 0.82) {
      blocked.add(`${axial.q},${axial.r}`);
    }
  }
  return Array.from(blocked);
}

export function shiftRouteToAnchor(
  route: PatternRouteOption,
  anchorVertex: GridVertex
): {
  segments: PatternSegment[];
  benzeneRings: PatternBenzeneRing[];
  finishVertices: GridVertex[];
  vertices: GridVertex[];
  edgeKeys: string[];
  wavyEdgeKeys: string[];
  gapEdgeKeys: string[];
  blockedHexKeys: string[];
} {
  const dx = anchorVertex.vx - route.startVertex.vx;
  const dy = anchorVertex.vy - route.startVertex.vy;
  const dq = Math.round(dx / 3);
  const dr = Math.round((dy - dq) / 2);

  const shiftV = (v: GridVertex): GridVertex => makeVertex(v.vx + dx, v.vy + dy);

  const segments: PatternSegment[] = route.segments.map((s) => {
    const a = shiftV(s.a);
    const b = shiftV(s.b);
    return {
      ...s,
      a,
      b,
      isHexEdge: directionBetweenVertices(a, b) !== null,
    };
  });

  const benzeneRings: PatternBenzeneRing[] = route.benzeneRings.map((r) => ({
    ...r,
    q: r.q + dq,
    r: r.r + dr,
  }));

  const finishVertices = route.finishVertices.map(shiftV);

  const vertexMap = new Map<string, GridVertex>();
  const edgeSet = new Set<string>();
  const wavySet = new Set<string>();
  const gapSet = new Set<string>();
  const blockedSet = new Set<string>();

  for (const s of segments) {
    vertexMap.set(s.a.key, s.a);
    vertexMap.set(s.b.key, s.b);
    const ek = edgeKey(s.a, s.b);
    if (s.kind === 'gap') {
      gapSet.add(ek);
      continue;
    }
    if (s.kind === 'wavy') {
      wavySet.add(ek);
    }
    if (s.isHexEdge) {
      edgeSet.add(ek);
    } else {
      for (const hk of findBlockedHexesForSegment(s.a, s.b)) {
        blockedSet.add(hk);
      }
    }
  }

  for (const r of benzeneRings) {
    const cell = buildHexCell(r.q, r.r);
    for (const v of cell.vertices) vertexMap.set(v.key, v);
    for (const ek of cell.edgeKeys) edgeSet.add(ek);
  }

  return {
    segments,
    benzeneRings,
    finishVertices,
    vertices: Array.from(vertexMap.values()),
    edgeKeys: Array.from(edgeSet),
    wavyEdgeKeys: Array.from(wavySet),
    gapEdgeKeys: Array.from(gapSet),
    blockedHexKeys: Array.from(blockedSet),
  };
}

export function shiftPatternToAnchor(
  pattern: IngredientPattern,
  startIndex: number,
  anchorVertex: GridVertex
): IngredientPattern {
  const startVertex = pattern.starts[startIndex] ?? pattern.starts[0];
  if (!startVertex) return pattern;
  const dx = anchorVertex.vx - startVertex.vx;
  const dy = anchorVertex.vy - startVertex.vy;
  const dq = Math.round(dx / 3);
  const dr = Math.round((dy - dq) / 2);
  const shiftV = (v: GridVertex): GridVertex => makeVertex(v.vx + dx, v.vy + dy);

  return {
    segments: pattern.segments.map((s) => {
      const a = shiftV(s.a);
      const b = shiftV(s.b);
      return {
        ...s,
        a,
        b,
        isHexEdge: directionBetweenVertices(a, b) !== null,
      };
    }),
    benzeneRings: pattern.benzeneRings.map((r) => ({
      ...r,
      q: r.q + dq,
      r: r.r + dr,
    })),
    starts: pattern.starts.map(shiftV),
    finishes: pattern.finishes.map(shiftV),
    singleFinishChoice: pattern.singleFinishChoice,
  };
}

export interface WavyEdgeInfo {
  edgeKey: string;
  a: GridVertex;
  b: GridVertex;
  stepIndex: number;
}

export function computeChainState(
  placed: PlacedIngredient[],
  startSolventHex: HexCell | null
): {
  occupiedEdges: Set<string>;
  occupiedNonGapVertices: Set<string>;
  wavyEdges: WavyEdgeInfo[];
  usedWavyEdgeKeys: Set<string>;
  availableWavyVertices: Map<string, string>; // vertexKey -> wavyEdgeKey
  benzeneHexKeys: Set<string>;
  blockedHexKeys: Set<string>;
  openEndpoints: GridVertex[];
  currentEntry: GridVertex | null;
  usedSplitIngredient: boolean;
  isCircuitClosed: boolean;
  totalToxicity: number;
  touchedHexCoords: Map<string, { q: number; r: number }>;
} {
  const occupiedEdges = new Set<string>();
  const occupiedNonGapVertices = new Set<string>();
  const wavyEdges: WavyEdgeInfo[] = [];
  const usedWavyEdgeKeys = new Set<string>();
  const benzeneHexKeys = new Set<string>();
  const blockedHexKeys = new Set<string>();
  let totalToxicity = 0;
  let usedSplitIngredient = false;

  // Maintain open endpoints dynamically as steps are placed (with originating stepIndex)
  let openEndpoints: Array<{ vertex: GridVertex; stepIndex: number }> = [];

  for (const item of placed) {
    totalToxicity += item.toxicity;
    if (item.finishVertices.length >= 2) {
      usedSplitIngredient = true;
    }
    if (item.anchorFromWavyEdgeKey) {
      usedWavyEdgeKeys.add(item.anchorFromWavyEdgeKey);
    }

    for (const ek of item.edgeKeys) {
      occupiedEdges.add(ek);
    }
    for (const seg of item.segments) {
      if (seg.kind === 'wavy') {
        wavyEdges.push({
          edgeKey: edgeKey(seg.a, seg.b),
          a: seg.a,
          b: seg.b,
          stepIndex: item.stepIndex,
        });
      }
      if (seg.kind !== 'gap') {
        occupiedNonGapVertices.add(seg.a.key);
        occupiedNonGapVertices.add(seg.b.key);
      }
    }
    for (const ring of item.benzeneRings) {
      const hk = `${ring.q},${ring.r}`;
      benzeneHexKeys.add(hk);
      const cell = buildHexCell(ring.q, ring.r);
      for (const v of cell.vertices) occupiedNonGapVertices.add(v.key);
    }
    for (const hk of item.blockedHexKeys) {
      blockedHexKeys.add(hk);
    }

    const nextFinishes = item.finishVertices.map((vertex) => ({
      vertex,
      stepIndex: item.stepIndex,
    }));

    // Update open endpoints: replace the consumed endpoint with this step's finishVertices
    if (item.stepIndex === 0) {
      openEndpoints = nextFinishes;
    } else {
      const consumedKey = item.anchorFromEndpointKey ?? item.startVertex.key;
      const idx = openEndpoints.findIndex((o) => o.vertex.key === consumedKey);
      if (idx !== -1) {
        openEndpoints = [
          ...openEndpoints.slice(0, idx),
          ...nextFinishes,
          ...openEndpoints.slice(idx + 1),
        ];
      } else {
        openEndpoints = [...openEndpoints, ...nextFinishes];
      }
    }
  }

  // Deduplicate open endpoints
  const seenOpen = new Set<string>();
  const dedupedOpenEntries = openEndpoints.filter((o) => {
    if (seenOpen.has(o.vertex.key)) return false;
    seenOpen.add(o.vertex.key);
    return true;
  });
  const dedupedOpenVertices = dedupedOpenEntries.map((o) => o.vertex);

  // Wavy lines activate as start points ONLY if an open endpoint of ANOTHER step touches a wavy line in the chain
  const isOtherFinishOnWavy = wavyEdges.some((w) =>
    dedupedOpenEntries.some(
      (o) =>
        o.stepIndex !== w.stepIndex &&
        (o.vertex.key === w.a.key || o.vertex.key === w.b.key)
    )
  );

  // If another recipe step's finish enters any wavy line in the chain, any unused wavy edge activates as a start
  const availableWavyVertices = new Map<string, string>();
  if (isOtherFinishOnWavy) {
    for (const w of wavyEdges) {
      if (usedWavyEdgeKeys.has(w.edgeKey)) continue;
      availableWavyVertices.set(w.a.key, w.edgeKey);
      availableWavyVertices.set(w.b.key, w.edgeKey);
    }
  }

  const touchedHexCoords = new Map<string, { q: number; r: number }>();
  const sampleVertices: GridVertex[] = [];
  if (startSolventHex) sampleVertices.push(...startSolventHex.vertices);
  for (const item of placed) {
    sampleVertices.push(...item.vertices);
    for (const ring of item.benzeneRings) {
      touchedHexCoords.set(`${ring.q},${ring.r}`, { q: ring.q, r: ring.r });
    }
  }
  for (const v of sampleVertices) {
    const px = vertexToPixel(v);
    const approx = pixelToAxial(px.x, px.y);
    for (let dq = -1; dq <= 1; dq++) {
      for (let dr = -1; dr <= 1; dr++) {
        const q = approx.q + dq;
        const r = approx.r + dr;
        touchedHexCoords.set(`${q},${r}`, { q, r });
      }
    }
  }

  const currentEntry =
    dedupedOpenVertices.length > 0 ? dedupedOpenVertices[dedupedOpenVertices.length - 1] : null;
  const isCircuitClosed =
    placed.length > 0 && dedupedOpenVertices.length === 0 && availableWavyVertices.size === 0;

  return {
    occupiedEdges,
    occupiedNonGapVertices,
    wavyEdges,
    usedWavyEdgeKeys,
    availableWavyVertices,
    benzeneHexKeys,
    blockedHexKeys,
    openEndpoints: dedupedOpenVertices,
    currentEntry,
    usedSplitIngredient,
    isCircuitClosed,
    totalToxicity,
    touchedHexCoords,
  };
}

export function isMandatoryPrepSatisfied(ingredient: IngredientDefinition, prep: PrepState): boolean {
  if (!ingredient.mandatoryPrep) return true;
  if (ingredient.mandatoryPrep === 'mortar') return prep.mortarTrim !== null;
  if (ingredient.mandatoryPrep === 'dry') return prep.dry;
  if (ingredient.mandatoryPrep === 'ether') return prep.ether;
  return true;
}

export function validatePatternPlacement(
  ingredient: IngredientDefinition,
  prep: PrepState,
  anchorVertex: GridVertex,
  placed: PlacedIngredient[],
  startSolventHex: HexCell | null,
  chosenStartIndex = 0,
  chosenRouteIndex = 0,
  chosenDashedIds?: string[]
): PlacementPreview & {
  anchorFromEndpointKey?: string;
  anchorFromWavyEdgeKey?: string;
} {
  const basePattern = getIngredientPattern(ingredient);
  const transformed = transformPattern(basePattern, prep);
  const safeStartIdx =
    chosenStartIndex >= 0 && chosenStartIndex < transformed.starts.length ? chosenStartIndex : 0;

  let route: PatternRouteOption | null = null;
  let routeCount = 1;
  let explicitDashedError: string | null = null;

  if (chosenDashedIds !== undefined) {
    const startVertex = transformed.starts[safeStartIdx] ?? transformed.starts[0];
    if (startVertex) {
      const idSet = new Set(chosenDashedIds);
      const activeSegs = transformed.segments.filter((s) => !s.dashed || idSet.has(s.id));
      const activeRings = transformed.benzeneRings.filter((b) => !b.dashed || idSet.has(b.id));
      const pruned = pruneConnectedRoute(startVertex.key, activeSegs, activeRings);
      const reachable = pruned.reachable;

      const chosenSegs = activeSegs.filter((s) => s.dashed);
      const chosenRings = activeRings.filter((b) => b.dashed);
      const allChosenReachable =
        chosenSegs.every((s) => reachable.has(s.a.key) && reachable.has(s.b.key)) &&
        chosenRings.every((r) => buildHexCell(r.q, r.r).vertices.some((v) => reachable.has(v.key)));

      const reachedFinishes = transformed.finishes.filter((f) => reachable.has(f.key));

      if (!allChosenReachable) {
        explicitDashedError = 'Выбранные пунктиры не соединены со стартом';
      } else if (reachedFinishes.length === 0) {
        explicitDashedError = 'Пунктирная линия должна приходить хотя бы в один финиш';
      } else if (transformed.singleFinishChoice && reachedFinishes.length > 1) {
        explicitDashedError = 'При использовании эфира выберите только одну ветку финиша';
      }

      route = {
        segments: pruned.segments,
        benzeneRings: pruned.benzeneRings,
        startVertex,
        finishVertices: reachedFinishes.length > 0 ? reachedFinishes : transformed.finishes,
      };
    }
  } else {
    const routes = enumeratePatternRoutes(transformed, safeStartIdx);
    routeCount = routes.length;
    if (routes.length > 0) {
      const safeRouteIdx = ((chosenRouteIndex % routes.length) + routes.length) % routes.length;
      route = routes[safeRouteIdx];
    }
  }

  if (!route) {
    return {
      valid: false,
      reason: 'INVALID_ROUTE',
      reasonText: 'Некорректная схема ингредиента',
      segments: [],
      benzeneRings: [],
      vertices: [anchorVertex],
      edgeKeys: [],
      wavyEdgeKeys: [],
      gapEdgeKeys: [],
      blockedHexKeys: [],
      startVertex: anchorVertex,
      endVertex: anchorVertex,
      finishVertices: [],
      routeCount: 0,
      closesCircuit: false,
    };
  }

  const shifted = shiftRouteToAnchor(route, anchorVertex);
  const endVertex = shifted.finishVertices[0] ?? anchorVertex;

  const basePreview: PlacementPreview = {
    valid: false,
    segments: shifted.segments,
    benzeneRings: shifted.benzeneRings,
    vertices: shifted.vertices,
    edgeKeys: shifted.edgeKeys,
    wavyEdgeKeys: shifted.wavyEdgeKeys,
    gapEdgeKeys: shifted.gapEdgeKeys,
    blockedHexKeys: shifted.blockedHexKeys,
    startVertex: anchorVertex,
    endVertex,
    finishVertices: shifted.finishVertices,
    routeCount,
    closesCircuit: false,
  };

  if (explicitDashedError) {
    return {
      ...basePreview,
      reason: 'INVALID_ROUTE',
      reasonText: explicitDashedError,
    };
  }

  if (!startSolventHex) {
    return {
      ...basePreview,
      reason: 'NO_SOLVENT',
      reasonText: 'Сначала выберите стартовый растворитель на поле',
    };
  }

  if (!isMandatoryPrepSatisfied(ingredient, prep)) {
    const prepName =
      ingredient.mandatoryPrep === 'dry'
        ? 'Сушка'
        : ingredient.mandatoryPrep === 'mortar'
        ? 'Перемол'
        : 'Эфир';
    return {
      ...basePreview,
      reason: 'MISSING_MANDATORY_PREP',
      reasonText: `Требуется обязательная обработка: ${prepName}`,
    };
  }

  const chain = computeChainState(placed, startSolventHex);

  if (shifted.finishVertices.length >= 2 && chain.usedSplitIngredient) {
    return {
      ...basePreview,
      reason: 'SPLIT_LIMIT',
      reasonText: 'Ингредиент с двумя финишами можно использовать максимум 1 раз в зелье',
    };
  }

  if (chain.isCircuitClosed) {
    return {
      ...basePreview,
      reason: 'CIRCUIT_CLOSED',
      reasonText: 'Цепь замкнута — отмените ход или приготовьте зелье',
    };
  }

  let anchorFromEndpointKey: string | undefined;
  let anchorFromWavyEdgeKey: string | undefined;

  if (placed.length === 0) {
    const onSolventCorner = startSolventHex.vertices.some((v) => v.key === anchorVertex.key);
    if (!onSolventCorner) {
      return {
        ...basePreview,
        reason: 'NOT_ON_ENTRY',
        reasonText: 'Начните путь с любого угла выбранного растворителя',
      };
    }
  } else {
    const matchesOpen = chain.openEndpoints.some((v) => v.key === anchorVertex.key);
    const wavyKey = chain.availableWavyVertices.get(anchorVertex.key);
    if (matchesOpen) {
      anchorFromEndpointKey = anchorVertex.key;
    } else if (wavyKey) {
      anchorFromWavyEdgeKey = wavyKey;
      // Consume the open endpoint (from another step) that touched a wavy edge
      const wavyEdge = chain.wavyEdges.find((w) => {
        const ownerStep = placed[w.stepIndex];
        return chain.openEndpoints.some((o) => {
          const isSameStepOwnFinish = ownerStep?.finishVertices.some((fv) => fv.key === o.key);
          return !isSameStepOwnFinish && (o.key === w.a.key || o.key === w.b.key);
        });
      });
      if (wavyEdge) {
        const ownerStep = placed[wavyEdge.stepIndex];
        const openOnWavy = chain.openEndpoints.find((o) => {
          const isSameStepOwnFinish = ownerStep?.finishVertices.some((fv) => fv.key === o.key);
          return !isSameStepOwnFinish && (o.key === wavyEdge.a.key || o.key === wavyEdge.b.key);
        });
        anchorFromEndpointKey = openOnWavy?.key;
      }
    } else {
      return {
        ...basePreview,
        reason: 'NOT_ON_ENTRY',
        reasonText: 'Старт должен совпадать с финишем предыдущего ингредиента (или свободной волнистой линией)',
      };
    }
  }

  const requiredParity = getVertexParity(route.startVertex.vx);
  const anchorParity = getVertexParity(anchorVertex.vx);
  if (requiredParity !== anchorParity) {
    return {
      ...basePreview,
      reason: 'PARITY_MISMATCH',
      reasonText:
        placed.length === 0
          ? 'Угол не совпадает со стартом схемы — выберите другой угол растворителя'
          : 'Направление не стыкуется с узлом — примените сушку, перемол, эфир или выберите другой старт',
    };
  }

  // Edge overlap check (overlap ONLY happens when an edge lies directly on an occupied edge; gaps are exempt)
  for (const eKey of shifted.edgeKeys) {
    if (chain.occupiedEdges.has(eKey)) {
      return {
        ...basePreview,
        reason: 'EDGE_OVERLAP',
        reasonText: 'Нельзя накладывать грань одного ингредиента на грань другого',
      };
    }
  }

  const closesCircuit = shifted.finishVertices.every((fv) =>
    chain.occupiedNonGapVertices.has(fv.key)
  );

  return {
    ...basePreview,
    valid: true,
    closesCircuit,
    anchorFromEndpointKey,
    anchorFromWavyEdgeKey,
  };
}

export function getConflictingDashedIds(
  shiftedPattern: IngredientPattern,
  occupiedEdges: Set<string>
): Set<string> {
  const conflicting = new Set<string>();
  for (const s of shiftedPattern.segments) {
    if (!s.dashed || s.kind === 'gap' || !s.isHexEdge) continue;
    if (occupiedEdges.has(edgeKey(s.a, s.b))) {
      conflicting.add(s.id);
    }
  }
  for (const r of shiftedPattern.benzeneRings) {
    if (!r.dashed) continue;
    const cell = buildHexCell(r.q, r.r);
    if (cell.edgeKeys.some((ek) => occupiedEdges.has(ek))) {
      conflicting.add(r.id);
    }
  }
  return conflicting;
}

export function hasNonOverlappingDashedPath(
  transformed: IngredientPattern,
  startIndex: number,
  anchorVertex: GridVertex,
  occupiedEdges: Set<string>
): { ok: boolean; solidOverlaps: boolean } {
  const safeStart =
    startIndex >= 0 && startIndex < transformed.starts.length ? startIndex : 0;
  const shifted = shiftPatternToAnchor(transformed, safeStart, anchorVertex);

  // Check if any mandatory SOLID element overlaps occupiedEdges
  for (const s of shifted.segments) {
    if (s.dashed || s.kind === 'gap' || !s.isHexEdge) continue;
    if (occupiedEdges.has(edgeKey(s.a, s.b))) {
      return { ok: false, solidOverlaps: true };
    }
  }
  for (const r of shifted.benzeneRings) {
    if (r.dashed) continue;
    const cell = buildHexCell(r.q, r.r);
    if (cell.edgeKeys.some((ek) => occupiedEdges.has(ek))) {
      return { ok: false, solidOverlaps: true };
    }
  }

  // Filter out conflicting dashed items and verify reachability to >=1 finish
  const conflicting = getConflictingDashedIds(shifted, occupiedEdges);
  const allowedSegs = shifted.segments.filter((s) => !s.dashed || !conflicting.has(s.id));
  const allowedRings = shifted.benzeneRings.filter((r) => !r.dashed || !conflicting.has(r.id));
  const reachable = findReachableVertices(anchorVertex.key, allowedSegs, allowedRings);
  const reachesFinish = shifted.finishes.some((f) => reachable.has(f.key));

  return { ok: reachesFinish, solidOverlaps: false };
}

export function resolveBestStartIndex(
  ingredient: IngredientDefinition,
  prep: PrepState,
  anchorVertex: GridVertex,
  placed: PlacedIngredient[],
  startSolventHex: HexCell | null,
  preferredStartIndex = 0,
  chosenRouteIndex = 0
): number {
  const transformed = transformPattern(getIngredientPattern(ingredient), prep);
  const total = transformed.starts.length;
  if (total <= 1) return 0;

  const safePreferred =
    preferredStartIndex >= 0 && preferredStartIndex < total ? preferredStartIndex : 0;
  const order = [safePreferred];
  for (let i = 0; i < total; i++) {
    if (i !== safePreferred) order.push(i);
  }

  const chain = computeChainState(placed, startSolventHex);
  const isDashed = hasDashedElements(transformed);

  // 1. Prefer a start index where placement is fully valid
  for (const sIdx of order) {
    const direct = validatePatternPlacement(
      ingredient,
      prep,
      anchorVertex,
      placed,
      startSolventHex,
      sIdx,
      chosenRouteIndex
    );
    if (direct.valid) return sIdx;
    if (isDashed) {
      const preCheck = validatePatternPlacement(
        ingredient,
        prep,
        anchorVertex,
        placed,
        startSolventHex,
        sIdx,
        0,
        []
      );
      const anchorOk =
        preCheck.reason !== 'NO_SOLVENT' &&
        preCheck.reason !== 'MISSING_MANDATORY_PREP' &&
        preCheck.reason !== 'CIRCUIT_CLOSED' &&
        preCheck.reason !== 'NOT_ON_ENTRY' &&
        preCheck.reason !== 'PARITY_MISMATCH' &&
        preCheck.reason !== 'SPLIT_LIMIT';
      if (anchorOk && hasNonOverlappingDashedPath(transformed, sIdx, anchorVertex, chain.occupiedEdges).ok) {
        return sIdx;
      }
    }
  }

  // 2. Otherwise prefer a start index matching anchorVertex parity
  const anchorParity = getVertexParity(anchorVertex.vx);
  for (const sIdx of order) {
    if (getVertexParity(transformed.starts[sIdx].vx) === anchorParity) {
      return sIdx;
    }
  }

  return safePreferred;
}

export function evaluateActiveHexes(
  touchedHexCoords: Map<string, { q: number; r: number }>,
  boardHexes: Record<string, BoardHexEntry>,
  effectsCatalog: Record<string, CustomEffectDefinition>,
  occupiedEdges: Set<string>,
  openEndpoints: GridVertex[],
  startSolventHexKey: string | null,
  benzeneHexKeys: Set<string> = new Set(),
  blockedHexKeys: Set<string> = new Set()
): { effects: HexEffectStatus[]; endSolvents: HexSolventStatus[] } {
  const effects: HexEffectStatus[] = [];
  const endSolvents: HexSolventStatus[] = [];
  const endpointKeySet = new Set(openEndpoints.map((v) => v.key));

  for (const { q, r } of touchedHexCoords.values()) {
    const hex = buildHexCell(q, r, boardHexes);
    if (!hex.entry) continue;

    let count = 0;
    for (const eKey of hex.edgeKeys) {
      if (occupiedEdges.has(eKey)) count++;
    }
    const isEndpointOnHex = hex.vertices.some((v) => endpointKeySet.has(v.key));
    const isBenzeneCovered = benzeneHexKeys.has(hex.key);
    const isBlocked = blockedHexKeys.has(hex.key);

    if (hex.entry.kind === 'effect' && hex.entry.effectId) {
      const effectDef = effectsCatalog[hex.entry.effectId];
      if (!effectDef) continue;

      let level = 0;
      let potentialLevel = 0;
      if (!isBlocked) {
        potentialLevel = count >= 2 ? Math.min(5, count - 1) : isBenzeneCovered ? 1 : 0;
        if (isEndpointOnHex && count >= 2) {
          level = Math.min(5, count - 1);
        } else if (isBenzeneCovered) {
          // Rule: benzene ring applies covered effect at Level 1 only if a main effect is active
          level = 1;
        }
      }

      if (count > 0 || isEndpointOnHex || isBenzeneCovered || isBlocked) {
        effects.push({
          hexKey: hex.key,
          q,
          r,
          effect: effectDef,
          occupiedEdges: count,
          isEndpointOnHex,
          isBenzeneCovered,
          isBlocked,
          level,
          potentialLevel,
        });
      }
    }

    if (hex.entry.kind === 'solvent' && hex.key !== startSolventHexKey) {
      const level = !isBlocked && isEndpointOnHex && count >= 2 ? Math.min(5, count - 1) : 0;
      if (count > 0 || isEndpointOnHex) {
        endSolvents.push({
          hexKey: hex.key,
          q,
          r,
          name: hex.entry.solventName || 'Растворитель',
          toxicityCapacity: hex.entry.toxicityCapacity ?? 3,
          occupiedEdges: count,
          isEndpointOnHex,
          level,
        });
      }
    }
  }

  // Rule: Benzene ring only activates an effect if at least one main effect (endpoint + >=2 edges) is present
  const hasMainEffect = effects.some(
    (e) => !e.isBlocked && e.isEndpointOnHex && e.occupiedEdges >= 2
  );
  if (!hasMainEffect) {
    for (const e of effects) {
      e.level = 0;
    }
  }

  return { effects, endSolvents };
}

export function findNearestVertexInCoords(
  px: number,
  py: number,
  candidates: GridVertex[],
  maxDistPx: number
): { vertex: GridVertex; dist: number } | null {
  let best: GridVertex | null = null;
  let bestDist = Infinity;
  for (const v of candidates) {
    const pos = vertexToPixel(v);
    const d = Math.hypot(pos.x - px, pos.y - py);
    if (d < bestDist) {
      bestDist = d;
      best = v;
    }
  }
  return best && bestDist <= maxDistPx ? { vertex: best, dist: bestDist } : null;
}

export function findNearestBoardVertex(
  px: number,
  py: number,
  maxDistPx: number,
  boardHexes?: Record<string, BoardHexEntry>
): GridVertex | null {
  const approx = pixelToAxial(px, py);
  const candidates: GridVertex[] = [];
  const seen = new Set<string>();
  for (let dq = -1; dq <= 1; dq++) {
    for (let dr = -1; dr <= 1; dr++) {
      const cell = buildHexCell(approx.q + dq, approx.r + dr, boardHexes);
      for (const v of cell.vertices) {
        if (!seen.has(v.key)) {
          seen.add(v.key);
          candidates.push(v);
        }
      }
    }
  }
  return findNearestVertexInCoords(px, py, candidates, maxDistPx)?.vertex ?? null;
}
