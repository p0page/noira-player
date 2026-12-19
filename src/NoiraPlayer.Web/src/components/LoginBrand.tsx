import { memo, type CSSProperties } from 'react';

const rings = [
  [199, .21, .31],
  [275, .175, .275],
  [351, .138, .24],
  [427, .105, .205],
  [503, .08, .17],
] as const;

const stars = [
  [337, 346, 2], [362, 294, 3], [450, 122, 2], [222, 700, 2], [96, 518, 2],
  [851, 175, 2], [590, 913, 2], [769, 706, 2], [110, 843, 2], [963, 422, 2],
  [460, 766, 2], [729, 917, 3], [472, 849, 1.5], [255, 542, 2], [558, 208, 2],
  [665, 314, 1.5], [389, 704, 1.5], [907, 741, 2], [238, 155, 2], [311, 827, 2],
] as const;

const lights = [
  [260, 540, 7, 9],
  [783, 292, 9, -7],
  [605, 726, 5, 12],
] as const;

export const LoginBrand = memo(function LoginBrand() {
  return (
    <div className="login-brand" aria-hidden="true">
      <svg className="login-sky" viewBox="0 0 1070 1080" focusable="false">
        <defs>
          <radialGradient id="login-night">
            <stop stopColor="#1a1239" />
            <stop offset="1" stopColor="#04040b" />
          </radialGradient>
          <radialGradient id="login-planet" fx=".24" fy=".11" cx=".19" cy=".13" r=".89">
            <stop stopColor="#5b37cf" stopOpacity=".54" />
            <stop offset=".54" stopColor="#251458" stopOpacity=".62" />
            <stop offset="1" stopColor="#090622" stopOpacity=".07" />
          </radialGradient>
          <linearGradient id="login-limb" x2=".7" y2=".8">
            <stop stopColor="#b2a3ff" stopOpacity=".8" />
            <stop offset=".48" stopColor="#6847e6" stopOpacity="0" />
          </linearGradient>
          <filter id="login-halo" x="-300%" y="-300%" width="700%" height="700%">
            <feGaussianBlur stdDeviation="9" />
          </filter>
          <filter id="login-haze">
            <feGaussianBlur stdDeviation="6" />
          </filter>
        </defs>
        <ellipse cx="535" cy="540" rx="528" ry="534" fill="url(#login-night)" opacity=".61" />
        {rings.map(([r, opacity]) => (
          <circle key={r} cx="535" cy="540" r={r} fill="none" stroke="#9880ff" strokeWidth="1.35" opacity={opacity} />
        ))}
        <circle cx="746" cy="781" r="245" fill="url(#login-planet)" stroke="url(#login-limb)" opacity=".58" />
        <g fill="#ae9aff" opacity=".56">
          {stars.map(([x, y, r]) => <circle key={x} cx={x} cy={y} r={r} />)}
        </g>
        {rings.map(([r, , peak], index) => (
          <g key={r} fill="none" className="login-ripple"
            style={{ '--ring-index': index, '--ring-peak': peak } as CSSProperties}>
            <circle cx="535" cy="540" r={r} stroke="#ae93ff" strokeWidth="1.6" />
            <circle cx="535" cy="540" r={r} stroke="#8953ff" strokeWidth="12" opacity=".37" filter="url(#login-haze)" />
          </g>
        ))}
        {lights.map(([x, y, r, angle]) => (
          <g key={x} className="login-light" style={{ '--swing': angle + 'deg' } as CSSProperties}>
            <g transform={`translate(${x} ${y})`}>
              <circle r={r * 1.6} fill="#8841ff" filter="url(#login-halo)" />
              <circle r={r} fill="#b18cff" />
              <circle r={r - 2} fill="#f0edff" />
            </g>
          </g>
        ))}
      </svg>
      <span className="launch-mark" />
      <span>NOIRA</span>
    </div>
  );
});
