import React, { useId } from 'react';

// A fan of cubic curves narrows into a twist, opens up, then turns offscreen.
// Extend both ends beyond the viewport so the fabric can move without exposing a seam.
function filament(t: number) {
  return [
    `M -160 ${280 + t * 400}`,
    `C 130 ${850 - t * 310}, 305 ${1040 - t * 460}, 566 ${787 + t * 105}`,
    `S 860 ${288 + t * 490}, 1160 ${235 - t * 270}`,
  ].join(' ');
}

const silk = Array.from({ length: 37 }, (_, i) => {
  const t = i / 36;
  return {
    d: filament(t),
    width: i % 9 === 0 ? 1.25 : 0.68 + 0.26 * Math.cos(i * 2.4),
    opacity: 0.22 + 0.71 * Math.sin(t * Math.PI) ** 2,
  };
});

export const SilkSweep = React.memo(function SilkSweep({ upper }: { upper: boolean }) {
  const id = useId();
  return (
    <svg
      className={`scent-silk ${upper ? 'scent-silk--upper' : 'scent-silk--lower'}`}
      viewBox="0 0 1000 1000" preserveAspectRatio="none" fill="none" focusable="false"
    >
      <defs>
        <linearGradient id={id} gradientUnits="userSpaceOnUse" x1="0" x2="1000">
          <stop stopColor="#aa5014" stopOpacity=".08" />
          <stop offset=".16" stopColor="#efab42" stopOpacity=".42" />
          <stop offset=".29" stopColor="#ffe6ac" stopOpacity=".92" />
          <stop offset=".44" stopColor="#b97524" stopOpacity=".32" />
          <stop offset=".59" stopColor="#854714" stopOpacity=".12" />
          <stop offset=".76" stopColor="#ffbd57" stopOpacity=".64" />
          <stop offset=".85" stopColor="#fff0cb" />
          <stop offset="1" stopColor="#ca6620" stopOpacity=".18" />
        </linearGradient>
      </defs>
      <g transform={upper ? 'translate(1000 960) scale(-1 -0.94)' : undefined}>
        {[0, 1].map((layer) => (
          <g key={layer} className="scent-silk-fold" stroke={`url(#${id})`}>
            {silk.map(({ d, width, opacity }, i) => i % 2 === layer && (
              <path key={i} d={d} strokeWidth={width} opacity={opacity} vectorEffect="non-scaling-stroke" />
            ))}
            <path
              className="scent-silk-light"
              d={silk[layer ? 9 : 22].d}
              pathLength="100"
              stroke="#fff0c3"
              strokeWidth="1.9"
              strokeLinecap="round"
              strokeDasharray="0.15 0.36 0.07 0.18 1.6 97.64"
              style={{
                animationDelay: `-${(upper ? 3 : 6) + layer * 7}s`,
                animationDuration: layer ? '14s' : '10s',
              }}
            />
          </g>
        ))}
      </g>
    </svg>
  );
});
