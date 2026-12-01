import { useId } from 'react';
import './about-letter-unfold.css';

/** 打开瞬间的火漆信封拆封动效；展开完成后淡出退隐，正文始终来自原始手写素材。 */
export function PaperUnfold() {
  const sealGradId = 'about-wax-seal-grad-' + useId().replace(/:/g, '');
  return (
    <div className="about-envelope-shell" aria-hidden="true">
      <div className="about-env-back">
        <div className="about-env-inner-slip" />
      </div>
      <div className="about-env-pocket">
        <div className="about-env-pocket-left" />
        <div className="about-env-pocket-right" />
        <div className="about-env-pocket-bottom" />
        <div className="about-env-pocket-grain" />
        <span className="about-env-postmark">致 仙林食光</span>
      </div>
      <div className="about-env-flap-wrap">
        <div className="about-env-flap-front" />
        <div className="about-env-flap-back" />
      </div>
      <svg className="about-wax-seal" viewBox="0 0 64 64" fill="none" focusable="false">
        <defs>
          <radialGradient id={sealGradId} cx="34%" cy="28%" r="72%">
            <stop offset="0%" stopColor="#9b68c0" />
            <stop offset="48%" stopColor="#6b3d8f" />
            <stop offset="100%" stopColor="#42215c" />
          </radialGradient>
        </defs>
        <path
          d="M32 4C39 4 44 6.5 49 9.5C54 12.5 59 18 59.5 26C60 34 58.5 41 54.5 47.5C50.5 54 43 59.5 34 60C25 60.5 16.5 56.5 11 50C5.5 43.5 3.5 35 4.5 26.5C5.5 18 11 11 17.5 7.5C24 4 27 4 32 4Z"
          fill={`url(#${sealGradId})`}
        />
        <circle cx="32" cy="32" r="20.5" stroke="rgba(255,244,255,0.28)" strokeWidth="1.3" />
        <circle cx="32" cy="32" r="17" stroke="rgba(34,14,52,0.35)" strokeWidth="1" />
        <path
          d="M22 33h20c-.8 5.2-4.6 8.5-10 8.5s-9.2-3.3-10-8.5Z"
          stroke="rgba(255,246,238,0.84)"
          strokeWidth="1.7"
          strokeLinejoin="round"
        />
        <path
          d="M27.5 29c0-2 1.2-2.8 1.2-4.5M32.5 28.5c0-2 1.2-2.8 1.2-4.5M37 29.5l3.5-7.5"
          stroke="rgba(255,246,238,0.78)"
          strokeWidth="1.5"
          strokeLinecap="round"
        />
      </svg>
    </div>
  );
}
