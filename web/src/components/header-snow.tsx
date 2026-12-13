"use client";

type Flake = {
  left: string;
  size: number;
  duration: string;
  delay: string;
  drift: string;
  opacity: number;
  star: boolean;
};

// Детерминированный генератор (52 снежинки без Math.random — без расхождений гидрации SSR/CSR).
const FLAKES: Flake[] = Array.from({ length: 52 }, (_, i) => {
  const star = i % 3 !== 1;
  const leftPct = ((i * 19 + 3) % 98) + (i % 2 === 0 ? 0.4 : 1.2);
  const size = star ? 10 + ((i * 5) % 9) : 4 + (i % 4);
  const dur = 4.6 + ((i * 1.1) % 4.4);
  const delay = -((i * 0.73) % dur);
  const drift = (i % 2 === 0 ? 1 : -1) * (8 + ((i * 3) % 14));
  const opacity = star ? 0.65 + ((i * 7) % 30) / 100 : 0.55 + ((i * 5) % 30) / 100;
  return {
    left: `${leftPct.toFixed(1)}%`,
    size,
    duration: `${dur.toFixed(1)}s`,
    delay: `${delay.toFixed(2)}s`,
    drift: `${drift}px`,
    opacity: Number(opacity.toFixed(2)),
    star,
  };
});

/** Зимний снегопад в шапке сайта (учитывает prefers-reduced-motion). */
export function HeaderSnow({ rounded = false }: { rounded?: boolean }) {
  return (
    <div
      aria-hidden
      className={`tm-snow-layer pointer-events-none absolute inset-0 overflow-hidden ${rounded ? "rounded-full" : ""}`}
    >
      {FLAKES.map((f, i) => (
        <span
          key={i}
          className="tm-snowflake"
          style={
            {
              left: f.left,
              width: `${f.size}px`,
              height: `${f.size}px`,
              opacity: f.opacity,
              animationDuration: f.duration,
              animationDelay: f.delay,
              "--snow-drift": f.drift,
            } as React.CSSProperties
          }
        >
          {f.star ? (
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
              <path d="M12 2v20M3.34 7l17.32 10M20.66 7L3.34 17" />
              <path d="M9.5 4.5L12 7l2.5-2.5M9.5 19.5L12 17l2.5 2.5" />
              <path d="M4.5 10.5L7.8 9.6L7 6.3M19.5 13.5L16.2 14.4L17 17.7" />
              <path d="M19.5 10.5L16.2 9.6L17 6.3M4.5 13.5L7.8 14.4L7 17.7" />
            </svg>
          ) : (
            <span className="block h-full w-full rounded-full bg-current" />
          )}
        </span>
      ))}
    </div>
  );
}
