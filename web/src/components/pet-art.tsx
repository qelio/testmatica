import { useId } from "react";
import { LogoMark } from "./logo-mark";

export const geckoMoods = [
  ["happy", "Радость"],
  ["walk", "Прогулка"],
  ["sleep", "Сон"],
  ["oops", "Ошибка"],
] as const;

export type Mood = "idle" | "peek" | (typeof geckoMoods)[number][0];

export function PetArt({ mood = "idle" }: { mood?: Mood }) {
  const gradient = useId();
  return (
    <span aria-hidden className="pet-art" data-mood={mood} data-pet="gecko">
      <span className="pet-motion">
        <LogoMark santa={false} className="block h-auto w-full" />
        <svg className="absolute inset-0 w-full" viewBox="0 0 210 200">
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
