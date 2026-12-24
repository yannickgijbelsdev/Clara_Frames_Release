import { useMemo } from 'react';
import { sunTimes } from '@/lib/theme';

/** 'sun' by day, 'sunset' in the last 90 minutes of light, 'moon' after dark. */
export function skyKind(now = new Date()) {
  const { sunrise, sunset, polar } = sunTimes(now);
  if (polar) return polar === 'night' ? 'moon' : 'sun';
  if (!sunrise || !sunset) return 'sun';
  const t = now.getTime();
  if (t < sunrise.getTime() || t > sunset.getTime() + 30 * 60000) return 'moon';
  if (t > sunset.getTime() - 90 * 60000) return 'sunset';
  return 'sun';
}

const RAYS = Array.from({ length: 8 }, (_, i) => i * 45);

/** Small drawn sun, setting sun or moon that sits before the greeting. */
export function SkyIcon({ now, className = '' }) {
  const kind = skyKind(now);
  const label = { sun: 'Daytime', sunset: 'Sunset', moon: 'Night' }[kind];
  return (
    <span className={`inline-flex w-11 h-11 sm:w-12 sm:h-12 items-center justify-center align-middle mr-2 -mt-1.5 ${className}`} title={label} data-testid={`sky-${kind}`}>
      {kind === 'sun' && (
        <svg viewBox="0 0 48 48" className="w-full h-full overflow-visible" aria-hidden="true">
          <g className="sky-rays" stroke="#f59e0b" strokeWidth="2.6" strokeLinecap="round">
            {RAYS.map((a) => <line key={a} x1="24" y1="5" x2="24" y2="10" transform={`rotate(${a} 24 24)`} />)}
          </g>
          <circle cx="24" cy="24" r="9" fill="#fbbf24" className="sky-core" />
        </svg>
      )}
      {kind === 'sunset' && (
        <svg viewBox="0 0 48 48" className="w-full h-full overflow-visible" aria-hidden="true">
          <defs><clipPath id="sky-horizon"><rect x="0" y="0" width="48" height="31" /></clipPath></defs>
          <g clipPath="url(#sky-horizon)">
            <g className="sky-setting">
              <g stroke="#f97316" strokeWidth="2.4" strokeLinecap="round">
                {[-60, -30, 0, 30, 60].map((a) => <line key={a} x1="24" y1="9" x2="24" y2="14" transform={`rotate(${a} 24 31)`} />)}
              </g>
              <circle cx="24" cy="31" r="9" fill="#fb923c" />
            </g>
          </g>
          <line x1="8" y1="31.5" x2="40" y2="31.5" stroke="#f97316" strokeWidth="2.4" strokeLinecap="round" />
          <line x1="15" y1="37" x2="33" y2="37" stroke="#fdba74" strokeWidth="2.2" strokeLinecap="round" className="sky-shimmer" />
        </svg>
      )}
      {kind === 'moon' && (
        <svg viewBox="0 0 48 48" className="w-full h-full overflow-visible" aria-hidden="true">
          <g className="sky-moon">
            <path d="M30 9a15 15 0 1 0 9 26 12 12 0 1 1-9-26z" fill="#a5b4fc" />
          </g>
          <circle cx="38" cy="12" r="1.4" fill="#c7d2fe" className="sky-twinkle" style={{ animationDelay: '0.4s' }} />
          <circle cx="42" cy="22" r="1" fill="#c7d2fe" className="sky-twinkle" style={{ animationDelay: '1.6s' }} />
        </svg>
      )}
    </span>
  );
}

// Fixed spots so the stars don't jump around on every render.
const STARS = [
  [4, 22], [9, 70], [15, 38], [21, 12], [27, 84], [33, 48], [38, 18],
  [44, 66], [50, 30], [56, 80], [61, 10], [66, 56], [72, 26], [77, 74],
  [82, 42], [87, 14], [91, 62], [96, 34], [53, 92], [30, 4],
];

const WINGS_UP = 'M1 6 Q5 0.5 10 6 Q15 0.5 19 6';
const WINGS_DOWN = 'M1 3 Q5 8.5 10 6 Q15 8.5 19 3';
const WINGS_GLIDE = 'M1 5 Q5 3 10 6 Q15 3 19 5';

// Negative delays put the birds mid-flight as soon as the page opens.
const BIRDS = [
  { top: 6, scale: 1, duration: 30, delay: -9 },
  { top: 13, scale: 0.8, duration: 30, delay: -8.2 },
  { top: 2, scale: 0.9, duration: 42, delay: -27 },
];

/**
 * Quiet background for a page header: a few birds gliding by during the
 * day, stars that twinkle here and there at night.
 */
export function SkyAmbience({ now, className = '' }) {
  const kind = skyKind(now);
  const stars = useMemo(() => STARS.map(([left, top], i) => ({
    left, top,
    size: i % 5 === 0 ? 4 : i % 2 ? 3 : 2.5,
    duration: 2.4 + ((i * 7) % 10) / 3,
    delay: -((i * 13) % 17) / 4,
    sparkle: i % 6 === 2,
  })), []);

  return (
    <div className={`pointer-events-none absolute inset-0 overflow-hidden ${className}`} aria-hidden="true" data-testid={`sky-ambience-${kind}`}>
      {kind === 'moon' ? (
        <>
          {stars.map((s, i) => (
            s.sparkle ? (
              <svg
                key={i}
                viewBox="0 0 10 10"
                className="sky-sparkle"
                style={{ left: `${s.left}%`, top: `${s.top}%`, width: 11, height: 11, animationDuration: `${s.duration + 1.5}s`, animationDelay: `${s.delay}s` }}
              >
                <path d="M5 0 Q5.6 4.4 10 5 Q5.6 5.6 5 10 Q4.4 5.6 0 5 Q4.4 4.4 5 0Z" />
              </svg>
            ) : (
              <span
                key={i}
                className="sky-star"
                style={{ left: `${s.left}%`, top: `${s.top}%`, width: s.size, height: s.size, animationDuration: `${s.duration}s`, animationDelay: `${s.delay}s` }}
              />
            )
          ))}
          <span className="sky-shooting" style={{ top: '14%', left: '62%' }} />
          <span className="sky-shooting" style={{ top: '6%', left: '28%', animationDelay: '-9s' }} />
        </>
      ) : (
        BIRDS.slice(0, kind === 'sunset' ? 2 : 3).map((b, i) => (
          <span
            key={i}
            className="sky-bird"
            style={{ top: `${b.top}%`, animationDuration: `${b.duration}s`, animationDelay: `${b.delay}s` }}
          >
            <svg viewBox="0 0 20 9" width={34 * b.scale} height={15 * b.scale} className="overflow-visible">
              <path d={WINGS_UP} fill="none" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
                {/* Flap a few times, then glide for a moment. */}
                <animate
                  attributeName="d"
                  dur={`${2.4 + i * 0.35}s`}
                  begin={`${-i * 0.6}s`}
                  repeatCount="indefinite"
                  values={[WINGS_UP, WINGS_DOWN, WINGS_UP, WINGS_DOWN, WINGS_UP, WINGS_GLIDE, WINGS_GLIDE, WINGS_UP].join(';')}
                  keyTimes="0;0.1;0.2;0.3;0.4;0.55;0.9;1"
                  calcMode="spline"
                  keySplines={Array(7).fill('0.45 0 0.55 1').join(';')}
                />
              </path>
            </svg>
          </span>
        ))
      )}
    </div>
  );
}
