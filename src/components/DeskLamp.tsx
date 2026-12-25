import { useId } from 'react';

type DeskLampProps = {
  lit: boolean;
  onToggle: () => void;
};

/** 极简暮紫暖钨折叠台灯（右上角斜向打光），纯内联 SVG 零额外请求；点击灯罩可轻柔开关灯。 */
export function DeskLamp({ lit, onToggle }: DeskLampProps) {
  const uid = useId().replace(/:/g, '');
  const id = (name: string) => `about-lamp-${name}-${uid}`;

  return (
    <button
      type="button"
      className={`about-letter-lamp${lit ? ' is-lit' : ' is-off'}`}
      onClick={(event) => {
        event.stopPropagation();
        onToggle();
      }}
      aria-pressed={lit}
      aria-label={lit ? '关闭台灯' : '打开台灯'}
      title={lit ? '点击关灯' : '点击开灯'}
    >
      <svg
        className="about-letter-lamp-svg"
        viewBox="0 0 296 218"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        aria-hidden="true"
        focusable="false"
      >
        <defs>
          {/* 台灯机身在桌面/背景上的柔和投射阴影 */}
          <filter id={id('shadow')} x="-30%" y="-30%" width="160%" height="160%">
            <feGaussianBlur stdDeviation="7.5" />
          </filter>
          <filter id={id('bloom')} x="-70%" y="-70%" width="240%" height="240%">
            <feGaussianBlur stdDeviation="12" />
          </filter>
          <filter id={id('rim-glow')} x="-30%" y="-30%" width="160%" height="160%">
            <feGaussianBlur stdDeviation="2.4" />
          </filter>

          {/* 灯座 3D 渐变：南大暮紫哑光烤漆 + 左侧暖光漫反射 */}
          <linearGradient id={id('base-skirt')} x1="199" y1="146" x2="273" y2="160" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor="#3c2b58" />
            <stop offset="45%" stopColor="#261a3b" />
            <stop offset="100%" stopColor="#160f25" />
          </linearGradient>
          <radialGradient id={id('base-top')} cx="34%" cy="38%" r="70%">
            <stop offset="0%" stopColor="#654b8c" />
            <stop offset="42%" stopColor="#432f61" />
            <stop offset="82%" stopColor="#2b1d42" />
            <stop offset="100%" stopColor="#1f1533" />
          </radialGradient>
          <radialGradient id={id('base-dish')} cx="30%" cy="35%" r="74%">
            <stop offset="0%" stopColor="#4c366d" />
            <stop offset="60%" stopColor="#31224a" />
            <stop offset="100%" stopColor="#231738" />
          </radialGradient>
          <radialGradient id={id('base-warm-bounce')} cx="14%" cy="36%" r="68%">
            <stop offset="0%" stopColor="#ffdc90" stopOpacity="0.42" />
            <stop offset="52%" stopColor="#f3b664" stopOpacity="0.14" />
            <stop offset="100%" stopColor="#f3b664" stopOpacity="0" />
          </radialGradient>

          {/* 金属支臂圆柱明暗渐变 */}
          <linearGradient id={id('arm-upper')} x1="216" y1="44" x2="213" y2="60" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor="#775ca0" />
            <stop offset="32%" stopColor="#4e3870" />
            <stop offset="72%" stopColor="#2a1d41" />
            <stop offset="100%" stopColor="#1d1330" />
          </linearGradient>
          <linearGradient id={id('arm-lower')} x1="250" y1="96" x2="266" y2="105" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor="#72589a" />
            <stop offset="38%" stopColor="#453164" />
            <stop offset="100%" stopColor="#1f1533" />
          </linearGradient>

          {/* 香槟金转轴/细节金属 */}
          <radialGradient id={id('brass')} cx="34%" cy="30%" r="70%">
            <stop offset="0%" stopColor="#f9e6ba" />
            <stop offset="46%" stopColor="#d1a968" />
            <stop offset="100%" stopColor="#7a5b2c" />
          </radialGradient>

          {/* 灯罩顶帽渐变 */}
          <linearGradient id={id('cap')} x1="138" y1="36" x2="162" y2="54" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor="#694e91" />
            <stop offset="48%" stopColor="#422e61" />
            <stop offset="100%" stopColor="#211635" />
          </linearGradient>

          {/* 灯罩主体 3D 曲面渐变 */}
          <linearGradient id={id('shade-body')} x1="76" y1="68" x2="152" y2="119" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor="#2b1d42" />
            <stop offset="22%" stopColor="#4e3970" />
            <stop offset="44%" stopColor="#6e5496" />
            <stop offset="62%" stopColor="#473366" />
            <stop offset="86%" stopColor="#2b1e43" />
            <stop offset="100%" stopColor="#1c132d" />
          </linearGradient>
          {/* 灯罩表面高光反射条 */}
          <linearGradient id={id('shade-specular')} x1="112" y1="54" x2="86" y2="118" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor="#c9b4ec" stopOpacity="0.36" />
            <stop offset="55%" stopColor="#b095d8" stopOpacity="0.1" />
            <stop offset="100%" stopColor="#ffdca0" stopOpacity="0.18" />
          </linearGradient>
          {/* 灯罩下沿捕获灯口漫反射暖金光 */}
          <linearGradient id={id('shade-warm-rim')} x1="94" y1="126" x2="116" y2="94" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor="#ffe29c" stopOpacity="0.5" />
            <stop offset="48%" stopColor="#f2b963" stopOpacity="0.16" />
            <stop offset="100%" stopColor="#f2b963" stopOpacity="0" />
          </linearGradient>

          {/* 灯口内部发光渐变（开灯/关灯） */}
          <radialGradient id={id('mouth-lit')} cx="50%" cy="38%" r="64%">
            <stop offset="0%" stopColor="#ffffff" />
            <stop offset="28%" stopColor="#fff8dc" />
            <stop offset="68%" stopColor="#ffd374" />
            <stop offset="100%" stopColor="#df953c" />
          </radialGradient>
          <radialGradient id={id('mouth-off')} cx="50%" cy="42%" r="65%">
            <stop offset="0%" stopColor="#433457" />
            <stop offset="65%" stopColor="#2b203c" />
            <stop offset="100%" stopColor="#1b1328" />
          </radialGradient>
          <radialGradient id={id('bulb-core')} cx="50%" cy="45%" r="55%">
            <stop offset="0%" stopColor="#ffffff" />
            <stop offset="46%" stopColor="#fff7d4" stopOpacity="0.96" />
            <stop offset="100%" stopColor="#ffd16a" stopOpacity="0" />
          </radialGradient>
          <radialGradient id={id('mouth-bloom')} cx="50%" cy="40%" r="55%">
            <stop offset="0%" stopColor="#fff6d4" stopOpacity="0.86" />
            <stop offset="45%" stopColor="#ffcb6b" stopOpacity="0.42" />
            <stop offset="100%" stopColor="#e89a46" stopOpacity="0" />
          </radialGradient>
        </defs>

        {/* 1. 柔和投影层 */}
        <g opacity="0.54" filter={`url(#${id('shadow')})`}>
          <ellipse cx="231" cy="161" rx="38" ry="29" fill="#090512" />
          <path d="M238 148 L272 80 L158 50" stroke="#090512" strokeWidth="9" strokeLinecap="round" strokeLinejoin="round" />
        </g>

        {/* 2. 灯口近距辉光（开灯时平滑显现） */}
        <g className="about-lamp-glow-layer">
          <ellipse
            cx="91"
            cy="137"
            rx="72"
            ry="35"
            transform="rotate(33.7 91 137)"
            fill={`url(#${id('mouth-bloom')})`}
            filter={`url(#${id('bloom')})`}
          />
        </g>

        {/* 3. 圆形配重灯座 */}
        <g>
          <path
            d="M200 144 A36 29.5 0 0 0 272 144 L272 153 A36 29.5 0 0 1 200 153 Z"
            fill={`url(#${id('base-skirt')})`}
          />
          <ellipse cx="236" cy="144" rx="36" ry="29.5" fill={`url(#${id('base-top')})`} />
          <ellipse
            cx="236"
            cy="144"
            rx="35.3"
            ry="28.8"
            stroke="rgba(220, 200, 248, 0.2)"
            strokeWidth="1"
          />
          <ellipse cx="236" cy="143.5" rx="26.5" ry="21.2" fill={`url(#${id('base-dish')})`} />
          <ellipse
            cx="236"
            cy="143.5"
            rx="26.5"
            ry="21.2"
            stroke="rgba(16, 10, 28, 0.45)"
            strokeWidth="1"
          />
          {/* 暖灯映照在灯座左侧的微光 */}
          <ellipse
            className="about-lamp-glow-layer"
            cx="236"
            cy="144"
            rx="36"
            ry="29.5"
            fill={`url(#${id('base-warm-bounce')})`}
          />
          {/* 电源微按键 */}
          <circle cx="216.5" cy="153.5" r="3.4" fill={`url(#${id('brass')})`} />
          <circle
            cx="216.5"
            cy="153.5"
            r="4.6"
            stroke="rgba(255, 228, 166, 0.25)"
            strokeWidth="0.8"
          />
          {/* 支臂底座套环 */}
          <ellipse cx="240" cy="138" rx="8.5" ry="6.6" fill="#211635" />
          <ellipse cx="240" cy="136.5" rx="6.6" ry="5.1" fill={`url(#${id('brass')})`} />
        </g>

        {/* 4. 完整闭合的双段折叠支臂 + 香槟金肘部转轴 */}
        <g>
          {/* 下段支臂：由底座套环向右上连接至肘部转轴 (274, 70) */}
          <path
            d="M240.5 134.5 L274 70"
            stroke={`url(#${id('arm-lower')})`}
            strokeWidth="7.2"
            strokeLinecap="round"
          />
          <path
            d="M239.2 132.8 L272.2 69.2"
            stroke="rgba(226, 208, 252, 0.28)"
            strokeWidth="1.4"
            strokeLinecap="round"
          />
          {/* 上段支臂：由肘部转轴 (274, 70) 连向灯头转轴 (159, 36.5) */}
          <path
            d="M159 36.5 L274 70"
            stroke={`url(#${id('arm-upper')})`}
            strokeWidth="7.4"
            strokeLinecap="round"
          />
          <path
            d="M160 34.4 L274 67.6"
            stroke="rgba(234, 218, 255, 0.32)"
            strokeWidth="1.4"
            strokeLinecap="round"
          />
          {/* 支臂下侧承接微弱暖金反光 */}
          <path
            className="about-lamp-glow-layer"
            d="M162 39.8 L248 64.8"
            stroke="rgba(255, 219, 140, 0.28)"
            strokeWidth="1.3"
            strokeLinecap="round"
          />
          {/* 肘部转轴关节 */}
          <circle cx="274" cy="70" r="7.4" fill="#231738" />
          <circle cx="273.6" cy="69.5" r="5.5" fill={`url(#${id('brass')})`} />
          <circle cx="272.1" cy="68.1" r="1.5" fill="#fff7e2" opacity="0.85" />
        </g>

        {/* 5. 灯头转轴与顶帽 */}
        <g>
          <path d="M158.5 37 L151.5 47.5" stroke="#2c1e45" strokeWidth="7.5" strokeLinecap="round" />
          <path
            d="M142 42.5 C144 37.5 151 35 156.5 38.5 C162 42 162.5 48.5 159.5 53.5 L155.5 59.5 L138 48 Z"
            fill={`url(#${id('cap')})`}
          />
          <circle cx="159.5" cy="36.5" r="6.2" fill="#231738" />
          <circle cx="159" cy="36" r="4.8" fill={`url(#${id('brass')})`} />
          <circle cx="157.6" cy="34.7" r="1.4" fill="#fff7e2" opacity="0.85" />
        </g>

        {/* 6. 圆锥钟形灯罩与发光灯口 */}
        <g>
          <path
            d="M135.2 48.8
               C120 56 82 76 54.7 99.2
               A52 15.5 33.7 0 0 141.3 156.8
               C152 126 158 84 156.8 63.2
               A13 5.2 33.7 0 0 135.2 48.8 Z"
            fill={`url(#${id('shade-body')})`}
          />
          <path
            d="M142 53 C128 65 103 88 84 114 L98 122 C115 95 135 72 148 57 Z"
            fill={`url(#${id('shade-specular')})`}
          />
          <path
            className="about-lamp-glow-layer"
            d="M62 94 C78 106 116 131 140 147 L141.3 156.8 A52 15.5 33.7 0 1 54.7 99.2 Z"
            fill={`url(#${id('shade-warm-rim')})`}
          />

          <g transform="translate(98 128) rotate(33.7)">
            <ellipse cx="0" cy="0" rx="51.6" ry="15.2" fill={`url(#${id('mouth-off')})`} />
            <ellipse
              className="about-lamp-glow-layer"
              cx="0"
              cy="0"
              rx="51.6"
              ry="15.2"
              fill={`url(#${id('mouth-lit')})`}
            />
            <ellipse
              className="about-lamp-glow-layer"
              cx="0"
              cy="-2.5"
              rx="25"
              ry="8.5"
              fill={`url(#${id('bulb-core')})`}
            />
            <ellipse
              cx="0"
              cy="0"
              rx="51.6"
              ry="15.2"
              stroke="rgba(42, 28, 66, 0.72)"
              strokeWidth="1.4"
            />
            <ellipse
              className="about-lamp-glow-layer"
              cx="0"
              cy="0"
              rx="51.2"
              ry="14.8"
              stroke="#fff8e0"
              strokeWidth="2.1"
              opacity="0.94"
            />
            <ellipse
              className="about-lamp-glow-layer"
              cx="0"
              cy="0"
              rx="51.2"
              ry="14.8"
              stroke="#ffdf94"
              strokeWidth="4.4"
              opacity="0.48"
              filter={`url(#${id('rim-glow')})`}
            />
          </g>
        </g>
      </svg>
    </button>
  );
}
