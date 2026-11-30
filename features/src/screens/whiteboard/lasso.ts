import { PAGE_HEIGHT, PAGE_WIDTH, type Point } from './ink';
import { contains, rectBetween, type BoardObject, type Rect, type Shape } from './notebook';
import { clamp } from './viewport';

export type LassoMode = 'freehand' | 'rectangular';

export interface LassoInclude {
  handwriting: boolean;
  images: boolean;
  shapes: boolean;
  arrows: boolean;
}

function included(object: BoardObject, filter: LassoInclude) {
  if (object.type === 'ink') return filter.handwriting;
  if (object.type === 'picture') return filter.images;
  return object.kind === 'Arrow' ? filter.arrows : filter.shapes;
}

function shapeBox(shape: Shape): Rect {
  const rect = rectBetween(shape.start, shape.end);
  if (shape.kind === 'Square' || shape.kind === 'Circle') {
    const side = Math.max(rect.width, rect.height);
    rect.x = shape.end.x < shape.start.x ? shape.start.x - side : shape.start.x;
    rect.y = shape.end.y < shape.start.y ? shape.start.y - side : shape.start.y;
    rect.width = rect.height = side;
  }
  const pad = shape.width / 2;
  return { x: rect.x - pad, y: rect.y - pad, width: Math.max(1, rect.width + pad * 2), height: Math.max(1, rect.height + pad * 2) };
}

export function objectBounds(object: BoardObject): Rect {
  if (object.type === 'picture') return { x: object.x, y: object.y, width: object.width, height: object.height };
  if (object.type === 'shape') return shapeBox(object);
  let left = Infinity;
  let top = Infinity;
  let right = -Infinity;
  let bottom = -Infinity;
  const pad = object.brush.width / 2;
  for (const sample of object.samples) {
    left = Math.min(left, sample.x - pad);
    top = Math.min(top, sample.y - pad);
    right = Math.max(right, sample.x + pad);
    bottom = Math.max(bottom, sample.y + pad);
  }
  if (!object.samples.length) return { x: 0, y: 0, width: 0, height: 0 };
  return { x: left, y: top, width: right - left, height: bottom - top };
}

export function unionBounds(objects: readonly BoardObject[], indexes: readonly number[]): Rect | null {
  let left = Infinity;
  let top = Infinity;
  let right = -Infinity;
  let bottom = -Infinity;
  for (const index of indexes) {
    const object = objects[index];
    if (!object) continue;
    const box = objectBounds(object);
    left = Math.min(left, box.x);
    top = Math.min(top, box.y);
    right = Math.max(right, box.x + box.width);
    bottom = Math.max(bottom, box.y + box.height);
  }
  if (!Number.isFinite(left)) return null;
  return { x: left, y: top, width: right - left, height: bottom - top };
}

function overlaps(a: Rect, b: Rect) {
  return a.x < b.x + b.width && a.x + a.width > b.x && a.y < b.y + b.height && a.y + a.height > b.y;
}

function insidePolygon(point: Point, polygon: readonly Point[]) {
  let inside = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const current = polygon[i];
    const previous = polygon[j];
    const crosses = (current.y > point.y) !== (previous.y > point.y)
      && point.x < (previous.x - current.x) * (point.y - current.y) / (previous.y - current.y) + current.x;
    if (crosses) inside = !inside;
  }
  return inside;
}

function hitsPolygon(object: BoardObject, polygon: readonly Point[]) {
  const box = objectBounds(object);
  const corners = [
    { x: box.x, y: box.y },
    { x: box.x + box.width, y: box.y },
    { x: box.x + box.width, y: box.y + box.height },
    { x: box.x, y: box.y + box.height },
  ];
  if (corners.some(corner => insidePolygon(corner, polygon)) || polygon.some(point => contains(box, point))) return true;
  return object.type === 'ink' && object.samples.some(sample => insidePolygon(sample, polygon));
}

function pathBounds(points: readonly Point[]): Rect {
  return unionBounds(points.map(point => ({ type: 'picture', id: '', ...point, width: 0, height: 0 })), points.map((_, index) => index))
    ?? { x: points[0]?.x ?? 0, y: points[0]?.y ?? 0, width: 0, height: 0 };
}

export function lassoIndexes(
  objects: readonly BoardObject[],
  mode: LassoMode,
  points: readonly Point[],
  filter: LassoInclude,
) {
  if (!points.length) return [];
  const rect = mode === 'rectangular' ? rectBetween(points[0], points[points.length - 1]) : pathBounds(points);
  const pointPick = rect.width < 4 && rect.height < 4;
  const matches: number[] = [];
  for (let index = objects.length - 1; index >= 0; index--) {
    const object = objects[index];
    if (!included(object, filter)) continue;
    const box = objectBounds(object);
    const hit = pointPick
      ? contains(box, points[points.length - 1])
      : mode === 'rectangular' ? overlaps(box, rect) : hitsPolygon(object, points);
    if (!hit) continue;
    matches.push(index);
    if (pointPick) break;
  }
  return matches.reverse();
}

function shift(object: BoardObject, dx: number, dy: number): BoardObject {
  if (object.type === 'picture') return { ...object, x: object.x + dx, y: object.y + dy };
  if (object.type === 'shape') {
    return {
      ...object,
      start: { x: object.start.x + dx, y: object.start.y + dy },
      end: { x: object.end.x + dx, y: object.end.y + dy },
    };
  }
  return { ...object, samples: object.samples.map(sample => ({ ...sample, x: sample.x + dx, y: sample.y + dy })) };
}

export function moveSelection(objects: BoardObject[], indexes: readonly number[], dx: number, dy: number) {
  const box = unionBounds(objects, indexes);
  if (!box || (!dx && !dy)) return objects;
  const x = clamp(dx, -box.x, PAGE_WIDTH - box.x - box.width);
  const y = clamp(dy, -box.y, PAGE_HEIGHT - box.y - box.height);
  if (!x && !y) return objects;
  const chosen = new Set(indexes);
  return objects.map((object, index) => chosen.has(index) ? shift(object, x, y) : object);
}
