import { useId } from "react";
import { LogoMark } from "./logo-mark";

export const geckoMoods = [
  ["happy", "Радость"],
  ["sleep", "Сон"],
  ["oops", "Ошибка"],
] as const;

export type Mood = "idle" | (typeof geckoMoods)[number][0];

function Expression({ mood }: { mood: Exclude<Mood, "idle"> }) {
  return (
    <g
      fill="none"
      stroke="var(--logo-ink)"
      strokeWidth="6"
      strokeLinecap="round"
    >
      {mood === "happy" ? (
        <>
          <path className="pet-brow" d="M96 60 Q112 42 134 54" />
          <path d="M102 80 Q118 57 136 79" strokeWidth="8" />
          <ellipse
            cx="112"
            cy="94"
            rx="13"
            ry="5"
            fill="var(--pet-blush)"
            stroke="none"
          />
          <g className="pet-grin" stroke="none">
            <path
              d="M132 96 Q158 110 190 101 Q156 145 132 96"
              fill="var(--logo-pupil)"
            />
            <path
              d="M147 112 Q156 105 170 114 Q158 122 147 112"
              fill="var(--pet-blush)"
            />
          </g>
        </>
      ) : mood === "sleep" ? (
        <>
          <path d="M99 62 Q113 55 130 60" strokeWidth="4" />
          <path d="M97 77 Q115 95 135 76" />
          <path d="M142 108 Q160 114 180 108" strokeWidth="4" />
          <circle
            className="pet-bubble"
            cx="187"
            cy="81"
            r="13"
            fill="var(--plus-pearl)"
            fillOpacity=".75"
            stroke="white"
            strokeWidth="2"
          />
        </>
      ) : (
        <>
          <circle cx="118" cy="76" r="25" fill="white" stroke="none" />
          <g className="pet-glance" stroke="none">
            <circle cx="122" cy="78" r="10" fill="var(--logo-pupil)" />
            <circle cx="126" cy="74" r="3" fill="white" />
          </g>
          <path className="pet-brow" d="M92 55 Q107 42 131 44" />
          <ellipse
            cx="162"
            cy="111"
            rx="9"
            ry="7"
            stroke="none"
            fill="var(--logo-pupil)"
          />
          <g className="pet-drop">
            <path
              d="M78 59 Q53 89 78 92 Q99 91 78 59"
              stroke="white"
              strokeWidth="2"
              fill="var(--plus-blue)"
            />
            <path d="M72 85 L71 82" stroke="white" strokeWidth="3" />
          </g>
        </>
      )}
    </g>
  );
}

function Flourish({ mood }: { mood: Mood }) {
  if (mood === "sleep")
    return (
      <g
        fill="none"
        stroke="var(--plus-button)"
        strokeWidth="5"
        strokeLinejoin="round"
        strokeLinecap="round"
      >
        <path className="pet-z" d="M157 47h12l-12 13h12" />
        <path className="pet-z" d="M174 21h18l-18 18h18" />
      </g>
    );
  if (mood !== "happy") return null;
  return (
    <g fill="var(--fx-gold)" stroke="white" strokeWidth="2">
      {[
        [31, 38],
        [172, 27],
        [186, 151],
        [19, 140],
      ].map(([x, y], i) => (
        <g key={i} transform={`translate(${x} ${y})`}>
          <path
            className="pet-spark"
            style={{ animationDelay: i * 0.09 + "s" }}
            d="M0 -16 Q2 -2 13 0 Q2 2 0 16 Q-2 2 -13 0 Q-2 -2 0 -16Z"
          />
        </g>
      ))}
    </g>
  );
}

export function PetArt({ mood = "idle" }: { mood?: Mood }) {
  const gradient = useId();
  return (
    <span aria-hidden className="pet-art" data-mood={mood} data-pet="gecko">
      <span className="pet-motion">
        <LogoMark
          santa={false}
          className="block h-auto w-full"
          face={mood === "idle" ? undefined : <Expression mood={mood} />}
        />
        <svg className="absolute inset-0 w-full" viewBox="0 0 210 200">
          <Flourish mood={mood} />
          <defs>
            <linearGradient id={gradient} x2="65%" y2="100%">
              <stop stopColor="var(--plus-aqua)" />
              <stop offset=".38" stopColor="var(--plus-pearl)" />
              <stop offset=".75" stopColor="var(--plus-blue)" />
              <stop offset="1" stopColor="var(--plus-depth)" />
            </linearGradient>
          </defs>
          <g
            fill={`url(#${gradient})`}
            stroke="var(--plus-ink)"
            strokeWidth="2.5"
          >
            <path d="M24 148 Q62 160 110 145 Q115 144 115 149 L113 162 Q112 165 109 166 Q63 181 24 168 Q21 167 21 164 L21 152 Q21 148 24 148Z" />
            <circle cx="92" cy="162" r="24" />
          </g>
          <circle
            cx="92"
            cy="162"
            r="20"
            fill="none"
            stroke="var(--fx-light)"
            strokeOpacity=".75"
            strokeWidth="2"
          />
          <path
            fill="var(--plus-ink)"
            d="M92 146C95 157 97 159 108 162C97 165 95 167 92 178C89 167 87 165 76 162C87 159 89 157 92 146Z"
          />
        </svg>
      </span>
    </span>
  );
}
