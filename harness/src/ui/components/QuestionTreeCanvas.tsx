import { useCallback, useEffect, useLayoutEffect, useRef, useState, type PointerEvent as ReactPointerEvent, type ReactNode, type RefObject } from "react";
import { es } from "../../i18n/es-AR";
import type { CaseSnapshot } from "../useCase";
import { ALERT, CHOSEN, DROPPED, QuestionTreeGraph, turnPrefix, type Box, type GraphLayout, type NodeKind } from "./QuestionTreeGraph";

type View = { x: number; y: number; k: number };

const MIN_K = 0.1;
const MAX_K = 2;
const PAD = 32;
const MINI_W = 200;
const MINI_H = 96;

const clampK = (k: number) => Math.min(MAX_K, Math.max(MIN_K, k));

const MINI_FILL: Record<NodeKind, string> = {
  start: "#1f2a33",
  screen: "#2f7d4f",
  turn: "#1f2a33",
  chosen: CHOSEN,
  dropped: "#cfd6d4",
  answer: "#8cc7cb",
  pending: "#9fd3d6",
  note: "#cfd6d4",
  end: "#2f7d4f",
  alert: ALERT,
  readout: "#5b4fc4",
};

function unionOf(boxes: ReadonlyMap<string, Box>, prefix: string): { x: number; y: number; w: number; h: number } | null {
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  for (const [id, b] of boxes) {
    if (!id.startsWith(prefix)) continue;
    x0 = Math.min(x0, b.x);
    y0 = Math.min(y0, b.y);
    x1 = Math.max(x1, b.x + b.w);
    y1 = Math.max(y1, b.y + b.h);
  }
  return Number.isFinite(x0) ? { x: x0, y: y0, w: x1 - x0, h: y1 - y0 } : null;
}

function isTyping(t: EventTarget | null): boolean {
  return t instanceof HTMLElement && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.tagName === "SELECT" || t.isContentEditable);
}

function ToolButton({
  onClick,
  label,
  title,
  pressed,
  children,
  testId,
}: {
  onClick: () => void;
  label: string;
  title?: string;
  pressed?: boolean;
  children: ReactNode;
  testId?: string;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={label}
      title={title ?? label}
      aria-pressed={pressed}
      data-testid={testId}
      className={`inline-flex h-8 items-center gap-1.5 rounded-lg border px-2 text-[12px] font-semibold transition-colors ${
        pressed ? "border-brand bg-brand-tint text-brand-deep" : "border-line bg-white text-ink-soft hover:border-brand hover:text-brand-deep"
      }`}
    >
      {children}
    </button>
  );
}

function Icon({ d }: { d: string }) {
  return (
    <svg viewBox="0 0 24 24" className="h-4 w-4 shrink-0" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d={d} />
    </svg>
  );
}

function LegendItem({ color, dashed = false, label }: { color: string; dashed?: boolean; label: string }) {
  return (
    <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
      <svg width="22" height="6" aria-hidden>
        <path d="M1,3 H21" stroke={color} strokeWidth={dashed ? 1.8 : 2.6} strokeDasharray={dashed ? "4 3" : undefined} strokeLinecap="round" />
      </svg>
      {label}
    </span>
  );
}

/**
 * Overlay casi a pantalla completa con el árbol como lienzo: arrastrar para moverse,
 * ⌘/Ctrl + rueda o pellizco para zoom, botones de encuadre y modo "seguir".
 */
export function QuestionTreeCanvas({
  snap,
  onJump,
  onClose,
  closeRef,
}: {
  snap: CaseSnapshot;
  onJump: (turn: number) => void;
  onClose: () => void;
  closeRef: RefObject<HTMLButtonElement | null>;
}) {
  const viewportRef = useRef<HTMLDivElement>(null);
  const [view, setViewState] = useState<View>({ x: 0, y: 0, k: 1 });
  const viewRef = useRef(view);
  const [animate, setAnimate] = useState(false);
  const [vp, setVp] = useState({ w: 0, h: 0 });
  const vpRef = useRef(vp);
  const [layout, setLayout] = useState<GraphLayout | null>(null);
  const layoutRef = useRef<GraphLayout | null>(null);
  const [follow, setFollowState] = useState(true);
  const followRef = useRef(true);
  const [ready, setReady] = useState(false);
  const lastFrontier = useRef<string | null>(null);
  const lastWidth = useRef(0);
  const animTimer = useRef<number | undefined>(undefined);

  const setView = useCallback((v: View, animated = false) => {
    viewRef.current = v;
    setViewState(v);
    window.clearTimeout(animTimer.current);
    setAnimate(animated);
    if (animated) animTimer.current = window.setTimeout(() => setAnimate(false), 320);
  }, []);

  const setFollow = useCallback((on: boolean) => {
    followRef.current = on;
    setFollowState(on);
  }, []);

  // ——— encuadres ———
  const fitView = useCallback((l: GraphLayout, s: { w: number; h: number }): View => {
    const k = clampK(Math.min((s.w - PAD) / l.width, (s.h - PAD) / l.height, 1));
    return { k, x: (s.w - l.width * k) / 2, y: (s.h - l.height * k) / 2 };
  }, []);

  /** Ubica una caja (coords del lienzo) en el viewport con zoom k; el eje vertical sigue el tronco. */
  const viewFor = useCallback((l: GraphLayout, s: { w: number; h: number }, box: { x: number; y: number; w: number; h: number }, k: number, anchor: number): View => {
    let x: number;
    if (l.width * k <= s.w - PAD) x = (s.w - l.width * k) / 2;
    else {
      x = s.w * anchor - (box.x + box.w / 2) * k;
      x = Math.min(0, Math.max(s.w - l.width * k, x));
    }
    let y: number;
    if (l.height * k <= s.h - PAD) y = (s.h - l.height * k) / 2;
    else {
      y = s.h / 2 - l.trunkY * k;
      y = Math.min(0, Math.max(s.h - l.height * k, y));
    }
    return { x, y, k };
  }, []);

  const latestTurnView = useCallback(
    (l: GraphLayout, s: { w: number; h: number }, k: number): View | null => {
      const box = l.latestTurn !== null ? unionOf(l.boxes, turnPrefix(l.latestTurn)) : null;
      const target = box ?? (l.frontier ? l.boxes.get(l.frontier) : undefined);
      return target ? viewFor(l, s, target, k, 0.5) : null;
    },
    [viewFor],
  );

  const frontierView = useCallback(
    (l: GraphLayout, s: { w: number; h: number }, k: number): View | null => {
      const f = l.frontier ? l.boxes.get(l.frontier) : undefined;
      return f ? viewFor(l, s, f, k, 0.68) : null;
    },
    [viewFor],
  );

  const doFit = useCallback(() => {
    const l = layoutRef.current;
    if (l) setView(fitView(l, vpRef.current), true);
  }, [fitView, setView]);

  const doLatest = useCallback(() => {
    const l = layoutRef.current;
    if (!l) return;
    const v = latestTurnView(l, vpRef.current, 1);
    if (v) setView(v, true);
    setFollow(true);
  }, [latestTurnView, setView, setFollow]);

  const zoomAt = useCallback(
    (factor: number, px: number, py: number, animated: boolean) => {
      const v = viewRef.current;
      const k = clampK(v.k * factor);
      const r = k / v.k;
      setView({ k, x: px - (px - v.x) * r, y: py - (py - v.y) * r }, animated);
    },
    [setView],
  );
  const zoomCenter = useCallback(
    (factor: number) => zoomAt(factor, vpRef.current.w / 2, vpRef.current.h / 2, true),
    [zoomAt],
  );
  const zoomReset = useCallback(() => zoomCenter(1 / viewRef.current.k), [zoomCenter]);

  const panBy = useCallback(
    (dx: number, dy: number, animated = false) => {
      const v = viewRef.current;
      setView({ ...v, x: v.x + dx, y: v.y + dy }, animated);
      setFollow(false);
    },
    [setView, setFollow],
  );

  // ——— layout del grafo + vista inicial + modo seguir ———
  const onLayout = useCallback((l: GraphLayout) => {
    layoutRef.current = l;
    setLayout(l);
  }, []);

  useLayoutEffect(() => {
    const el = viewportRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => {
      const s = { w: el.clientWidth, h: el.clientHeight };
      vpRef.current = s;
      setVp(s);
    });
    ro.observe(el);
    const s = { w: el.clientWidth, h: el.clientHeight };
    vpRef.current = s;
    setVp(s);
    return () => ro.disconnect();
  }, []);

  useLayoutEffect(() => {
    if (!layout || layout.boxes.size === 0 || vp.w === 0) return;
    if (!ready) {
      // Al abrir: todo si entra a ≥70 %; si no, el último turno al 100 %.
      const fit = fitView(layout, vp);
      const v = fit.k >= 0.7 ? fit : (latestTurnView(layout, vp, 1) ?? fit);
      setView(v);
      setReady(true);
      lastFrontier.current = layout.frontier;
      lastWidth.current = layout.width;
      return;
    }
    if (layout.frontier !== lastFrontier.current || layout.width !== lastWidth.current) {
      const grew = layout.frontier !== lastFrontier.current;
      lastFrontier.current = layout.frontier;
      lastWidth.current = layout.width;
      if (grew && followRef.current) {
        const v = frontierView(layout, vp, viewRef.current.k);
        if (v) setView(v, true);
      }
    }
  }, [layout, vp, ready, fitView, latestTurnView, frontierView, setView]);

  // ——— rueda: desplazar; con ⌘/Ctrl (o pellizco de trackpad) hace zoom ———
  useEffect(() => {
    const el = viewportRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? el.clientHeight : 1;
      const dx = e.deltaX * unit;
      const dy = e.deltaY * unit;
      if (e.ctrlKey || e.metaKey) {
        const r = el.getBoundingClientRect();
        const d = Math.max(-60, Math.min(60, dy));
        zoomAt(Math.exp(-d * 0.008), e.clientX - r.left, e.clientY - r.top, false);
      } else if (e.shiftKey && dx === 0) panBy(-dy, 0);
      else panBy(-dx, -dy);
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, [zoomAt, panBy]);

  // ——— teclado: flechas mueven, + / − zoom, 0 encuadra ———
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey || isTyping(e.target)) return;
      const step = e.shiftKey ? 240 : 80;
      const k = e.key;
      if (k === "ArrowLeft") panBy(step, 0, true);
      else if (k === "ArrowRight") panBy(-step, 0, true);
      else if (k === "ArrowUp") panBy(0, step, true);
      else if (k === "ArrowDown") panBy(0, -step, true);
      else if (k === "+" || k === "=") zoomCenter(1.2);
      else if (k === "-" || k === "_") zoomCenter(1 / 1.2);
      else if (k === "0") doFit();
      else return;
      e.preventDefault();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [panBy, zoomCenter, doFit]);

  // ——— arrastre con mouse/touch y pellizco con dos dedos ———
  const pointers = useRef(new Map<number, { x: number; y: number }>());
  const drag = useRef<{ id: number; sx: number; sy: number; vx: number; vy: number; moved: boolean } | null>(null);
  const pinch = useRef<{ dist: number; k: number; mx: number; my: number; vx: number; vy: number } | null>(null);
  const suppressClick = useRef(false);
  const [dragging, setDragging] = useState(false);

  const onPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.pointerType === "mouse" && e.button !== 0) return;
    if ((e.target as Element).closest("[data-no-pan]")) return;
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const v = viewRef.current;
    if (pointers.current.size === 1) {
      drag.current = { id: e.pointerId, sx: e.clientX, sy: e.clientY, vx: v.x, vy: v.y, moved: false };
    } else if (pointers.current.size === 2) {
      const [a, b] = [...pointers.current.values()];
      if (!a || !b) return;
      const r = e.currentTarget.getBoundingClientRect();
      pinch.current = { dist: Math.hypot(a.x - b.x, a.y - b.y), k: v.k, mx: (a.x + b.x) / 2 - r.left, my: (a.y + b.y) / 2 - r.top, vx: v.x, vy: v.y };
      drag.current = null;
    }
  };

  const onPointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (!pointers.current.has(e.pointerId)) return;
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const p = pinch.current;
    if (p && pointers.current.size >= 2) {
      const [a, b] = [...pointers.current.values()];
      if (!a || !b) return;
      const k = clampK(p.k * (Math.hypot(a.x - b.x, a.y - b.y) / Math.max(1, p.dist)));
      const r = k / p.k;
      setView({ k, x: p.mx - (p.mx - p.vx) * r, y: p.my - (p.my - p.vy) * r });
      suppressClick.current = true;
      return;
    }
    const d = drag.current;
    if (!d || d.id !== e.pointerId) return;
    const dx = e.clientX - d.sx;
    const dy = e.clientY - d.sy;
    if (!d.moved) {
      if (Math.hypot(dx, dy) < 4) return;
      d.moved = true;
      e.currentTarget.setPointerCapture(e.pointerId);
      setDragging(true);
      setFollow(false);
    }
    setView({ ...viewRef.current, x: d.vx + dx, y: d.vy + dy });
  };

  const endPointer = (e: ReactPointerEvent<HTMLDivElement>) => {
    pointers.current.delete(e.pointerId);
    if (pointers.current.size < 2) pinch.current = null;
    const d = drag.current;
    if (d && d.id === e.pointerId) {
      if (d.moved) suppressClick.current = true;
      drag.current = null;
      setDragging(false);
    }
    if (suppressClick.current) window.setTimeout(() => (suppressClick.current = false), 0);
  };

  // ——— minimapa ———
  const mini = layout && layout.width > 0 ? Math.min(MINI_W / layout.width, MINI_H / layout.height) : 0;
  const miniDrag = useRef(false);
  const miniMove = (e: ReactPointerEvent<SVGSVGElement>) => {
    if (!layout || mini === 0) return;
    const r = e.currentTarget.getBoundingClientRect();
    const cx = (e.clientX - r.left) / mini;
    const cy = (e.clientY - r.top) / mini;
    const v = viewRef.current;
    setView({ k: v.k, x: vpRef.current.w / 2 - cx * v.k, y: vpRef.current.h / 2 - cy * v.k });
    setFollow(false);
  };

  const k = view.k;
  // Grilla de puntos: al alejar, duplica el paso para que no se vuelva ruido.
  let grid = 22 * k;
  while (grid < 14) grid *= 2;

  return (
    <>
      <header className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2 border-b border-line bg-card px-5 py-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-baseline gap-x-3">
            <h2 id="qtree-title" className="font-display text-xl leading-tight text-ink">
              {es.tree.heading}
            </h2>
            <span className="text-[12px] text-ink-mute">{es.tree.subheading}</span>
          </div>
          <div className="mt-1 flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-ink-mute">
            <LegendItem color={CHOSEN} label={es.tree.legendChosen} />
            <LegendItem color={DROPPED} dashed label={es.tree.legendDropped} />
            <LegendItem color={ALERT} label={es.tree.legendAlert} />
            <LegendItem color={CHOSEN} dashed label={es.tree.legendPending} />
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-1.5" role="toolbar" aria-label={es.tree.controls}>
          <ToolButton onClick={() => zoomCenter(1 / 1.2)} label={es.tree.zoomOut} testId="tree-zoom-out">
            <Icon d="M5 12h14" />
          </ToolButton>
          <button
            type="button"
            onClick={zoomReset}
            title={es.tree.zoomReset}
            aria-label={es.tree.zoomLevel(Math.round(k * 100))}
            data-testid="tree-zoom-level"
            className="h-8 w-14 rounded-lg border border-line bg-white text-[12px] font-semibold text-ink tabular-nums hover:border-brand hover:text-brand-deep"
          >
            {Math.round(k * 100)}%
          </button>
          <ToolButton onClick={() => zoomCenter(1.2)} label={es.tree.zoomIn} testId="tree-zoom-in">
            <Icon d="M12 5v14M5 12h14" />
          </ToolButton>
          <span className="mx-1 h-5 w-px bg-line" aria-hidden />
          <ToolButton onClick={doFit} label={es.tree.fit} testId="tree-fit">
            <Icon d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5" />
            {es.tree.fit}
          </ToolButton>
          <ToolButton onClick={doLatest} label={es.tree.latest} testId="tree-latest">
            <Icon d="M5 12h12M13 7l5 5-5 5M20 5v14" />
            {es.tree.latest}
          </ToolButton>
          <ToolButton onClick={() => setFollow(!follow)} label={es.tree.follow} title={es.tree.followTitle} pressed={follow} testId="tree-follow">
            <span className={`h-2 w-2 rounded-full ${follow ? "animate-pulse bg-brand" : "bg-line"}`} aria-hidden />
            {es.tree.follow}
          </ToolButton>
          <span className="mx-1 h-5 w-px bg-line" aria-hidden />
          <button
            ref={closeRef}
            type="button"
            onClick={onClose}
            aria-label={es.tree.close}
            title={es.tree.close}
            className="grid h-8 w-8 shrink-0 place-items-center rounded-lg border border-line bg-white text-ink-soft hover:border-brand hover:text-brand-deep"
          >
            <Icon d="M6 6l12 12M18 6 6 18" />
          </button>
        </div>
      </header>

      <div
        ref={viewportRef}
        className={`qcanvas relative min-h-0 flex-1 overflow-hidden ${dragging ? "cursor-grabbing" : "cursor-grab"}`}
        style={{ backgroundSize: `${grid}px ${grid}px`, backgroundPosition: `${view.x}px ${view.y}px` }}
        aria-label={es.tree.canvasAria}
        data-testid="tree-canvas"
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={endPointer}
        onPointerCancel={endPointer}
        onClickCapture={(e) => {
          if (suppressClick.current) {
            e.stopPropagation();
            e.preventDefault();
          }
        }}
      >
        <div
          className={`qcanvas-layer ${animate ? "qcanvas-anim" : ""}`}
          style={{ transform: `translate(${view.x}px, ${view.y}px) scale(${k})`, opacity: ready ? 1 : 0 }}
          data-testid="tree-layer"
        >
          <QuestionTreeGraph snap={snap} onJump={onJump} onLayout={onLayout} />
        </div>

        <p className="pointer-events-none absolute top-3 left-4 rounded-md bg-card/85 px-2 py-1 text-[11px] text-ink-mute shadow-sm">{es.tree.hint}</p>

        {layout && mini > 0 && (layout.width * k > vp.w || layout.height * k > vp.h) && (
          <div data-no-pan className="absolute bottom-4 left-4 rounded-lg border border-line bg-card/95 p-1.5 shadow-md" data-testid="tree-minimap">
            <svg
              width={layout.width * mini}
              height={layout.height * mini}
              className="block cursor-pointer"
              role="img"
              aria-label={es.tree.minimap}
              onPointerDown={(e) => {
                miniDrag.current = true;
                e.currentTarget.setPointerCapture(e.pointerId);
                miniMove(e);
              }}
              onPointerMove={(e) => miniDrag.current && miniMove(e)}
              onPointerUp={() => (miniDrag.current = false)}
              onPointerCancel={() => (miniDrag.current = false)}
            >
              {[...layout.boxes].map(([id, b]) => (
                <rect key={id} x={b.x * mini} y={b.y * mini} width={Math.max(1.5, b.w * mini)} height={Math.max(1.5, b.h * mini)} rx={1} fill={MINI_FILL[b.kind]} />
              ))}
              <rect
                x={(-view.x / k) * mini}
                y={(-view.y / k) * mini}
                width={(vp.w / k) * mini}
                height={(vp.h / k) * mini}
                fill="rgba(14,124,134,0.08)"
                stroke={CHOSEN}
                strokeWidth={1.5}
                rx={2}
              />
            </svg>
          </div>
        )}
      </div>
    </>
  );
}
