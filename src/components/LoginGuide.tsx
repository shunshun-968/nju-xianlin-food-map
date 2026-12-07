import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { computeLoginGuideLayout, type LoginGuideLayout } from '../lib/login-guide-layout';
import { dismissLoginGuide, hasSeenLoginGuide } from '../lib/model-guide-session';
import './login-guide.css';

type Props = {
  /** Only active on the first-page campus view when signed out and header is visible. */
  active: boolean;
  night: boolean;
  onOpenLogin: () => void;
};

/**
 * Cloud + curly dashed trail + paper airplane onboarding guide pointing at the header
 * login button on a device/browser's very first visit to the campus map.
 */
export function LoginGuide({ active, night, onOpenLogin }: Props) {
  const uid = useId().replace(/:/g, '');
  const [phase, setPhase] = useState<'shown' | 'closing' | 'done'>(() =>
    hasSeenLoginGuide() ? 'done' : 'shown',
  );
  const [measured, setMeasured] = useState<{
    layout: LoginGuideLayout;
    viewport: { width: number; height: number };
  } | null>(null);
  const cloudRef = useRef<HTMLDivElement>(null);
  const closeTimer = useRef<number | null>(null);

  const dismiss = useCallback(() => {
    setPhase((current) => {
      if (current !== 'shown') return current;
      dismissLoginGuide();
      if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
        return 'done';
      }
      closeTimer.current = window.setTimeout(() => setPhase('done'), 220);
      return 'closing';
    });
  }, []);

  useEffect(() => {
    return () => {
      if (closeTimer.current !== null) window.clearTimeout(closeTimer.current);
    };
  }, []);

  const visible = active && phase !== 'done';

  useLayoutEffect(() => {
    if (!visible) return;
    let raf = 0;
    let raf2 = 0;

    const measure = () => {
      const target = document.querySelector<HTMLElement>('.header .account-entry');
      if (!target) {
        setMeasured(null);
        return;
      }
      const rect = target.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0 || rect.bottom <= 0) {
        setMeasured(null);
        return;
      }
      const viewport = { width: window.innerWidth, height: window.innerHeight };
      setMeasured({
        viewport,
        layout: computeLoginGuideLayout(
          {
            left: rect.left,
            top: rect.top,
            right: rect.right,
            bottom: rect.bottom,
            width: rect.width,
            height: rect.height,
          },
          viewport,
        ),
      });
    };

    const scheduleMeasure = () => {
      cancelAnimationFrame(raf);
      cancelAnimationFrame(raf2);
      raf = requestAnimationFrame(() => {
        measure();
        raf2 = requestAnimationFrame(measure);
      });
    };

    measure();
    const header = document.querySelector<HTMLElement>('#floating-header');
    const target = document.querySelector<HTMLElement>('.header .account-entry');
    const observer =
      typeof ResizeObserver !== 'undefined' ? new ResizeObserver(scheduleMeasure) : null;
    if (observer && header) observer.observe(header);
    if (observer && target) observer.observe(target);

    window.addEventListener('resize', scheduleMeasure);
    window.addEventListener('foodmap:overlays', scheduleMeasure);
    header?.addEventListener('transitionend', scheduleMeasure);
    return () => {
      cancelAnimationFrame(raf);
      cancelAnimationFrame(raf2);
      observer?.disconnect();
      window.removeEventListener('resize', scheduleMeasure);
      window.removeEventListener('foodmap:overlays', scheduleMeasure);
      header?.removeEventListener('transitionend', scheduleMeasure);
    };
  }, [visible, night]);

  useEffect(() => {
    if (!active || phase !== 'shown') return;

    const onPointerDown = (event: PointerEvent) => {
      const node = event.target as Element | null;
      if (!node) return;
      // Keep the guide open when toggling Day/Night so users can inspect both themes.
      if (node.closest('.theme-toggle')) return;
      // Cloud click & close button handle dismissal themselves.
      if (cloudRef.current?.contains(node)) return;
      // Clicking the login button or anywhere else on the page marks the guide seen.
      dismiss();
    };

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !event.repeat && !event.defaultPrevented) {
        event.preventDefault();
        event.stopImmediatePropagation();
        dismiss();
      }
    };

    window.addEventListener('pointerdown', onPointerDown, true);
    window.addEventListener('keydown', onKeyDown, true);
    return () => {
      window.removeEventListener('pointerdown', onPointerDown, true);
      window.removeEventListener('keydown', onKeyDown, true);
    };
  }, [active, phase, dismiss]);

  if (!visible || !measured) return null;

  const { layout, viewport } = measured;
  const { cloud, plane, targetRing, trailPath } = layout;

  // Hand-drawn puffy cloud silhouette (matches the cute asymmetric watercolor reference).
  const cloudPath =
    'M 54 128 C 29 129, 14 112, 18 93 C 20 82, 28 74, 37 71 C 34 55, 47 41, 63 44 C 71 21, 102 12, 126 22 C 142 29, 151 42, 153 55 C 169 49, 190 56, 196 72 C 201 83, 197 92, 206 98 C 218 107, 214 127, 196 130 C 185 132, 175 128, 168 131 C 154 139, 134 139, 121 132 C 107 141, 82 141, 69 131 C 64 129, 59 128, 54 128 Z';

  return createPortal(
    <div
      className={`login-guide-layer${phase === 'closing' ? ' is-closing' : ''}`}
      data-night={night}
      aria-live="polite"
    >
      {/* Subtle glowing halo framing the login button */}
      <div
        className="login-guide-target-ring"
        style={{
          left: targetRing.left,
          top: targetRing.top,
          width: targetRing.width,
          height: targetRing.height,
        }}
        aria-hidden="true"
      />

      {/* Full-viewport vector layer for the curly dashed trail & paper airplane */}
      <svg
        className="login-guide-canvas"
        width={viewport.width}
        height={viewport.height}
        viewBox={`0 0 ${viewport.width} ${viewport.height}`}
        fill="none"
        aria-hidden="true"
      >
        <defs>
          {/* Day paper-airplane warm butter-yellow gradients */}
          <linearGradient id={`${uid}-plane-top-day`} x1="0%" y1="0%" x2="100%" y2="100%">
            <stop offset="0%" stopColor="#fff7cc" />
            <stop offset="100%" stopColor="#ffe28a" />
          </linearGradient>
          <linearGradient id={`${uid}-plane-bot-day`} x1="0%" y1="0%" x2="100%" y2="100%">
            <stop offset="0%" stopColor="#ffecaa" />
            <stop offset="100%" stopColor="#ffd16b" />
          </linearGradient>

          {/* Night paper-airplane moonlit pale-gold & lavender-silver gradients */}
          <linearGradient id={`${uid}-plane-top-night`} x1="0%" y1="0%" x2="100%" y2="100%">
            <stop offset="0%" stopColor="#fff6d4" />
            <stop offset="100%" stopColor="#f2cb72" />
          </linearGradient>
          <linearGradient id={`${uid}-plane-bot-night`} x1="0%" y1="0%" x2="100%" y2="100%">
            <stop offset="0%" stopColor="#e8d8ff" />
            <stop offset="100%" stopColor="#b59ee6" />
          </linearGradient>

          <filter id={`${uid}-plane-glow`} x="-40%" y="-40%" width="180%" height="180%">
            <feGaussianBlur stdDeviation="3.2" result="blur" />
            <feMerge>
              <feMergeNode in="blur" />
              <feMergeNode in="SourceGraphic" />
            </feMerge>
          </filter>
        </defs>

        {/* Curly looping dashed flight path */}
        <path
          className="login-guide-trail"
          d={trailPath}
          stroke={night ? '#b7c7f7' : '#9bb3cf'}
          strokeWidth={night ? 2.4 : 2.5}
          strokeLinecap="round"
          strokeLinejoin="round"
          strokeDasharray="6 6.5"
        />

        {/* Origami paper airplane oriented cleanly toward the login button */}
        <g
          className="login-guide-plane-anchor"
          transform={`translate(${plane.x} ${plane.y}) rotate(${plane.angleDeg}) scale(${plane.scale})`}
        >
          <g
            className="login-guide-plane-bob"
            filter={night ? `url(#${uid}-plane-glow)` : undefined}
          >
            {/* Subtle sparkle ticks trailing the wings (matches Figure 2) */}
            <line
              x1="-19"
              y1="-12"
              x2="-13"
              y2="-15"
              stroke={night ? '#ffe599' : '#f1cf88'}
              strokeWidth="2.1"
              strokeLinecap="round"
            />
            <line
              x1="-14"
              y1="14"
              x2="-8"
              y2="16"
              stroke={night ? '#d8c2ff' : '#f1cf88'}
              strokeWidth="2.1"
              strokeLinecap="round"
            />
            {night && (
              <path
                d="M -22 3 l 1.6 3.2 3.2 1.6 -3.2 1.6 -1.6 3.2 -1.6 -3.2 -3.2 -1.6 3.2 -1.6 Z"
                fill="#ffe9a6"
                opacity="0.9"
              />
            )}

            {/* Underside keel triangle (pale blue in day, indigo-silver in night) */}
            <path
              d="M -11 2 L -6 11 L 1 4 Z"
              fill={night ? '#859bd4' : '#bfd5ea'}
              stroke={night ? '#e8d7a8' : '#e0b363'}
              strokeWidth="1.2"
              strokeLinejoin="round"
            />
            {/* Inner center fold shadow */}
            <path
              d="M -11 2 L 22 0 L -6 11 Z"
              fill={night ? '#c8a65a' : '#e8bd67'}
              opacity="0.72"
            />
            {/* Upper/left wing */}
            <path
              d="M -17 -9 L 22 0 L -11 2 Z"
              fill={`url(#${uid}-plane-top-${night ? 'night' : 'day'})`}
              stroke={night ? '#fff1bf' : '#e2b262'}
              strokeWidth="1.45"
              strokeLinejoin="round"
            />
            {/* Lower/right wing */}
            <path
              d="M -11 2 L 22 0 L -4 14 Z"
              fill={`url(#${uid}-plane-bot-${night ? 'night' : 'day'})`}
              stroke={night ? '#d6c6f5' : '#dfb05f'}
              strokeWidth="1.45"
              strokeLinejoin="round"
            />
            {/* Crisp center ridge highlight */}
            <path
              d="M -11 2 L 21 0"
              stroke={night ? '#fffaf0' : '#fff8df'}
              strokeWidth="1"
              strokeLinecap="round"
              opacity="0.85"
            />
          </g>
        </g>
      </svg>

      {/* Interactive watercolor/starry cloud bubble */}
      <div
        ref={cloudRef}
        className="login-guide-cloud-wrap"
        role="dialog"
        aria-label="首次登录导览"
        style={{
          left: cloud.left,
          top: cloud.top,
          width: cloud.width,
          height: cloud.height,
        }}
      >
        <button
          type="button"
          className="login-guide-cloud-btn"
          aria-label="快来登录吧，点击前往登录"
          onClick={() => {
            dismiss();
            onOpenLogin();
          }}
        >
          <svg
            className="login-guide-cloud-svg"
            viewBox="0 0 228 152"
            fill="none"
            aria-hidden="true"
          >
            <defs>
              <clipPath id={`${uid}-cloud-clip`}>
                <path d={cloudPath} />
              </clipPath>

              {/* Soft crayon-textured displacement for organic hand-painted outline */}
              <filter id={`${uid}-crayon`} x="-10%" y="-10%" width="120%" height="120%">
                <feTurbulence
                  type="fractalNoise"
                  baseFrequency="0.09"
                  numOctaves="2"
                  seed="7"
                  result="noise"
                />
                <feDisplacementMap
                  in="SourceGraphic"
                  in2="noise"
                  scale="1.7"
                  xChannelSelector="R"
                  yChannelSelector="G"
                />
              </filter>

              <filter id={`${uid}-soft-blur`} x="-35%" y="-35%" width="170%" height="170%">
                <feGaussianBlur stdDeviation="8" />
              </filter>

              <filter id={`${uid}-cheek-blur`} x="-40%" y="-40%" width="180%" height="180%">
                <feGaussianBlur stdDeviation="2.6" />
              </filter>

              {/* Day outline pastel pink-to-sky-blue gradient */}
              <linearGradient id={`${uid}-stroke-day`} x1="15%" y1="10%" x2="85%" y2="95%">
                <stop offset="0%" stopColor="#f3a9c4" />
                <stop offset="48%" stopColor="#9ec9f2" />
                <stop offset="100%" stopColor="#f2b2ca" />
              </linearGradient>

              {/* Night outline moonlit lavender-to-periwinkle gradient */}
              <linearGradient id={`${uid}-stroke-night`} x1="10%" y1="10%" x2="90%" y2="95%">
                <stop offset="0%" stopColor="#d7b9f8" />
                <stop offset="52%" stopColor="#8db5f2" />
                <stop offset="100%" stopColor="#c7a5f0" />
              </linearGradient>

              {/* Night deep twilight nebula base gradient */}
              <linearGradient id={`${uid}-fill-night`} x1="15%" y1="8%" x2="85%" y2="95%">
                <stop offset="0%" stopColor="#3c335c" />
                <stop offset="55%" stopColor="#2e2948" />
                <stop offset="100%" stopColor="#25243d" />
              </linearGradient>
            </defs>

            {/* Decorative sparkles outside the cloud */}
            {night ? (
              <g className="login-guide-sparkles">
                <path
                  d="M 19 36 l 2.2 4.8 4.8 2.2 -4.8 2.2 -2.2 4.8 -2.2 -4.8 -4.8 -2.2 4.8 -2.2 Z"
                  fill="#ffe79e"
                />
                <circle cx="34" cy="27" r="2.2" fill="#c7b2f5" opacity="0.9" />
                <circle cx="174" cy="30" r="2.4" fill="#ffe79e" opacity="0.88" />
                <path
                  d="M 188 42 l 1.4 3 3 1.4 -3 1.4 -1.4 3 -1.4 -3 -3 -1.4 3 -1.4 Z"
                  fill="#b7d2ff"
                />
              </g>
            ) : (
              <g className="login-guide-sparkles" stroke="#e5b357" strokeWidth="2.5" strokeLinecap="round">
                <line x1="20" y1="45" x2="29" y2="51" />
                <line x1="28" y1="34" x2="34" y2="42" />
                <line x1="14" y1="59" x2="24" y2="61" />
                <line x1="156" y1="26" x2="156" y2="35" stroke="#e9ba62" />
              </g>
            )}

            {/* Watercolor / starry layered cloud body */}
            <g clipPath={`url(#${uid}-cloud-clip)`}>
              {night ? (
                <>
                  <rect x="0" y="0" width="228" height="152" fill={`url(#${uid}-fill-night)`} />
                  <ellipse
                    cx="100"
                    cy="52"
                    rx="62"
                    ry="42"
                    fill="#674c94"
                    opacity="0.58"
                    filter={`url(#${uid}-soft-blur)`}
                  />
                  <ellipse
                    cx="56"
                    cy="112"
                    rx="58"
                    ry="38"
                    fill="#38548a"
                    opacity="0.65"
                    filter={`url(#${uid}-soft-blur)`}
                  />
                  <ellipse
                    cx="176"
                    cy="94"
                    rx="46"
                    ry="34"
                    fill="#694678"
                    opacity="0.45"
                    filter={`url(#${uid}-soft-blur)`}
                  />
                  <circle cx="48" cy="64" r="1.4" fill="#fff2c2" opacity="0.7" />
                  <circle cx="182" cy="76" r="1.5" fill="#d9c6ff" opacity="0.75" />
                  <circle cx="164" cy="116" r="1.2" fill="#fff2c2" opacity="0.6" />
                </>
              ) : (
                <>
                  <rect x="0" y="0" width="228" height="152" fill="#fffdf9" />
                  <ellipse
                    cx="104"
                    cy="50"
                    rx="64"
                    ry="44"
                    fill="#ffd6e3"
                    opacity="0.78"
                    filter={`url(#${uid}-soft-blur)`}
                  />
                  <ellipse
                    cx="60"
                    cy="112"
                    rx="62"
                    ry="40"
                    fill="#c8e6ff"
                    opacity="0.82"
                    filter={`url(#${uid}-soft-blur)`}
                  />
                  <ellipse
                    cx="175"
                    cy="86"
                    rx="48"
                    ry="36"
                    fill="#fff4cf"
                    opacity="0.72"
                    filter={`url(#${uid}-soft-blur)`}
                  />
                  <ellipse
                    cx="154"
                    cy="122"
                    rx="44"
                    ry="24"
                    fill="#ffe0eb"
                    opacity="0.65"
                    filter={`url(#${uid}-soft-blur)`}
                  />
                </>
              )}
            </g>

            {/* Crayon-textured pastel / moonlit outline */}
            <path
              d={cloudPath}
              stroke={`url(#${uid}-stroke-${night ? 'night' : 'day'})`}
              strokeWidth={night ? 2.6 : 3.2}
              strokeLinecap="round"
              strokeLinejoin="round"
              filter={`url(#${uid}-crayon)`}
            />

            {/* Tiny cute kawaii blush & smile tucked cleanly beneath the text */}
            <g className="login-guide-face" opacity={night ? 0.92 : 0.95}>
              <ellipse
                cx="89"
                cy="117"
                rx="8.5"
                ry="4.5"
                fill={night ? '#cf88b8' : '#ffb3c7'}
                opacity={night ? 0.42 : 0.62}
                filter={`url(#${uid}-cheek-blur)`}
              />
              <ellipse
                cx="143"
                cy="117"
                rx="8.5"
                ry="4.5"
                fill={night ? '#cf88b8' : '#ffb3c7'}
                opacity={night ? 0.42 : 0.62}
                filter={`url(#${uid}-cheek-blur)`}
              />
              <circle cx="102" cy="114" r="2.2" fill={night ? '#e8dbfc' : '#5f6f87'} />
              <circle cx="130" cy="114" r="2.2" fill={night ? '#e8dbfc' : '#5f6f87'} />
              <path
                d="M 111 114.5 Q 116 119 121 114.5"
                stroke={night ? '#e8dbfc' : '#5f6f87'}
                strokeWidth="2"
                strokeLinecap="round"
                fill="none"
              />
            </g>
          </svg>

          <span className="login-guide-copy">
            <strong>快来登录吧！</strong>
          </span>
        </button>

        <button
          type="button"
          className="login-guide-close"
          aria-label="关闭登录导览"
          onClick={(event) => {
            event.stopPropagation();
            dismiss();
          }}
        >
          ×
        </button>
      </div>
    </div>,
    document.body,
  );
}
