import type { DetailSheetPosition } from '../DraggableDetailPanel';

export function DetailSheetHandle({
  expanded,
  collapsed,
  onPositionChange,
  onClose,
}: {
  expanded: boolean;
  collapsed: boolean;
  onPositionChange: (position: DetailSheetPosition) => void;
  onClose: () => void;
}) {
  return (
    <button
      type="button"
      className="detail-sheet-handle"
      aria-label={collapsed ? '展开窗口详情' : expanded ? '恢复窗口详情高度' : '拖动或展开窗口详情'}
      aria-expanded={!collapsed}
      title="上下拖动调节高度，也可点击切换全屏"
      onClick={(event) => {
        if (event.detail === 0) onPositionChange(expanded ? 'default' : 'expanded');
      }}
      onKeyDown={(event) => {
        if (event.key === 'ArrowDown') {
          event.preventDefault();
          if (collapsed) onClose();
          else onPositionChange('collapsed');
        } else if (event.key === 'ArrowUp') {
          event.preventDefault();
          onPositionChange('expanded');
        }
      }}
    >
      <span aria-hidden="true" />
    </button>
  );
}
