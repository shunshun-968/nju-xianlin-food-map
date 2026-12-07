import { useRef, type PointerEvent } from 'react';

type Drag = {
  panel: HTMLElement;
  pointerId: number;
  startY: number;
  height: number;
  minimum: number;
  maximum: number;
  moved: boolean;
};

export function DetailSheetHandle({
  expanded,
  collapsed,
  onToggle,
  onResize,
  onClose,
}: {
  expanded: boolean;
  collapsed: boolean;
  onToggle: () => void;
  onResize: (height: number | 'collapsed') => void;
  onClose: () => void;
}) {
  const drag = useRef<Drag | null>(null);
  const suppressClick = useRef(false);

  function start(event: PointerEvent<HTMLButtonElement>) {
    if (!event.isPrimary || event.button !== 0) return;
    const panel = event.currentTarget.closest<HTMLElement>('.detail-panel');
    const tabs = panel?.querySelector('.detail-section-nav');
    if (!panel || !tabs) return;
    const bounds = panel.getBoundingClientRect();
    const maximum = window.visualViewport?.height ?? window.innerHeight;
    const padding = parseFloat(getComputedStyle(panel).paddingBottom) || 0;
    drag.current = {
      panel,
      pointerId: event.pointerId,
      startY: event.clientY,
      height: bounds.height,
      minimum: Math.min(maximum, Math.ceil(tabs.getBoundingClientRect().bottom - bounds.top + padding)),
      maximum,
      moved: false,
    };
    suppressClick.current = false;
    event.currentTarget.setPointerCapture(event.pointerId);
  }

  function move(event: PointerEvent<HTMLButtonElement>) {
    const current = drag.current;
    if (!current || current.pointerId !== event.pointerId) return;
    const delta = current.startY - event.clientY;
    if (!current.moved && Math.abs(delta) < 4) return;
    current.moved = true;
    const height = Math.min(current.maximum, Math.max(current.minimum, current.height + delta));
    current.panel.classList.add('is-dragging');
    current.panel.style.setProperty('--detail-drag-height', height + 'px');
  }

  function finish(event: PointerEvent<HTMLButtonElement>, cancelled = false) {
    const current = drag.current;
    if (!current || current.pointerId !== event.pointerId) return;
    drag.current = null;
    current.panel.classList.remove('is-dragging');
    current.panel.style.removeProperty('--detail-drag-height');
    suppressClick.current = current.moved || cancelled;
    if (cancelled || !current.moved) return;

    const height = current.height + current.startY - event.clientY;
    if (height < current.minimum - 30) onClose();
    else if (height <= current.minimum + 4) onResize('collapsed');
    else onResize(Math.min(current.maximum, height));
  }

  return (
    <button
      type="button"
      className="detail-sheet-handle"
      aria-label={collapsed ? '展开窗口详情' : expanded ? '恢复窗口详情高度' : '拖动或展开窗口详情'}
      aria-expanded={!collapsed}
      onPointerDown={start}
      onPointerMove={move}
      onPointerUp={(event) => finish(event)}
      onPointerCancel={(event) => finish(event, true)}
      onLostPointerCapture={(event) => finish(event, true)}
      onKeyDown={(event) => {
        if (event.key === 'ArrowDown') {
          event.preventDefault();
          if (collapsed) onClose();
          else onResize('collapsed');
        } else if (event.key === 'ArrowUp') {
          event.preventDefault();
          if (!expanded) onToggle();
        }
      }}
      onClick={(event) => {
        if (!suppressClick.current || event.detail === 0) onToggle();
        suppressClick.current = false;
      }}
    >
      <span aria-hidden="true" />
    </button>
  );
}
