import { useCallback, useEffect, useLayoutEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import { eraseObjects, type EraserMode } from './erase';
import { drawInk, PAGE_HEIGHT, PAGE_WIDTH, type Brush, type Point, type Stroke } from './ink';
import { lassoIndexes, moveSelection, unionBounds, type LassoInclude, type LassoMode } from './lasso';
import { contains, rectBetween, type BoardObject, type Page, type Picture, type Selection, type Shape, type ShapeKind } from './notebook';
import { drawLasso, drawObject, drawPage, drawSelection, type Pictures } from './render';
import { clamp, clampToPage, PAPER_MARGIN, paintLayer, paperElements, toPage, visiblePageRect } from './viewport';

export type Tool = 'Pen' | 'Select picture' | 'Region Copy' | 'Lasso' | 'Standard eraser' | 'Stroke eraser' | ShapeKind;
type Gesture = { pointerId: number } & (
  | { type: 'pan'; last: Point }
  | { type: 'ink'; paper: HTMLElement; stroke: Stroke }
  | { type: 'shape'; paper: HTMLElement; shape: Shape }
  | { type: 'region'; paper: HTMLElement; start: Point; end: Point }
  | { type: 'picture'; paper: HTMLElement; start: Point; original: Picture; placement: Picture; resize: boolean }
  | { type: 'erase'; paper: HTMLElement; mode: EraserMode; original: BoardObject[]; objects: BoardObject[]; last: Point; radius: number }
  | { type: 'lasso'; paper: HTMLElement; mode: LassoMode; points: Point[] }
  | { type: 'lasso-move'; paper: HTMLElement; indexes: number[]; original: BoardObject[]; objects: BoardObject[]; start: Point }
);

interface Options {
  pages: Page[];
  activePageId: string;
  pictures: Pictures;
  brush: Brush;
  tool: Tool;
  eraserRadius: number;
  lassoMode: LassoMode;
  lassoInclude: LassoInclude;
  selection: Selection | null;
  select: (selection: Selection | null) => void;
  selectPage: (id: string) => void;
  commit: (id: string, object: BoardObject) => void;
  updatePicture: (id: string, placement: Picture) => void;
  replaceObjects: (id: string, objects: BoardObject[]) => void;
}

const eventPoint = (event: { clientX: number; clientY: number }): Point => ({ x: event.clientX, y: event.clientY });

// A touch that starts while the pen is in range, or shortly after it was, is treated as a resting palm.
export const PALM_GUARD_MS = 500;

function sample(event: PointerEvent, paper: Element, releasePressure?: number) {
  return {
    ...toPage(eventPoint(event), paper),
    pressure: releasePressure ?? (event.pointerType === 'pen' ? clamp(event.pressure, 0, 1) : 1),
  };
}

function touchAnchor(touches: Map<number, Point>) {
  const [a, b] = touches.values();
  if (!b) return { midpoint: a, span: 0 };
  return {
    midpoint: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 },
    span: Math.hypot(a.x - b.x, a.y - b.y),
  };
}

function updatePlacement(gesture: Extract<Gesture, { type: 'picture' }>, point: Point): Picture {
  const { original, start, resize } = gesture;
  const dx = point.x - start.x;
  const dy = point.y - start.y;
  if (resize) {
    const { x, y, width, height } = original;
    const limit = Math.min((PAGE_WIDTH - x) / width, (PAGE_HEIGHT - y) / height);
    const amount = (dx * width + dy * height) / (width ** 2 + height ** 2);
    const scale = clamp(1 + amount, Math.min(1, 12 / Math.max(width, height)), limit);
    return { ...original, width: width * scale, height: height * scale };
  }
  return { ...original, x: clamp(original.x + dx, 0, PAGE_WIDTH - original.width),
    y: clamp(original.y + dy, 0, PAGE_HEIGHT - original.height) };
}

export function useBoardSurface(options: Options) {
  const [zoom, setZoom] = useState(0.75);
  const viewport = useRef<HTMLDivElement>(null);
  const artwork = useRef<HTMLCanvasElement>(null);
  const preview = useRef<HTMLCanvasElement>(null);
  const latest = useRef(options);
  const zoomLevel = useRef(zoom);
  const anchor = useRef<{ paper: Element; point: Point; target: Point } | null>(null);
  const jumpTarget = useRef<string | null>(null);
  const jumpOffset = useRef<number | null>(null);
  const active = useRef<Gesture | null>(null);
  const eraserMode = useRef<EraserMode>('standard');
  const hover = useRef<{ paper: HTMLElement; point: Point } | null>(null);
  const touches = useRef(new Map<number, Point>());
  const penSeen = useRef(-Infinity);
  const spaceHeld = useRef(false);
  const frame = useRef<number | null>(null);
  const needsRepaint = useRef(true);
  const previewCount = useRef(0);

  const schedule = useCallback((repaint = false) => {
    needsRepaint.current ||= repaint;
    if (frame.current !== null) return;
    frame.current = requestAnimationFrame(() => {
      frame.current = null;
      const scroller = viewport.current!;
      const { pages, pictures, selection } = latest.current;
      const gesture = active.current;
      const papers = paperElements(scroller);
      const redraw = needsRepaint.current;
      needsRepaint.current = false;
      if (redraw) {
        const layer = paintLayer(artwork.current!, scroller, true);
        for (const [index, paper] of papers.entries()) {
          const page = pages[index];
          const replacement = gesture?.type === 'picture' && gesture.paper === paper ? gesture.placement : undefined;
          const objects = (gesture?.type === 'erase' || gesture?.type === 'lasso-move') && gesture.paper === paper ? gesture.objects : undefined;
          if (page) layer?.page(paper, context => drawPage(context, page, pictures, replacement, objects));
        }
      }
      const layer = paintLayer(preview.current!, scroller, redraw || gesture?.type !== 'ink');
      if (gesture?.type === 'ink') {
        layer?.page(gesture.paper, context => drawInk(context, gesture.stroke, redraw || layer.resized ? 0 : previewCount.current));
        previewCount.current = gesture.stroke.samples.length;
      }
      if (gesture?.type === 'shape') {
        layer?.page(gesture.paper, context => drawObject(context, gesture.shape, pictures));
      }
      if (gesture?.type === 'region') {
        layer?.page(gesture.paper, (context, scale) => drawSelection(context, rectBetween(gesture.start, gesture.end), scale, false));
      } else if (gesture?.type === 'lasso') {
        const outline = gesture.mode === 'rectangular' ? [gesture.points[0], gesture.points[gesture.points.length - 1]] : gesture.points;
        if (gesture.mode === 'rectangular' && outline.length === 2) {
          layer?.page(gesture.paper, (context, scale) => drawSelection(context, rectBetween(outline[0], outline[1]), scale, false));
        } else {
          layer?.page(gesture.paper, (context, scale) => drawLasso(context, gesture.points, scale));
        }
      } else if (selection && gesture?.type !== 'ink' && gesture?.type !== 'shape' && gesture?.type !== 'erase') {
        const paper = papers.find(element => element.dataset.pageId === selection.pageId);
        const page = pages.find(item => item.id === selection.pageId);
        const moving = gesture?.type === 'lasso-move' && gesture.paper === paper ? gesture.objects : page?.objects;
        const rect = selection.kind === 'region' ? selection.rect
          : selection.kind === 'lasso' ? moving && unionBounds(moving, selection.indexes)
          : gesture?.type === 'picture' ? gesture.placement
          : page?.objects.find((object): object is Picture => object.type === 'picture' && object.id === selection.id);
        if (paper && rect) layer?.page(paper, (context, scale) => drawSelection(context, rect, scale, selection.kind === 'picture'));
      }
      const cursor = hover.current;
      const cursorTool = latest.current.tool;
      const showCursor = cursor?.paper.isConnected && (gesture?.type === 'erase' ||
        ((cursorTool === 'Standard eraser' || cursorTool === 'Stroke eraser') && gesture?.type !== 'pan'));
      if (showCursor && cursor) {
        const cursorRadius = gesture?.type === 'erase' ? gesture.radius : latest.current.eraserRadius;
        layer?.page(cursor.paper, (context, scale) => {
          context.beginPath();
          context.arc(cursor.point.x, cursor.point.y, cursorRadius, 0, Math.PI * 2);
          context.strokeStyle = '#334155';
          context.lineWidth = 1.5 / scale;
          context.setLineDash([]);
          context.stroke();
        });
      }
    });
  }, []);

  const jumpTo = useCallback((id: string) => {
    const paper = paperElements(viewport.current!).find(element => element.dataset.pageId === id);
    if (paper) {
      const scroller = viewport.current!;
      scroller.scrollTop += paper.getBoundingClientRect().top - scroller.getBoundingClientRect().top - PAPER_MARGIN;
      jumpOffset.current = scroller.scrollTop;
      latest.current.selectPage(id);
    } else {
      jumpTarget.current = id;
    }
  }, []);

  useLayoutEffect(() => {
    latest.current = options;
    if (options.tool === 'Stroke eraser') eraserMode.current = 'stroke';
    else if (options.tool === 'Standard eraser') eraserMode.current = 'standard';
  });

  useLayoutEffect(() => schedule(), [options.selection, options.tool, options.eraserRadius, schedule]);

  useLayoutEffect(() => {
    const scroller = viewport.current!;
    const pending = anchor.current;
    if (pending?.paper.isConnected) {
      jumpOffset.current = null;
      const rect = pending.paper.getBoundingClientRect();
      scroller.scrollLeft += rect.left + pending.point.x * rect.width / PAGE_WIDTH - pending.target.x;
      scroller.scrollTop += rect.top + pending.point.y * rect.height / PAGE_HEIGHT - pending.target.y;
    }
    anchor.current = null;
    const target = jumpTarget.current;
    if (target) {
      jumpTarget.current = null;
      jumpTo(target);
    }
    schedule(true);
  }, [options.pages, options.pictures, zoom, jumpTo, schedule]);

  const zoomAt = useCallback((value: number, origin?: Point, target?: Point) => {
    const scroller = viewport.current!;
    const bounds = scroller.getBoundingClientRect();
    const from = origin ?? { x: bounds.left + scroller.clientWidth / 2, y: bounds.top + scroller.clientHeight / 2 };
    const to = target ?? from;
    const next = clamp(value, 0.25, 8);
    if (next === zoomLevel.current && !anchor.current) {
      scroller.scrollBy(from.x - to.x, from.y - to.y);
      return;
    }
    if (anchor.current && origin && target && from.x === anchor.current.target.x && from.y === anchor.current.target.y) {
      anchor.current.target = to;
      zoomLevel.current = next;
      setZoom(next);
      return;
    }
    const papers = paperElements(scroller);
    const found = papers.find(paper => {
      const rect = paper.getBoundingClientRect();
      return from.y >= rect.top && from.y < rect.bottom;
    });
    const paper = found ?? papers.find(paper => paper.dataset.pageId === latest.current.activePageId);
    if (paper) anchor.current = { paper, point: toPage(from, paper), target: to };
    zoomLevel.current = next;
    setZoom(next);
  }, []);

  useEffect(() => {
    const scroller = viewport.current!;
    const redraw = () => schedule(true);
    const observer = new ResizeObserver(redraw);
    observer.observe(scroller);
    window.addEventListener('resize', redraw);
    const wheel = (event: WheelEvent) => {
      if (!event.ctrlKey) return;
      event.preventDefault();
      if (active.current) return;
      const delta = event.deltaY * (event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? scroller.clientHeight : 1);
      zoomAt(zoomLevel.current * Math.exp(-delta * 0.002), eventPoint(event));
    };
    scroller.addEventListener('wheel', wheel, { passive: false });
    // Pen hover reports pointer events anywhere in the window. A pen in range takes over from touch.
    const penActivity = (event: PointerEvent) => {
      if (event.pointerType !== 'pen') return;
      penSeen.current = event.timeStamp;
      if (!active.current) touches.current.clear();
    };
    const penEvents = ['pointerover', 'pointerdown', 'pointermove', 'pointerup', 'pointerout'] as const;
    for (const type of penEvents) window.addEventListener(type, penActivity, true);
    const releaseSpace = (event?: KeyboardEvent) => {
      if (!event || event.code === 'Space') {
        spaceHeld.current = false;
        delete scroller.dataset.pan;
      }
    };
    const blur = () => releaseSpace();
    window.addEventListener('keyup', releaseSpace);
    window.addEventListener('blur', blur);
    scroller.addEventListener('blur', blur);
    return () => {
      observer.disconnect();
      scroller.removeEventListener('wheel', wheel);
      for (const type of penEvents) window.removeEventListener(type, penActivity, true);
      window.removeEventListener('resize', redraw);
      window.removeEventListener('keyup', releaseSpace);
      window.removeEventListener('blur', blur);
      scroller.removeEventListener('blur', blur);
      if (frame.current !== null) cancelAnimationFrame(frame.current);
      frame.current = null;
    };
  }, [schedule, zoomAt]);

  function onScroll() {
    schedule(true);
    if (active.current && active.current.type !== 'pan') return;
    const scroller = viewport.current!;
    if (jumpOffset.current === scroller.scrollTop) return;
    jumpOffset.current = null;
    const top = scroller.getBoundingClientRect().top;
    const bottom = top + scroller.clientHeight;
    let visible = 0;
    let id = latest.current.activePageId;
    for (const paper of paperElements(scroller)) {
      const rect = paper.getBoundingClientRect();
      const portion = Math.min(rect.bottom, bottom) - Math.max(rect.top, top);
      if (portion > visible || (portion === visible && portion > 0 && paper.dataset.pageId === latest.current.activePageId)) {
        visible = portion;
        id = paper.dataset.pageId!;
      }
    }
    if (id !== latest.current.activePageId) latest.current.selectPage(id);
  }

  function eraserPaper(event: ReactPointerEvent<HTMLDivElement>) {
    const gesture = active.current;
    if (gesture && 'paper' in gesture) return gesture.paper;
    const target = event.target;
    if (target instanceof Element) {
      const paper = target.closest<HTMLElement>('.wb-paper');
      if (paper) return paper;
    }
    return document.elementFromPoint(event.clientX, event.clientY)?.closest<HTMLElement>('.wb-paper') ?? null;
  }

  function updateHover(event: ReactPointerEvent<HTMLDivElement>) {
    const { tool } = latest.current;
    const erasing = tool === 'Standard eraser' || tool === 'Stroke eraser' || active.current?.type === 'erase';
    const paper = erasing ? eraserPaper(event) : null;
    if (!paper) {
      if (!hover.current) return;
      hover.current = null;
      schedule();
      return;
    }
    const gesture = active.current;
    hover.current = { paper, point: gesture?.type === 'erase' ? gesture.last : toPage(eventPoint(event), paper) };
    if (gesture?.type !== 'erase') schedule();
  }

  function onPointerDown(event: ReactPointerEvent<HTMLDivElement>) {
    const scroller = event.currentTarget;
    const eraserButton = event.pointerType === 'pen' && event.button === 5;
    if (active.current || (event.button !== 0 && !eraserButton)) return;
    const point = eventPoint(event);
    if (event.pointerType === 'touch') {
      // A rejected contact never enters the map, so it cannot become a pan once the guard expires.
      if (touches.current.size === 2 || event.timeStamp - penSeen.current < PALM_GUARD_MS) return;
      touches.current.set(event.pointerId, point);
      scroller.setPointerCapture(event.pointerId);
      return;
    }
    const paper = (event.target as HTMLElement).closest<HTMLElement>('.wb-paper');
    if (!spaceHeld.current && !paper) return;
    event.preventDefault();
    scroller.focus({ preventScroll: true });
    scroller.setPointerCapture(event.pointerId);
    if (spaceHeld.current) {
      active.current = { type: 'pan', pointerId: event.pointerId, last: point };
      return;
    }
    if (!paper) return;
    latest.current.selectPage(paper.dataset.pageId!);
    const { brush, tool, selection, pages, select, eraserRadius } = latest.current;
    const start = toPage(point, paper);
    const base = { pointerId: event.pointerId, paper };
    const erasing = eraserButton || tool === 'Standard eraser' || tool === 'Stroke eraser';
    if (erasing) {
      const pageObjects = pages.find(item => item.id === paper.dataset.pageId)?.objects ?? [];
      const mode: EraserMode = tool === 'Stroke eraser' || (tool !== 'Standard eraser' && eraserMode.current === 'stroke')
        ? 'stroke' : 'standard';
      select(null);
      active.current = {
        ...base, type: 'erase', mode, original: pageObjects, last: start, radius: eraserRadius,
        objects: eraseObjects(pageObjects, start, start, eraserRadius, mode),
      };
      hover.current = { paper, point: start };
    } else if (tool === 'Select picture') {
      const objects = pages.find(page => page.id === paper.dataset.pageId)?.objects ?? [];
      const selected = selection?.kind === 'picture' && selection.pageId === paper.dataset.pageId
        ? objects.find((object): object is Picture => object.type === 'picture' && object.id === selection.id) : undefined;
      const handle = 16 * PAGE_WIDTH / paper.getBoundingClientRect().width;
      const resize = !!selected && (Math.abs(start.x - selected.x - selected.width) <= handle &&
        Math.abs(start.y - selected.y - selected.height) <= handle);
      const picture = resize ? selected : objects.filter((object): object is Picture => object.type === 'picture' && contains(object, start)).at(-1);
      select(picture ? { kind: 'picture', pageId: paper.dataset.pageId!, id: picture.id } : null);
      if (!picture) return;
      active.current = { ...base, type: 'picture', start, original: picture, placement: picture, resize };
    } else if (tool === 'Region Copy') {
      select(null);
      const origin = clampToPage(start);
      active.current = { ...base, type: 'region', start: origin, end: origin };
    } else if (tool === 'Lasso') {
      const pageObjects = pages.find(item => item.id === paper.dataset.pageId)?.objects ?? [];
      const chosen = selection?.kind === 'lasso' && selection.pageId === paper.dataset.pageId ? selection.indexes : [];
      const grabbed = unionBounds(pageObjects, chosen);
      if (grabbed && contains(grabbed, start)) {
        active.current = { ...base, type: 'lasso-move', indexes: chosen, original: pageObjects, objects: pageObjects, start };
      } else {
        select(null);
        active.current = { ...base, type: 'lasso', mode: latest.current.lassoMode, points: [clampToPage(start)] };
      }
    } else if (tool === 'Pen') {
      active.current = { ...base, type: 'ink', stroke: { type: 'ink', brush, samples: [sample(event.nativeEvent, paper)] } };
    } else {
      active.current = { ...base, type: 'shape', shape: { type: 'shape', kind: tool, start, end: start, color: brush.color, width: brush.width } };
    }
    previewCount.current = 0;
    schedule(true);
  }

  function onPointerMove(event: ReactPointerEvent<HTMLDivElement>) {
    const point = eventPoint(event);
    const fingers = touches.current;
    if (!active.current && fingers.has(event.pointerId)) {
      const previous = touchAnchor(fingers);
      fingers.set(event.pointerId, point);
      const current = touchAnchor(fingers);
      const scale = previous.span > 0 ? current.span / previous.span : 1;
      zoomAt(zoomLevel.current * scale, previous.midpoint, current.midpoint);
      return;
    }
    const gesture = active.current;
    if (gesture?.pointerId !== event.pointerId) {
      if (!gesture) updateHover(event);
      return;
    }
    if (gesture.type === 'pan') {
      event.currentTarget.scrollBy(gesture.last.x - point.x, gesture.last.y - point.y);
      gesture.last = point;
      return;
    }
    if (gesture.type === 'ink') {
      const events = event.nativeEvent.getCoalescedEvents?.();
      for (const entry of events?.length ? events : [event.nativeEvent]) {
        gesture.stroke.samples.push(sample(entry, gesture.paper));
      }
    } else if (gesture.type === 'shape') {
      gesture.shape.end = toPage(point, gesture.paper);
    } else if (gesture.type === 'region') {
      gesture.end = clampToPage(toPage(point, gesture.paper));
    } else if (gesture.type === 'lasso') {
      const next = clampToPage(toPage(point, gesture.paper));
      if (gesture.mode === 'rectangular') gesture.points = [gesture.points[0], next];
      else gesture.points.push(next);
    } else if (gesture.type === 'lasso-move') {
      const next = toPage(point, gesture.paper);
      gesture.objects = moveSelection(gesture.original, gesture.indexes, next.x - gesture.start.x, next.y - gesture.start.y);
    } else if (gesture.type === 'erase') {
      const events = event.nativeEvent.getCoalescedEvents?.();
      let objects = gesture.objects;
      let last = gesture.last;
      for (const entry of events?.length ? events : [event.nativeEvent]) {
        const next = toPage(eventPoint(entry), gesture.paper);
        objects = eraseObjects(objects, last, next, gesture.radius, gesture.mode);
        last = next;
      }
      gesture.objects = objects;
      gesture.last = last;
      hover.current = { paper: gesture.paper, point: last };
    } else {
      gesture.placement = updatePlacement(gesture, toPage(point, gesture.paper));
    }
    schedule(gesture.type === 'picture' || gesture.type === 'erase' || gesture.type === 'lasso-move');
  }

  function cancelGesture() {
    const gesture = active.current;
    active.current = null;
    const { tool } = latest.current;
    if (tool !== 'Standard eraser' && tool !== 'Stroke eraser') hover.current = null;
    schedule(gesture?.type === 'picture' || gesture?.type === 'erase' || gesture?.type === 'lasso-move');
  }

  function cancel(event: ReactPointerEvent<HTMLDivElement>) {
    touches.current.delete(event.pointerId);
    if (active.current?.pointerId !== event.pointerId) return;
    cancelGesture();
  }

  function onPointerLeave() {
    if (active.current?.type === 'erase' || !hover.current) return;
    hover.current = null;
    schedule();
  }

  function onPointerUp(event: ReactPointerEvent<HTMLDivElement>) {
    const gesture = active.current;
    if (gesture?.pointerId === event.pointerId && gesture.type === 'erase') {
      const end = toPage(eventPoint(event), gesture.paper);
      gesture.objects = eraseObjects(gesture.objects, gesture.last, end, gesture.radius, gesture.mode);
      gesture.last = end;
      hover.current = { paper: gesture.paper, point: end };
      if (gesture.objects !== gesture.original) latest.current.replaceObjects(gesture.paper.dataset.pageId!, gesture.objects);
    }
    if (gesture?.pointerId === event.pointerId && gesture.type === 'lasso-move') {
      const end = toPage(eventPoint(event), gesture.paper);
      const moved = moveSelection(gesture.original, gesture.indexes, end.x - gesture.start.x, end.y - gesture.start.y);
      if (moved !== gesture.original) latest.current.replaceObjects(gesture.paper.dataset.pageId!, moved);
    }
    cancel(event);
    if (!gesture || gesture.pointerId !== event.pointerId || gesture.type === 'pan' || gesture.type === 'erase' || gesture.type === 'lasso-move') return;
    const id = gesture.paper.dataset.pageId!;
    if (gesture.type === 'ink') {
      const { samples } = gesture.stroke;
      const previous = samples[samples.length - 1];
      const end = sample(event.nativeEvent, gesture.paper, previous.pressure);
      if (end.x !== previous.x || end.y !== previous.y) samples.push(end);
      latest.current.commit(id, gesture.stroke);
    } else if (gesture.type === 'shape') {
      const end = toPage(eventPoint(event), gesture.paper);
      const { start, kind } = gesture.shape;
      if (Math.hypot(end.x - start.x, end.y - start.y) < 1) return;
      if (kind === 'Oval' && (start.x === end.x || start.y === end.y)) return;
      latest.current.commit(id, { ...gesture.shape, end });
    } else if (gesture.type === 'region') {
      const end = clampToPage(toPage(eventPoint(event), gesture.paper));
      const rect = rectBetween(gesture.start, end);
      if (rect.width && rect.height) latest.current.select({ kind: 'region', pageId: id, rect });
    } else if (gesture.type === 'lasso') {
      const end = clampToPage(toPage(eventPoint(event), gesture.paper));
      const points = gesture.mode === 'rectangular' ? [gesture.points[0], end] : [...gesture.points, end];
      const pageObjects = latest.current.pages.find(item => item.id === id)?.objects ?? [];
      const indexes = lassoIndexes(pageObjects, gesture.mode, points, latest.current.lassoInclude);
      if (indexes.length) latest.current.select({ kind: 'lasso', pageId: id, indexes });
    } else {
      const next = updatePlacement(gesture, toPage(eventPoint(event), gesture.paper));
      const { original } = gesture;
      if (next.x !== original.x || next.y !== original.y || next.width !== original.width || next.height !== original.height) {
        latest.current.updatePicture(id, next);
      }
    }
  }

  return {
    viewport, artwork, preview, zoom, zoomAt, jumpTo, onScroll, cancelGesture,
    visibleArea(id: string) {
      const scroller = viewport.current!;
      const paper = paperElements(scroller).find(element => element.dataset.pageId === id);
      return paper && visiblePageRect(paper, scroller);
    },
    fitPage: () => {
      const { clientWidth, clientHeight } = viewport.current!;
      const next = clamp(Math.min((clientWidth - PAPER_MARGIN * 2) / PAGE_WIDTH, (clientHeight - PAPER_MARGIN * 2) / PAGE_HEIGHT), 0.25, 8);
      const id = latest.current.activePageId;
      if (next === zoomLevel.current) jumpTo(id);
      else {
        zoomLevel.current = next;
        jumpTarget.current = id;
        setZoom(next);
      }
    },
    enablePan: () => {
      spaceHeld.current = true;
      viewport.current!.dataset.pan = '';
    },
    pointerHandlers: {
      onPointerDown, onPointerMove, onPointerUp, onPointerCancel: cancel, onLostPointerCapture: cancel, onPointerLeave,
    },
  };
}
