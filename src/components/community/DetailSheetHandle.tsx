export function DetailSheetHandle({
  expanded,
  onChange,
}: {
  expanded: boolean;
  onChange: (expanded: boolean) => void;
}) {
  return (
    <button
      type="button"
      className="detail-sheet-handle"
      aria-label={expanded ? '收起全屏详情' : '展开全屏详情'}
      aria-expanded={expanded}
      title="上下拖动调节高度，也可点击切换全屏"
      onClick={(event) => {
        // Pointer taps and drags are handled smoothly by DraggableDetailPanel;
        // keep keyboard activation (Enter / Space) working via detail === 0.
        if (event.detail === 0) onChange(!expanded);
      }}
      onKeyDown={(event) => {
        if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
          event.preventDefault();
          onChange(event.key === 'ArrowUp');
        }
      }}
    >
      <span aria-hidden="true" />
    </button>
  );
}
