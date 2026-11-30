import { radius, type Brush, type InkSample, type Point, type Stroke } from './ink';
import { rectBetween, type BoardObject, type Rect, type Shape } from './notebook';

export type EraserMode = 'standard' | 'stroke';

const boundsCache = new WeakMap<BoardObject, Rect>();
const outlineCache = new WeakMap<Shape, Stroke[]>();

function distToSegment(point: Point, start: Point, end: Point) {
  const dx = end.x - start.x;
  const dy = end.y - start.y;
  const length = dx * dx + dy * dy;
  if (length === 0) return Math.hypot(point.x - start.x, point.y - start.y);
  const t = Math.min(1, Math.max(0, ((point.x - start.x) * dx + (point.y - start.y) * dy) / length));
  return Math.hypot(point.x - (start.x + t * dx), point.y - (start.y + t * dy));
}

function segmentsIntersect(a: Point, b: Point, c: Point, d: Point) {
  const cross = (p: Point, q: Point, r: Point) => (q.x - p.x) * (r.y - p.y) - (q.y - p.y) * (r.x - p.x);
  const ab = cross(c, d, a);
  const cd = cross(c, d, b);
  const ac = cross(a, b, c);
  const bd = cross(a, b, d);
  return ((ab > 0 && cd < 0) || (ab < 0 && cd > 0)) && ((ac > 0 && bd < 0) || (ac < 0 && bd > 0));
}

function segmentDistance(a: Point, b: Point, c: Point, d: Point) {
  if (segmentsIntersect(a, b, c, d)) return 0;
  return Math.min(distToSegment(a, c, d), distToSegment(b, c, d), distToSegment(c, a, b), distToSegment(d, a, b));
}

function misses(object: BoardObject, from: Point, to: Point, eraserRadius: number) {
  const box = boundsOf(object);
  const left = Math.min(from.x, to.x) - eraserRadius;
  const top = Math.min(from.y, to.y) - eraserRadius;
  const right = Math.max(from.x, to.x) + eraserRadius;
  const bottom = Math.max(from.y, to.y) + eraserRadius;
  return right < box.x || left > box.x + box.width || bottom < box.y || top > box.y + box.height;
}

function boundsOf(object: BoardObject): Rect {
  const cached = boundsCache.get(object);
  if (cached) return cached;
  const box = object.type === 'ink' ? inkBounds(object) : object.type === 'shape' ? shapeBounds(object)
    : { x: object.x, y: object.y, width: object.width, height: object.height };
  boundsCache.set(object, box);
  return box;
}

function inkBounds(stroke: Stroke): Rect {
  let left = Infinity;
  let top = Infinity;
  let right = -Infinity;
  let bottom = -Infinity;
  for (const sample of stroke.samples) {
    const reach = radius(sample, stroke.brush);
    left = Math.min(left, sample.x - reach);
    top = Math.min(top, sample.y - reach);
    right = Math.max(right, sample.x + reach);
    bottom = Math.max(bottom, sample.y + reach);
  }
  if (!stroke.samples.length) return { x: 0, y: 0, width: 0, height: 0 };
  return { x: left, y: top, width: right - left, height: bottom - top };
}

// Square, circle, and arrow-head geometry matches drawShape in render.ts.
function shapeRect(shape: Shape): Rect {
  const rect = rectBetween(shape.start, shape.end);
  if (shape.kind === 'Square' || shape.kind === 'Circle') {
    const side = Math.max(rect.width, rect.height);
    rect.x = shape.end.x < shape.start.x ? shape.start.x - side : shape.start.x;
    rect.y = shape.end.y < shape.start.y ? shape.start.y - side : shape.start.y;
    rect.width = rect.height = side;
  }
  return rect;
}

function shapeBounds(shape: Shape): Rect {
  const rect = shapeRect(shape);
  const pad = shape.width / 2 + Math.max(12, shape.width * 3);
  const left = Math.min(rect.x, shape.start.x, shape.end.x) - pad;
  const top = Math.min(rect.y, shape.start.y, shape.end.y) - pad;
  const right = Math.max(rect.x + rect.width, shape.start.x, shape.end.x) + pad;
  const bottom = Math.max(rect.y + rect.height, shape.start.y, shape.end.y) + pad;
  return { x: left, y: top, width: right - left, height: bottom - top };
}

function strokeBetween(start: Point, end: Point, brush: Brush): Stroke {
  return { type: 'ink', brush, samples: [{ ...start, pressure: 1 }, { ...end, pressure: 1 }] };
}

function ellipseStroke(rect: Rect, brush: Brush): Stroke {
  const rx = rect.width / 2;
  const ry = rect.height / 2;
  const cx = rect.x + rx;
  const cy = rect.y + ry;
  const circumference = Math.PI * (3 * (rx + ry) - Math.sqrt((3 * rx + ry) * (rx + 3 * ry)));
  const steps = Math.max(16, Math.ceil(circumference / 3));
  const samples: InkSample[] = [];
  for (let i = 0; i <= steps; i++) {
    const angle = (i / steps) * Math.PI * 2;
    samples.push({ x: cx + rx * Math.cos(angle), y: cy + ry * Math.sin(angle), pressure: 1 });
  }
  return { type: 'ink', brush, samples };
}

function rectStroke(rect: Rect, brush: Brush): Stroke {
  const corners = [
    { x: rect.x, y: rect.y },
    { x: rect.x + rect.width, y: rect.y },
    { x: rect.x + rect.width, y: rect.y + rect.height },
    { x: rect.x, y: rect.y + rect.height },
  ];
  return { type: 'ink', brush, samples: [...corners, corners[0]].map(point => ({ ...point, pressure: 1 })) };
}

function buildShapeStrokes(shape: Shape): Stroke[] {
  const rect = shapeRect(shape);
  const brush = { color: shape.color, width: shape.width, sensitivity: 1 };
  if (shape.kind === 'Line' || shape.kind === 'Arrow') {
    if (!rect.width && !rect.height) return [];
    const shaft = strokeBetween(shape.start, shape.end, brush);
    if (shape.kind === 'Line') return [shaft];
    const dx = shape.end.x - shape.start.x;
    const dy = shape.end.y - shape.start.y;
    const length = Math.hypot(dx, dy);
    const angle = Math.atan2(dy, dx);
    const tip = Math.min(Math.max(12, shape.width * 3), length * 0.45);
    const left = {
      x: shape.end.x - tip * Math.cos(angle - Math.PI / 6),
      y: shape.end.y - tip * Math.sin(angle - Math.PI / 6),
    };
    const right = {
      x: shape.end.x - tip * Math.cos(angle + Math.PI / 6),
      y: shape.end.y - tip * Math.sin(angle + Math.PI / 6),
    };
    return [shaft, strokeBetween(left, shape.end, brush), strokeBetween(right, shape.end, brush)];
  }
  if (!rect.width && !rect.height) return [];
  if (shape.kind === 'Circle' || shape.kind === 'Oval') {
    if (!rect.width || !rect.height) return [];
    return [ellipseStroke(rect, brush)];
  }
  return [rectStroke(rect, brush)];
}

function shapeStrokes(shape: Shape) {
  const cached = outlineCache.get(shape);
  if (cached) return cached;
  const strokes = buildShapeStrokes(shape);
  outlineCache.set(shape, strokes);
  return strokes;
}

function pointErased(sample: InkSample, brush: Brush, from: Point, to: Point, eraserRadius: number) {
  return distToSegment(sample, from, to) <= eraserRadius + radius(sample, brush);
}

function segmentTouched(start: InkSample, end: InkSample, brush: Brush, from: Point, to: Point, eraserRadius: number) {
  const reach = eraserRadius + Math.max(radius(start, brush), radius(end, brush));
  return segmentDistance(start, end, from, to) <= reach;
}

function strokeHits(stroke: Stroke, from: Point, to: Point, eraserRadius: number) {
  const { samples, brush } = stroke;
  if (samples.length === 1) return pointErased(samples[0], brush, from, to, eraserRadius);
  for (let i = 0; i < samples.length - 1; i++) {
    if (segmentTouched(samples[i], samples[i + 1], brush, from, to, eraserRadius)) return true;
  }
  return false;
}

function splitStroke(stroke: Stroke, from: Point, to: Point, eraserRadius: number): Stroke[] | null {
  const { samples, brush } = stroke;
  if (!samples.length) return null;
  if (samples.length === 1) return pointErased(samples[0], brush, from, to, eraserRadius) ? [] : null;

  const spacing = Math.max(eraserRadius / 2, 0.5);
  const kept: InkSample[][] = [];
  let run: InkSample[] = [];
  let removed = false;
  const push = (sample: InkSample, erased: boolean) => {
    if (erased) {
      removed = true;
      if (run.length >= 2) kept.push(run);
      run = [];
      return;
    }
    const last = run[run.length - 1];
    if (!last || last.x !== sample.x || last.y !== sample.y) run.push(sample);
  };

  for (let i = 0; i < samples.length - 1; i++) {
    const start = samples[i];
    const end = samples[i + 1];
    const length = Math.hypot(end.x - start.x, end.y - start.y);
    if (!segmentTouched(start, end, brush, from, to, eraserRadius)) {
      push(start, false);
      push(end, false);
      continue;
    }
    const steps = Math.max(1, Math.ceil(length / spacing));
    for (let step = 0; step <= steps; step++) {
      const t = step / steps;
      const sample = {
        x: start.x + (end.x - start.x) * t,
        y: start.y + (end.y - start.y) * t,
        pressure: start.pressure + (end.pressure - start.pressure) * t,
      };
      push(sample, pointErased(sample, brush, from, to, eraserRadius));
    }
  }
  if (run.length >= 2) kept.push(run);
  if (!removed) return null;
  return kept.map(part => ({ type: 'ink', brush, samples: part }));
}

function eraseOne(object: BoardObject, from: Point, to: Point, eraserRadius: number, mode: EraserMode): BoardObject[] | null {
  if (object.type === 'picture' || misses(object, from, to, eraserRadius)) return null;
  if (object.type === 'ink') {
    if (mode === 'stroke') return strokeHits(object, from, to, eraserRadius) ? [] : null;
    const parts = splitStroke(object, from, to, eraserRadius);
    return parts;
  }
  const strokes = shapeStrokes(object);
  if (!strokes.some(stroke => strokeHits(stroke, from, to, eraserRadius))) return null;
  if (mode === 'stroke') return [];
  return strokes.flatMap(stroke => splitStroke(stroke, from, to, eraserRadius) ?? [stroke]);
}

export function eraseObjects(objects: BoardObject[], from: Point, to: Point, eraserRadius: number, mode: EraserMode): BoardObject[] {
  if (!(eraserRadius > 0)) return objects;
  let changed = false;
  const next: BoardObject[] = [];
  for (const object of objects) {
    const result = eraseOne(object, from, to, eraserRadius, mode);
    if (!result) next.push(object);
    else {
      changed = true;
      next.push(...result);
    }
  }
  return changed ? next : objects;
}
