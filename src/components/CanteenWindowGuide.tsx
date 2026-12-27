import {
  forwardRef,
  useEffect,
  useId,
  useImperativeHandle,
  useRef,
  useState,
  type RefObject,
} from 'react';
import type { Stall } from '../domain';
import {
  computeWindowGuideCardLayout,
  formatSampleStallLabel,
  type WindowGuideBounds,
} from '../lib/canteen-window-guide';
import {
  dismissCanteenWindowGuide,
  hasSeenCanteenWindowGuide,
} from '../lib/model-guide-session';
import './canteen-window-guide.css';

export type CanteenWindowGuideHandle = {
  /** Imperatively sync projected 2D anchor from the WebGL animation loop without React re-renders. */
  syncProjection: (
    x: number,
    y: number,
    visible: boolean,
    sceneWidth: number,
    sceneHeight: number,
  ) => void;
};

type Props = {
  host: RefObject<HTMLDivElement | null>;
  sampleStall: Stall;
  canteenName: string;
  night: boolean;
  active: boolean;
  onSelectSample: (stallId: string) => void;
};

/**
 * 3D-anchored interactive onboarding callout shown upon entering a modeled indoor canteen,
 * inviting the visitor to tap/click any canteen window (highlighting a curated sample window)
 * to reveal dishes, real photos, and student reviews.
 */
export const CanteenWindowGuide = forwardRef<CanteenWindowGuideHandle, Props>(
  function CanteenWindowGuide(
    { host, sampleStall, canteenName, night, active, onSelectSample },
    ref,
  ) {
    const uid = useId().replace(/:/g, '');
    const [phase, setPhase] = useState<'shown' | 'closing' | 'hidden'>(() =>
      !hasSeenCanteenWindowGuide() && active ? 'shown' : 'hidden',
    );
    const closeTimer = useRef<number | null>(null);
    const layerRef = useRef<HTMLDivElement>(null);
    const svgRef = useRef<SVGSVGElement>(null);
    const pathRef = useRef<SVGPathElement>(null);
    const sparkleRef = useRef<SVGPathElement>(null);
    const beaconRef = useRef<HTMLButtonElement>(null);
    const cardRef = useRef<HTMLDivElement>(null);
    const lastSignature = useRef('');

    const startSmoothClose = (persist: boolean) => {
      if (persist) dismissCanteenWindowGuide();
      if (closeTimer.current !== null) {
        window.clearTimeout(closeTimer.current);
        closeTimer.current = null;
      }
      setPhase((current) => {
        if (current === 'hidden') return current;
        if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
          return 'hidden';
        }
        closeTimer.current = window.setTimeout(() => {
          closeTimer.current = null;
          setPhase('hidden');
        }, 230);
        return 'closing';
      });
    };

    useEffect(() => {
      if (!active) {
        if (phase === 'shown') {
          startSmoothClose(false);
        }
        return;
      }
      if (!hasSeenCanteenWindowGuide()) {
        if (closeTimer.current !== null) {
          window.clearTimeout(closeTimer.current);
          closeTimer.current = null;
        }
        lastSignature.current = '';
        setPhase('shown');
      }
    }, [active, sampleStall.id]);

    useEffect(() => {
      return () => {
        if (closeTimer.current !== null) window.clearTimeout(closeTimer.current);
      };
    }, []);

    useImperativeHandle(ref, () => ({
      syncProjection(x, y, inView, sceneWidth, sceneHeight) {
        const layer = layerRef.current;
        const beacon = beaconRef.current;
        const card = cardRef.current;
        const svg = svgRef.current;
        const path = pathRef.current;
        const sparkle = sparkleRef.current;
        if (!layer || !beacon || !card || !svg || !path || !sparkle) return;

        const rx = Math.round(x * 2) / 2;
        const ry = Math.round(y * 2) / 2;
        const rw = Math.round(sceneWidth);
        const rh = Math.round(sceneHeight);
        const signature = `${rx}/${ry}/${inView ? 1 : 0}/${rw}/${rh}`;
        if (lastSignature.current === signature) return;
        lastSignature.current = signature;

        if (!inView || rw <= 0 || rh <= 0) {
          layer.dataset.offscreen = 'true';
          return;
        }
        delete layer.dataset.offscreen;
        layer.dataset.ready = 'true';

        const mobile = window.matchMedia('(max-width: 700px)').matches;
        const map = host.current?.closest<HTMLElement>('.map-area');
        const mapStyle = map ? getComputedStyle(map) : null;
        const safeLeft =
          (mapStyle ? parseFloat(mapStyle.getPropertyValue('--model-overlay-left')) : 0) || 14;
        const safeTop =
          ((mapStyle ? parseFloat(mapStyle.getPropertyValue('--model-info-top')) : 0) || 88) + 28;
        const safeBottom =
          ((mapStyle ? parseFloat(mapStyle.getPropertyValue('--model-overlay-bottom')) : 0) ||
            (mobile ? 48 : 42)) + 10;

        const bounds: WindowGuideBounds = {
          width: rw,
          height: rh,
          safeLeft: mobile ? 10 : safeLeft,
          safeTop,
          safeBottom,
          safeRight: mobile ? 10 : 18,
        };

        const sceneRect = host.current?.getBoundingClientRect();
        const extraAvoid: Array<{ left: number; top: number; right: number; bottom: number }> = [];
        const loginCloud = document.querySelector<HTMLElement>('.login-guide-cloud-wrap');
        if (loginCloud && sceneRect) {
          const r = loginCloud.getBoundingClientRect();
          if (r.width > 0 && r.height > 0) {
            extraAvoid.push({
              left: r.left - sceneRect.left - 12,
              top: r.top - sceneRect.top - 12,
              right: r.right - sceneRect.left + 12,
              bottom: r.bottom - sceneRect.top + 12,
            });
          }
        }

        const cardWidth = card.offsetWidth || (mobile ? 222 : 254);
        const cardHeight = card.offsetHeight || (mobile ? 80 : 86);
        const layout = computeWindowGuideCardLayout(
          { x: rx, y: ry },
          bounds,
          { width: cardWidth, height: cardHeight },
          mobile,
          extraAvoid,
        );

        svg.setAttribute('viewBox', `0 0 ${rw} ${rh}`);
        path.setAttribute('d', layout.connectorPath);
        sparkle.setAttribute(
          'transform',
          `translate(${layout.sparkle.x} ${layout.sparkle.y})`,
        );

        beacon.style.transform = `translate3d(${rx}px, ${ry}px, 0) translate(-50%, -50%)`;
        card.style.transform = `translate3d(${layout.cardLeft}px, ${layout.cardTop}px, 0)`;
      },
    }));

    if (phase === 'hidden') return null;

    const sampleLabel = formatSampleStallLabel(sampleStall);

    const handlePickSample = () => {
      dismissCanteenWindowGuide();
      onSelectSample(sampleStall.id);
    };

    return (
      <div
        ref={layerRef}
        className={`cwg-layer${phase === 'closing' ? ' is-closing' : ''}`}
        data-night={night}
        role="region"
        aria-label={`${canteenName}窗口点击指引`}
      >
        <svg ref={svgRef} className="cwg-canvas" fill="none" aria-hidden="true">
          <defs>
            <linearGradient id={`${uid}-trail`} x1="0%" y1="0%" x2="100%" y2="100%">
              <stop offset="0%" stopColor={night ? '#d7b9f8' : '#b797cf'} />
              <stop offset="100%" stopColor={night ? '#ffe599' : '#f1a6c2'} />
            </linearGradient>
          </defs>
          <path
            ref={pathRef}
            className="cwg-trail"
            stroke={`url(#${uid}-trail)`}
            strokeWidth="2.1"
            strokeLinecap="round"
            strokeDasharray="5 5.5"
          />
          <path
            ref={sparkleRef}
            className="cwg-sparkle"
            d="M 0 -5.5 L 1.4 -1.4 L 5.5 0 L 1.4 1.4 L 0 5.5 L -1.4 1.4 L -5.5 0 L -1.4 -1.4 Z"
            fill={night ? '#ffe79e' : '#eab65c'}
          />
        </svg>

        {/* Pulsing interactive beacon anchored right on the sample 3D window */}
        <button
          ref={beaconRef}
          type="button"
          className="cwg-beacon"
          aria-label={`示例窗口：${sampleLabel}，点击查看窗口信息`}
          title={`点击查看「${sampleLabel}」窗口信息`}
          onPointerDown={(event) => event.stopPropagation()}
          onPointerUp={(event) => event.stopPropagation()}
          onClick={(event) => {
            event.stopPropagation();
            handlePickSample();
          }}
        >
          <span className="cwg-ripple" aria-hidden="true" />
          <span className="cwg-ripple is-delayed" aria-hidden="true" />
          <span className="cwg-core" aria-hidden="true" />
        </button>

        {/* Frosted paper / twilight callout card */}
        <div
          ref={cardRef}
          className="cwg-card"
          onPointerDown={(event) => event.stopPropagation()}
          onPointerUp={(event) => event.stopPropagation()}
        >
          <button
            type="button"
            className="cwg-card-action"
            onClick={(event) => {
              event.stopPropagation();
              handlePickSample();
            }}
          >
            <span className="cwg-icon" aria-hidden="true">
              <svg viewBox="0 0 42 42" fill="none">
                {/* Miniature canteen window awning + counter frame */}
                <rect
                  x="5"
                  y="7"
                  width="26"
                  height="21"
                  rx="3.5"
                  className="cwg-win-frame"
                />
                <path
                  d="M5 13.5h26M11.5 7v6.5M18 7v6.5M24.5 7v6.5"
                  className="cwg-win-awning"
                />
                <path d="M9.5 23h13" className="cwg-win-counter" />
                {/* Animated tap ripple + delicate cursor pointer */}
                <circle cx="24" cy="22" r="6" className="cwg-tap-ring" />
                <path
                  d="M24 21.5 L28.5 34.5 L30.8 29.8 L35.5 27.6 Z"
                  className="cwg-cursor"
                />
              </svg>
            </span>

            <span className="cwg-copy">
              <span className="cwg-badge">
                <span className="cwg-badge-dot" aria-hidden="true" />
                点击窗口看详情
              </span>
              <strong className="cwg-title">试试点一点「{sampleLabel}」</strong>
              <span className="cwg-subtitle">查看窗口菜品与同学评价</span>
            </span>
          </button>

          <button
            type="button"
            className="cwg-close"
            aria-label="知道了，关闭窗口提示"
            onClick={(event) => {
              event.stopPropagation();
              startSmoothClose(true);
            }}
          >
            ×
          </button>
        </div>
      </div>
    );
  },
);
