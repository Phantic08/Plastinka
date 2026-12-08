import React, { useRef, useState } from 'react';
import { Minus, Plus, X } from 'lucide-react';
import type { SafeAreaInsets, UiLanguage, WidgetPosition } from '../types/aura';
import { getLocale } from '../utils/i18n';

interface DraggableWidgetProps {
  id: string;
  label: string;
  lang?: UiLanguage;
  editMode: boolean;
  defaultPos: WidgetPosition;
  savedPos?: WidgetPosition;
  autoScale?: number;
  userScale?: number;
  userOpacity?: number;
  safeArea: SafeAreaInsets;
  zIndex?: number;
  onMove: (id: string, pos: WidgetPosition) => void;
  onResize: (id: string, nextScale: number) => void;
  onHide?: () => void;
  children: React.ReactNode;
}

export const DraggableWidget: React.FC<DraggableWidgetProps> = ({
  id,
  label,
  lang,
  editMode,
  defaultPos,
  savedPos,
  autoScale = 1,
  userScale = 1,
  userOpacity = 1,
  safeArea,
  zIndex = 10,
  onMove,
  onResize,
  onHide,
  children,
}) => {
  const t = getLocale(lang);
  const pos = savedPos ?? defaultPos;
  const effectiveScale = Math.max(0.45, Math.min(1.65, autoScale * userScale));

  const [dragging, setDragging] = useState(false);
  const [resizing, setResizing] = useState(false);
  const dragStartRef = useRef<{ mx: number; my: number; sx: number; sy: number } | null>(null);
  const resizeStartRef = useRef<{ mx: number; my: number; startScale: number } | null>(null);

  const clampToSafe = (xPct: number, yPct: number): WidgetPosition => {
    const minX = ((safeArea.left + 32) / Math.max(1, window.innerWidth)) * 100;
    const maxX = ((window.innerWidth - safeArea.right - 32) / Math.max(1, window.innerWidth)) * 100;
    const minY = ((safeArea.top + 28) / Math.max(1, window.innerHeight)) * 100;
    const maxY = ((window.innerHeight - safeArea.bottom - 28) / Math.max(1, window.innerHeight)) * 100;
    return {
      x: Number(Math.min(maxX, Math.max(minX, xPct)).toFixed(2)),
      y: Number(Math.min(maxY, Math.max(minY, yPct)).toFixed(2)),
    };
  };

  const handleDragDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!editMode) return;
    const target = e.target as HTMLElement;
    if (target.closest('button, input, select, a, [data-resize-handle="true"]')) return;

    e.stopPropagation();
    e.currentTarget.setPointerCapture(e.pointerId);
    setDragging(true);
    dragStartRef.current = { mx: e.clientX, my: e.clientY, sx: pos.x, sy: pos.y };
  };

  const handleDragMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (resizing && resizeStartRef.current) {
      const delta = (e.clientX - resizeStartRef.current.mx + (e.clientY - resizeStartRef.current.my)) / 360;
      const next = Math.max(0.55, Math.min(1.55, resizeStartRef.current.startScale + delta));
      onResize(id, Number(next.toFixed(2)));
      return;
    }

    if (!dragging || !dragStartRef.current) return;
    const dxPct = ((e.clientX - dragStartRef.current.mx) / window.innerWidth) * 100;
    const dyPct = ((e.clientY - dragStartRef.current.my) / window.innerHeight) * 100;
    onMove(id, clampToSafe(dragStartRef.current.sx + dxPct, dragStartRef.current.sy + dyPct));
  };

  const handleDragUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (dragging || resizing) {
      setDragging(false);
      setResizing(false);
      dragStartRef.current = null;
      resizeStartRef.current = null;
      try {
        e.currentTarget.releasePointerCapture(e.pointerId);
      } catch { }
    }
  };

  const handleResizeDown = (e: React.PointerEvent<HTMLDivElement>) => {
    e.stopPropagation();
    e.currentTarget.parentElement?.setPointerCapture(e.pointerId);
    setResizing(true);
    resizeStartRef.current = { mx: e.clientX, my: e.clientY, startScale: userScale };
  };

  return (
    <div
      onPointerDown={handleDragDown}
      onPointerMove={handleDragMove}
      onPointerUp={handleDragUp}
      className={editMode ? 'edit-widget-frame' : undefined}
      style={{
        position: 'fixed',
        left: `${pos.x}%`,
        top: `${pos.y}%`,
        transform: `translate(-50%, -50%) scale(${effectiveScale})`,
        transformOrigin: 'center center',
        opacity: userOpacity,
        zIndex: dragging || resizing ? 48 : zIndex,
        touchAction: 'none',
      }}
    >
      {editMode && (
        <div
          style={{
            position: 'absolute',
            top: -30,
            left: 0,
            display: 'inline-flex',
            alignItems: 'center',
            gap: 4,
            padding: '3px 7px',
            borderRadius: 999,
            background: 'rgba(10, 12, 18, 0.94)',
            border: '1px solid rgba(var(--accent-rgb), 0.78)',
            fontSize: 10.5,
            fontWeight: 700,
            color: '#fff',
            whiteSpace: 'nowrap',
            zIndex: 10,
          }}
        >
          <span>✥ {label}</span>
          <button
            title={t.shrinkWidget}
            onClick={(e) => {
              e.stopPropagation();
              onResize(id, Number(Math.max(0.55, userScale - 0.1).toFixed(2)));
            }}
            style={{ width: 18, height: 18, borderRadius: '50%', border: 'none', background: 'rgba(255,255,255,0.14)', color: '#fff', cursor: 'pointer', display: 'grid', placeItems: 'center' }}
          >
            <Minus size={10} />
          </button>
          <span style={{ fontSize: 10, opacity: 0.8 }}>{Math.round(userScale * 100)}%</span>
          <button
            title={t.enlargeWidget}
            onClick={(e) => {
              e.stopPropagation();
              onResize(id, Number(Math.min(1.55, userScale + 0.1).toFixed(2)));
            }}
            style={{ width: 18, height: 18, borderRadius: '50%', border: 'none', background: 'rgba(255,255,255,0.14)', color: '#fff', cursor: 'pointer', display: 'grid', placeItems: 'center' }}
          >
            <Plus size={10} />
          </button>
          {onHide && (
            <button
              title={t.hideWidget}
              onClick={(e) => {
                e.stopPropagation();
                onHide();
              }}
              style={{ width: 18, height: 18, borderRadius: '50%', border: 'none', background: 'rgba(248,113,113,0.35)', color: '#fecaca', cursor: 'pointer', display: 'grid', placeItems: 'center', marginLeft: 2 }}
            >
              <X size={10} />
            </button>
          )}
        </div>
      )}

      {children}

      {/* Drag-to-resize corner handle in Edit Mode */}
      {editMode && (
        <div
          data-resize-handle="true"
          title={t.dragResize}
          onPointerDown={handleResizeDown}
          style={{
            position: 'absolute',
            right: -8,
            bottom: -8,
            width: 18,
            height: 18,
            borderRadius: 6,
            background: 'var(--accent)',
            border: '2px solid #ffffff',
            cursor: 'nwse-resize',
            boxShadow: '0 2px 10px rgba(0,0,0,0.55)',
            zIndex: 12,
          }}
        />
      )}
    </div>
  );
};
