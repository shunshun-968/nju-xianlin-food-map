import { useRef } from 'react';

export function DetailSheetHandle({
  expanded,
  onChange,
}: {
  expanded: boolean;
  onChange: (expanded: boolean) => void;
}) {
  const startY = useRef<number | null>(null);
  const swiped = useRef(false);

  return (
    <button
      type="button"
      className="detail-sheet-handle"
      aria-label={expanded ? '收起全屏详情' : '展开全屏详情'}
      aria-expanded={expanded}
      onPointerDown={(event) => {
        startY.current = event.clientY;
        swiped.current = false;
        event.currentTarget.setPointerCapture(event.pointerId);
      }}
      onPointerCancel={() => {
        startY.current = null;
      }}
      onPointerUp={(event) => {
        if (startY.current === null) return;
        const delta = event.clientY - startY.current;
        startY.current = null;
        if (Math.abs(delta) < 28) return;
        swiped.current = true;
        onChange(delta < 0);
      }}
      onClick={(event) => {
        if (!swiped.current || event.detail === 0) onChange(!expanded);
        swiped.current = false;
      }}
    >
      <span aria-hidden="true" />
    </button>
  );
}
