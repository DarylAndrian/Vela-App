import { useEffect, useLayoutEffect, useRef, useState, type ClipboardEvent, type CSSProperties, type FocusEvent, type KeyboardEvent } from 'react';
import { ArrowRight, Circle, Crop, Eraser, FilePlus, Image, Lasso, Maximize, Maximize2, Minimize2, Minus, PanelLeft, PenLine, Plus, RectangleHorizontal, Redo2, Square, Undo2 } from 'lucide-react';
import { type LassoInclude, type LassoMode } from './lasso';
import { vela } from '../../lib/ipc';
import { PAGE_WIDTH, type Brush } from './ink';
import { exportRegion, pastePlacement } from './exchange';
import { shapes, templates, type Page, type Selection, type Template } from './notebook';
import { drawThumbnail, type Pictures } from './render';
import { useBoardSurface, type Tool } from './useBoardSurface';
import { useNotebook } from './useNotebook';

function Thumbnail({ page, pictures }: { page: Page; pictures: Pictures }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  useLayoutEffect(() => drawThumbnail(canvas.current!, page, pictures), [page, pictures]);
  return <canvas ref={canvas} className={`wb-thumb wb-template-${page.template.toLowerCase()}`} width={108} height={152} aria-hidden="true" />;
}

export function WhiteboardApp() {
  const [brush, setBrush] = useState<Brush>({ color: '#17243a', width: 5, sensitivity: 1 });
  const [tool, setTool] = useState<Tool>('Pen');
  const [eraserSize, setEraserSize] = useState(16);
  const [fullscreen, setFullscreen] = useState(false);
  const [showPages, setShowPages] = useState(true);
  const [menu, setMenu] = useState<'page' | 'eraser' | 'shapes' | 'lasso' | null>(null);
  const [lassoMode, setLassoMode] = useState<LassoMode>('freehand');
  const [lassoInclude, setLassoInclude] = useState<LassoInclude>({ handwriting: true, images: true, shapes: true, arrows: true });
  const [eraserKind, setEraserKind] = useState<Extract<Tool, 'Standard eraser' | 'Stroke eraser'>>('Standard eraser');
  const [shapeKind, setShapeKind] = useState<Extract<Tool, typeof shapes[number]>>('Line');
  const [selection, select] = useState<Selection | null>(null);
  const [message, setMessage] = useState('');
  const [exporting, setExporting] = useState(false);
  const exportRunning = useRef(false);
  const pasteQueue = useRef(Promise.resolve());
  const { notebook, pictures, status, ready, retry, selectPage, addPage, setTemplate, append, updatePicture, replaceObjects, canUndo, canRedo, undo, redo } = useNotebook();
  const latestNotebook = useRef(notebook);
  useLayoutEffect(() => { latestNotebook.current = notebook; }, [notebook]);
  const activeIndex = notebook.pages.findIndex(page => page.id === notebook.activePageId);
  const page = notebook.pages[activeIndex];
  const board = useBoardSurface({
    ...notebook, pictures, brush, tool, eraserRadius: eraserSize, lassoMode, lassoInclude, selection, select, selectPage,
    commit: append, updatePicture, replaceObjects,
  });
  useEffect(() => vela()?.whiteboard.onFullscreen(setFullscreen), []);
  const restored = useRef(false);
  useLayoutEffect(() => {
    if (ready && !restored.current) {
      restored.current = true;
      board.jumpTo(notebook.activePageId);
    }
  }, [board.jumpTo, notebook.activePageId, ready]);
  const style = { '--wb-page-width': `${PAGE_WIDTH * board.zoom}px`, '--wb-spacing': `${28 * board.zoom}px` } as CSSProperties;
  const exportPage = selection?.kind === 'region' ? notebook.pages.find(item => item.id === selection.pageId) : undefined;
  const erasing = tool === 'Standard eraser' || tool === 'Stroke eraser';
  const shaping = (shapes as readonly string[]).includes(tool);
  const saveFailed = status === 'load-error' || status === 'save-error';
  const shapeIcon = { Circle, Oval: Circle, Square, Rectangle: RectangleHorizontal, Line: Minus, Arrow: ArrowRight }[shapeKind];
  const ShapeIcon = shapeIcon;

  function chooseTool(next: Tool, keepMenu = false) {
    if (next === 'Standard eraser' || next === 'Stroke eraser') setEraserKind(next);
    if ((shapes as readonly string[]).includes(next)) setShapeKind(next as typeof shapeKind);
    setTool(next);
    select(null);
    setMessage('');
    if (!keepMenu) setMenu(null);
  }

  function closeMenu(name: NonNullable<typeof menu>) {
    return (event: FocusEvent<HTMLDivElement>) => {
      if (!event.currentTarget.contains(event.relatedTarget)) setMenu(current => current === name ? null : current);
    };
  }

  async function exportSelection(format: 'png' | 'jpg') {
    if (selection?.kind !== 'region' || !exportPage || exportRunning.current) return;
    exportRunning.current = true;
    setExporting(true);
    setMessage('');
    try {
      const didExport = await exportRegion(exportPage, selection.rect, pictures, format);
      if (didExport) setMessage(format === 'png' ? 'Region copied' : 'JPG saved');
    } catch {
      setMessage(format === 'png' ? 'Could not copy the region' : 'Could not save the JPG');
    } finally {
      exportRunning.current = false;
      setExporting(false);
    }
  }

  async function pasteImage(file: File, requested: string) {
    setMessage('');
    try {
      const bitmap = await createImageBitmap(file);
      let pageId = requested;
      let area = board.visibleArea(pageId);
      if (!area?.width || !area.height) {
        pageId = latestNotebook.current.activePageId;
        area = board.visibleArea(pageId);
      }
      if (!area?.width || !area.height) {
        bitmap.close();
        setMessage('Bring a page into view before pasting');
        return;
      }
      const id = crypto.randomUUID();
      append(pageId, { type: 'picture', id, ...pastePlacement(bitmap, area) }, { blob: file, bitmap });
      setTool('Select picture');
      select({ kind: 'picture', pageId, id });
    } catch {
      setMessage('Could not open the pasted image');
    }
  }

  function onPaste(event: ClipboardEvent<HTMLDivElement>) {
    const file = Array.from(event.clipboardData.files).find(item => /^image\/(?!svg\+xml)/i.test(item.type));
    if (!file) return;
    event.preventDefault();
    const requested = notebook.activePageId;
    pasteQueue.current = pasteQueue.current.then(() => pasteImage(file, requested));
  }

  function exportFromToolbar(format: 'png' | 'jpg') {
    board.viewport.current?.focus({ preventScroll: true });
    void exportSelection(format);
  }

  function onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key === 'Escape') {
      board.cancelGesture();
      select(null);
      setMessage('');
    }
    if (event.code === 'Space') {
      event.preventDefault();
      board.enablePan();
    }
    if ((event.ctrlKey || event.metaKey) && !event.altKey) {
      const key = event.key.toLowerCase();
      if (key === 'c' && tool === 'Region Copy') {
        event.preventDefault();
        if (!event.repeat) void exportSelection('png');
      }
      if (key === 'z' || key === 'y') {
        event.preventDefault();
        if (key === 'y' || event.shiftKey) redo();
        else undo();
      }
    }
  }

  return (
    <main className="whiteboard" data-fullscreen={fullscreen ? '' : undefined} aria-label="Whiteboard">
      {!fullscreen && <header className="wb-header">
        <PenLine aria-hidden="true" size={21} />
        <h1>Whiteboard</h1>
        <span className={`wb-save-state wb-save-${status}`} role="status">{{
          loading: 'Opening notebook…', 'load-error': 'Could not open notebook', saving: 'Saving…',
          'save-error': 'Could not save', saved: 'Saved',
        }[status]}</span>
        {(status === 'load-error' || status === 'save-error') && <button className="btn sm" type="button" onClick={retry}>Retry</button>}
      </header>}
      <div className="wb-controls" role="toolbar" aria-label="Drawing controls" inert={!ready}>
        <div className="wb-toolbar-start">
          <button type="button" className="wb-tool" aria-pressed={showPages} aria-label="Pages" title="Pages" onClick={() => setShowPages(!showPages)}>
            <PanelLeft aria-hidden="true" />
          </button>
          <div className="wb-add-page" onBlur={closeMenu('page')} onKeyDown={event => { if (event.key === 'Escape') setMenu(null); }}>
            <button type="button" className="wb-tool" aria-expanded={menu === 'page'} aria-label="Add page" title="Add page" onClick={() => setMenu(menu === 'page' ? null : 'page')}>
              <FilePlus aria-hidden="true" />
            </button>
            {menu === 'page' && <div className="wb-pop wb-template-picker" aria-label="New page template">
              {templates.map(template => <button key={template} type="button" onClick={() => {
                board.jumpTo(addPage(template));
                setMenu(null);
                board.viewport.current?.focus({ preventScroll: true });
              }}>{template}</button>)}
            </div>}
          </div>
        </div>
        <div className="wb-toolbar-tools">
          <div className="wb-toolbar-ink">
            <label className="wb-ink-color">
              Ink color
              <input type="color" aria-label="Ink color" value={brush.color} onChange={event => setBrush({ ...brush, color: event.target.value })} />
            </label>
            <label className="wb-toolbar-slider">
              Thickness
              <input type="range" min="1" max="32" step="1" aria-label="Thickness" value={brush.width}
                onChange={event => setBrush({ ...brush, width: event.target.valueAsNumber })} />
              <span aria-hidden="true">{brush.width}</span>
            </label>
            <label className="wb-toolbar-slider">
              Sensitivity
              <input type="range" min="0.25" max="3" step="0.05" aria-label="Pressure sensitivity" value={brush.sensitivity}
                onChange={event => setBrush({ ...brush, sensitivity: event.target.valueAsNumber })} />
              <span aria-hidden="true">{brush.sensitivity.toFixed(2)}</span>
            </label>
          </div>
          <button type="button" className="wb-tool" data-tool-choice="Pen" aria-pressed={tool === 'Pen'} aria-label="Pen" title="Pen" onClick={() => chooseTool('Pen')}>
            <PenLine aria-hidden="true" />
          </button>
          <div className="wb-pop-anchor" onBlur={closeMenu('eraser')} onKeyDown={event => { if (event.key === 'Escape') setMenu(null); }}>
            <button type="button" className="wb-tool" aria-pressed={erasing} aria-expanded={menu === 'eraser'} aria-label="Eraser" title="Eraser" onClick={() => {
              chooseTool(eraserKind, true);
              setMenu(menu === 'eraser' ? null : 'eraser');
            }}>
              <Eraser aria-hidden="true" />
            </button>
            {menu === 'eraser' && <div className="wb-pop" aria-label="Eraser options">
              <div className="wb-choice-list" role="group" aria-label="Eraser type">
                <button type="button" data-tool-choice="Standard eraser" aria-pressed={eraserKind === 'Standard eraser'} onClick={() => chooseTool('Standard eraser')}>Standard</button>
                <button type="button" data-tool-choice="Stroke eraser" aria-pressed={eraserKind === 'Stroke eraser'} onClick={() => chooseTool('Stroke eraser')}>Whole stroke</button>
              </div>
              <label className="wb-slider">
                Eraser size
                <input type="range" min="4" max="64" step="1" value={eraserSize}
                  onChange={event => setEraserSize(event.target.valueAsNumber)} />
                <span aria-hidden="true">{eraserSize}</span>
              </label>
            </div>}
          </div>
          <div className="wb-pop-anchor" onBlur={closeMenu('shapes')} onKeyDown={event => { if (event.key === 'Escape') setMenu(null); }}>
            <button type="button" className="wb-tool" aria-pressed={shaping} aria-expanded={menu === 'shapes'} aria-label="Shapes" title="Shapes" onClick={() => setMenu(menu === 'shapes' ? null : 'shapes')}>
              <ShapeIcon aria-hidden="true" />
            </button>
            {menu === 'shapes' && <div className="wb-pop wb-shape-list" role="group" aria-label="Shapes">
              {shapes.map(shape => {
                const Icon = { Circle, Oval: Circle, Square, Rectangle: RectangleHorizontal, Line: Minus, Arrow: ArrowRight }[shape];
                return <button key={shape} type="button" data-tool-choice={shape} aria-pressed={tool === shape} onClick={() => chooseTool(shape)}>
                  <Icon aria-hidden="true" /> {shape}
                </button>;
              })}
            </div>}
          </div>
          <div className="wb-pop-anchor" onBlur={closeMenu('lasso')} onKeyDown={event => { if (event.key === 'Escape') setMenu(null); }}>
            <button type="button" className="wb-tool" data-tool-choice="Lasso" aria-pressed={tool === 'Lasso'} aria-expanded={menu === 'lasso'} aria-label="Lasso" title="Lasso" onClick={() => {
              if (tool !== 'Lasso') chooseTool('Lasso', true);
              setMenu(menu === 'lasso' ? null : 'lasso');
            }}>
              <Lasso aria-hidden="true" />
            </button>
            {menu === 'lasso' && <div className="wb-pop wb-lasso-menu">
              <p className="wb-lasso-title">Lasso</p>
              <div className="wb-lasso-modes" role="group" aria-label="Lasso type">
                <button type="button" aria-pressed={lassoMode === 'freehand'} onClick={() => setLassoMode('freehand')}>Freehand</button>
                <button type="button" aria-pressed={lassoMode === 'rectangular'} onClick={() => setLassoMode('rectangular')}>Rectangular</button>
              </div>
              <p className="wb-lasso-label">Included in selection</p>
              {([
                ['handwriting', 'Handwriting'],
                ['images', 'Images'],
                ['shapes', 'Shapes'],
                ['arrows', 'Arrows'],
              ] as const).map(([key, label]) => <button key={key} type="button" className="wb-lasso-row" aria-pressed={lassoInclude[key]} onClick={() => setLassoInclude({ ...lassoInclude, [key]: !lassoInclude[key] })}>
                {label}
              </button>)}
            </div>}
          </div>
          <button type="button" className="wb-tool" data-tool-choice="Select picture" aria-pressed={tool === 'Select picture'} aria-label="Select picture" title="Select picture" onClick={() => chooseTool('Select picture')}>
            <Image aria-hidden="true" />
          </button>
          <button type="button" className="wb-tool" data-tool-choice="Region Copy" aria-pressed={tool === 'Region Copy'} aria-label="Region Copy" title="Region copy" onClick={() => chooseTool('Region Copy')}>
            <Crop aria-hidden="true" />
          </button>
        </div>
        <div className="wb-toolbar-end">
          {fullscreen && saveFailed && <button className="wb-text-tool" type="button" onClick={retry}>Retry</button>}
          {tool === 'Region Copy' && <div className="wb-region-actions" role="group" aria-label="Region actions">
            <button type="button" className="wb-text-tool" disabled={!exportPage || exporting} onClick={() => exportFromToolbar('png')}>Copy region</button>
            <button type="button" className="wb-text-tool" disabled={!exportPage || exporting} onClick={() => exportFromToolbar('jpg')}>Save as JPG</button>
          </div>}
          {fullscreen && <span className="wb-message" role="status">{message}</span>}
          <div className="wb-undo" aria-label="Edit history" role="group">
            <button type="button" className="wb-tool" aria-label="Undo" title="Undo (Ctrl+Z)" disabled={!canUndo} onClick={undo}><Undo2 aria-hidden="true" /></button>
            <button type="button" className="wb-tool" aria-label="Redo" title="Redo (Ctrl+Y)" disabled={!canRedo} onClick={redo}><Redo2 aria-hidden="true" /></button>
          </div>
          <button type="button" className="wb-tool" aria-pressed={fullscreen}
            title={fullscreen ? 'Exit full screen (F11)' : 'Full screen (F11)'}
            aria-label={fullscreen ? 'Exit full screen' : 'Full screen'}
            onClick={() => vela()?.whiteboard.toggleFullscreen()}>
            {fullscreen ? <Minimize2 aria-hidden="true" /> : <Maximize2 aria-hidden="true" />}
          </button>
        </div>
      </div>
      <div className="wb-body" inert={!ready}>
        {showPages && !fullscreen && <nav className="wb-rail" aria-label="Notebook pages">
          {notebook.pages.map((item, index) => <button type="button" key={item.id} aria-current={item.id === page.id ? 'page' : undefined}
            className="wb-page-button" onClick={() => board.jumpTo(item.id)}>
            <Thumbnail page={item} pictures={pictures} />
            <span>Page {index + 1}</span>
          </button>)}
        </nav>}
        <div className="wb-stage" data-tool={tool}>
          <div ref={board.viewport} className="wb-viewport" onScroll={board.onScroll} tabIndex={0} aria-label="Drawing workspace"
            onKeyDown={onKeyDown} onPaste={onPaste} onCopy={event => {
              if (tool !== 'Region Copy') return;
              event.preventDefault();
              void exportSelection('png');
            }} {...board.pointerHandlers}>
            <div className="wb-paper-stack" style={style}>
              {notebook.pages.map((item, index) => <div key={item.id} data-page-id={item.id}
                className={`wb-paper wb-template-${item.template.toLowerCase()}`} aria-label={`Page ${index + 1}`} />)}
            </div>
          </div>
          <canvas ref={board.artwork} className="wb-artwork" aria-hidden="true" />
          <canvas ref={board.preview} className="wb-preview" aria-hidden="true" />
        </div>
      </div>
      {!fullscreen && <footer className="wb-footer" inert={!ready}>
        <label className="wb-page-status">
          <span>Page {activeIndex + 1} of {notebook.pages.length}</span>
          <select aria-label="Page template" value={page.template} onChange={event => setTemplate(page.id, event.target.value as Template)}>
            {templates.map(template => <option key={template}>{template}</option>)}
          </select>
        </label>
        {!fullscreen && <span className="wb-message" role="status">{message}</span>}
        <div className="wb-zoom" role="group" aria-label="Zoom">
          <button type="button" className="btn sm ghost" aria-label="Zoom out" disabled={board.zoom <= 0.25} onClick={() => board.zoomAt(board.zoom / 1.25)}><Minus aria-hidden="true" /></button>
          <output aria-label="Zoom level">{Math.round(board.zoom * 100)}%</output>
          <button type="button" className="btn sm ghost" aria-label="Zoom in" disabled={board.zoom >= 8} onClick={() => board.zoomAt(board.zoom * 1.25)}><Plus aria-hidden="true" /></button>
          <button type="button" className="btn sm ghost" onClick={board.fitPage}><Maximize aria-hidden="true" /> Fit Page</button>
        </div>
      </footer>}
    </main>
  );
}
