import { highlightTextParts, type FoodSearchResult } from '../lib/food-search';
import { UiIcon } from './UiIcon';

function HighlightedText({ text, query }: { text: string; query: string }) {
  const parts = highlightTextParts(text, query);
  return (
    <>
      {parts.map((part, idx) =>
        part.match ? (
          <mark key={idx} className="search-mark">
            {part.text}
          </mark>
        ) : (
          <span key={idx}>{part.text}</span>
        ),
      )}
    </>
  );
}

export function SearchResultCard({
  item,
  query,
  highlighted = false,
  onHighlight,
  onClearHighlight,
  onSelect,
}: {
  item: FoodSearchResult;
  query: string;
  highlighted?: boolean;
  onHighlight?: () => void;
  onClearHighlight?: () => void;
  onSelect: () => void;
}) {
  return (
    <button
      type="button"
      className={`search-result-card${highlighted ? ' is-highlighted' : ''}`}
      data-place-id={item.venueId}
      data-floor-id={item.floorId}
      data-stall-id={item.stallId}
      onPointerEnter={(e) => {
        if (e.pointerType === 'mouse') onHighlight?.();
      }}
      onPointerLeave={(e) => {
        if (e.pointerType === 'mouse') onClearHighlight?.();
      }}
      onFocus={(e) => {
        if (e.currentTarget.matches(':focus-visible')) onHighlight?.();
      }}
      onBlur={() => requestAnimationFrame(() => onClearHighlight?.())}
      onClick={onSelect}
    >
      <span className={`venue-icon search-result-icon ${item.venueKind}`}>
        <UiIcon name={item.venueKind === 'cart' ? 'cart' : 'building'} size={20} />
      </span>
      <span className="search-result-copy">
        <span className="search-result-meta">
          <span className="search-canteen-badge">
            <HighlightedText text={item.canteenName} query={query} />
          </span>
          {item.buildingName && (
            <span className="search-building-name">
              <HighlightedText text={item.buildingName} query={query} />
            </span>
          )}
        </span>
        <strong className="search-result-window">
          <HighlightedText text={item.windowName} query={query} />
        </strong>
        {item.matchedFoods.length > 0 && (
          <span className="search-food-tags">
            {item.matchedFoods.map((food) => (
              <span key={food} className="search-food-tag">
                <HighlightedText text={food} query={query} />
              </span>
            ))}
          </span>
        )}
      </span>
      <span className="venue-arrow" aria-hidden="true">
        <UiIcon name="chevron-right" size={17} />
      </span>
    </button>
  );
}
