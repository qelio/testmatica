"use client";

import { useState } from "react";

import type { RobotDir, RobotField, RobotTraceStep } from "@/lib/kumir";

/** Интерактивная 2.5D / 2D сцена Исполнителя Робот на SVG/CSS (без тяжёлого Unity WebGL). */
export function RobotCanvas({
  field,
  step,
  success,
  crashed,
}: {
  field: RobotField;
  step: RobotTraceStep;
  success?: boolean;
  crashed?: boolean;
}) {
  const [view3d, setView3d] = useState(true);
  const w = field.width;
  const h = field.height;
  const paintedSet = new Set(step.painted);
  const paintTargetSet = new Set(field.paint_targets.map(([x, y]) => `${x},${y}`));
  const wallSet = new Set(field.walls);

  // Размер клетки в единицах viewBox
  const cell = 64;
  const pad = 12;
  const vbW = w * cell + pad * 2;
  const vbH = h * cell + pad * 2;

  const rx = pad + step.x * cell + cell / 2;
  const ry = pad + step.y * cell + cell / 2;

  return (
    <div className="relative flex flex-col overflow-hidden rounded-2xl border border-line bg-[#26412c] select-none">
      {/* Верхняя панель HUD поверх травяного поля */}
      <div className="relative z-10 flex items-center justify-between gap-2 px-3 py-2 text-xs text-white/90">
        <div className="flex items-center gap-2">
          <span className="rounded-lg bg-black/35 px-2 py-0.5 font-mono text-[11px] backdrop-blur-xs">
            {w}×{h}
          </span>
          {step.line > 0 && (
            <span className="rounded-lg bg-black/35 px-2 py-0.5 font-mono text-[11px] backdrop-blur-xs">
              строка {step.line}
            </span>
          )}
        </div>
        <div className="flex items-center gap-1.5">
          {success && (
            <span className="rounded-lg bg-ok px-2 py-0.5 text-[11px] font-semibold text-white shadow-xs">
              ✓ Цель достигнута
            </span>
          )}
          {crashed && (
            <span className="rounded-lg bg-danger px-2 py-0.5 text-[11px] font-semibold text-white shadow-xs">
              ✕ Столкновение
            </span>
          )}
          <div className="flex rounded-lg bg-black/35 p-0.5 text-[11px] backdrop-blur-xs">
            <button
              type="button"
              onClick={() => setView3d(true)}
              className={`cursor-pointer rounded-md px-2 py-0.5 font-medium transition-colors ${view3d ? "bg-white/20 text-white" : "text-white/65 hover:text-white"}`}
            >
              2.5D
            </button>
            <button
              type="button"
              onClick={() => setView3d(false)}
              className={`cursor-pointer rounded-md px-2 py-0.5 font-medium transition-colors ${!view3d ? "bg-white/20 text-white" : "text-white/65 hover:text-white"}`}
            >
              2D
            </button>
          </div>
        </div>
      </div>

      {/* Сцена с плитками, стенами, базой и Роботом */}
      <div
        className="relative flex min-h-[280px] flex-1 items-center justify-center overflow-hidden px-4 pt-1 pb-5 sm:min-h-[340px]"
        style={{
          backgroundImage:
            "radial-gradient(circle at 30% 20%, rgba(110, 175, 110, 0.25), transparent 55%), radial-gradient(circle at 80% 80%, rgba(16, 40, 22, 0.55), transparent 60%)",
        }}
      >
        <div
          className="w-full max-w-[440px] transition-transform duration-300"
          style={{
            perspective: "900px",
          }}
        >
          <div
            className="rounded-xl transition-transform duration-300"
            style={
              view3d
                ? {
                    transform: "rotateX(28deg) scale(0.96)",
                    boxShadow: "0 16px 0 #7b776c, 0 26px 36px rgba(0, 0, 0, 0.45)",
                  }
                : {
                    boxShadow: "0 8px 24px rgba(0, 0, 0, 0.35)",
                  }
            }
          >
            <svg viewBox={`0 0 ${vbW} ${vbH}`} className="block h-auto w-full rounded-xl bg-[#b9b09c]">
              {/* Плитки поля */}
              {Array.from({ length: h }, (_, y) =>
                Array.from({ length: w }, (_, x) => {
                  const key = `${x},${y}`;
                  const isTarget = field.target && field.target[0] === x && field.target[1] === y;
                  const isPainted = paintedSet.has(key);
                  const needPaint = paintTargetSet.has(key);
                  const cx = pad + x * cell;
                  const cy = pad + y * cell;

                  let fill = (x + y) % 2 === 0 ? "#c7b28a" : "#bfa980";
                  if (isPainted) fill = "#38a169";
                  if (isTarget) fill = "#4ade80";

                  return (
                    <g key={key}>
                      <rect
                        x={cx + 1.5}
                        y={cy + 1.5}
                        width={cell - 3}
                        height={cell - 3}
                        rx={5}
                        fill={fill}
                        stroke={isTarget ? "#facc15" : isPainted ? "#15803d" : "#8c7b5d"}
                        strokeWidth={isTarget ? 3.5 : 1.5}
                      />
                      {/* Подпись базы */}
                      {isTarget && (
                        <text
                          x={cx + cell / 2}
                          y={cy + cell - 10}
                          textAnchor="middle"
                          fontSize="10"
                          fontWeight="700"
                          fill="#14532d"
                          opacity="0.75"
                        >
                          БАЗА
                        </text>
                      )}
                      {/* Метка клетки, которую нужно закрасить */}
                      {needPaint && !isPainted && (
                        <polygon
                          points={`${cx + cell / 2},${cy + 20} ${cx + cell - 20},${cy + cell / 2} ${cx + cell / 2},${cy + cell - 20} ${cx + 20},${cy + cell / 2}`}
                          fill="#fef08a"
                          stroke="#ca8a04"
                          strokeWidth="2"
                        />
                      )}
                      {needPaint && isPainted && (
                        <circle cx={cx + cell - 12} cy={cy + 12} r="5" fill="#dcfce7" stroke="#166534" strokeWidth="1.5" />
                      )}
                      {/* Координаты в 2D-режиме */}
                      {!view3d && x === 0 && (
                        <text x={cx + 6} y={cy + 14} fontSize="10" fill="#5c4f38" opacity="0.7">
                          {y + 1}
                        </text>
                      )}
                      {!view3d && y === 0 && (
                        <text x={cx + cell - 12} y={cy + 14} fontSize="10" fill="#5c4f38" opacity="0.7">
                          {x + 1}
                        </text>
                      )}
                    </g>
                  );
                }),
              )}

              {/* Внутренние стены между клетками */}
              {Array.from(wallSet).map((wall) => {
                const [kind, coords] = wall.split(":");
                if (!coords) return null;
                const [wx, wy] = coords.split(",").map(Number);
                if (kind === "h") {
                  const x1 = pad + wx * cell;
                  const y1 = pad + wy * cell;
                  return (
                    <rect
                      key={wall}
                      x={x1 - 2}
                      y={y1 - 4}
                      width={cell + 4}
                      height={8}
                      rx={3}
                      fill="#334155"
                      stroke="#f8fafc"
                      strokeWidth="1.5"
                    />
                  );
                }
                if (kind === "v") {
                  const x1 = pad + wx * cell;
                  const y1 = pad + wy * cell;
                  return (
                    <rect
                      key={wall}
                      x={x1 - 4}
                      y={y1 - 2}
                      width={8}
                      height={cell + 4}
                      rx={3}
                      fill="#334155"
                      stroke="#f8fafc"
                      strokeWidth="1.5"
                    />
                  );
                }
                return null;
              })}

              {/* Персонаж: Робот */}
              <g
                style={{
                  transform: `translate(${rx}px, ${ry}px)`,
                  transition: "transform 180ms cubic-bezier(0.22, 1, 0.36, 1)",
                }}
              >
                <RobotSprite dir={step.dir} crashed={Boolean(crashed || step.action === "crash")} />
              </g>
            </svg>
          </div>
        </div>
      </div>
    </div>
  );
}

function RobotSprite({ dir, crashed }: { dir: RobotDir; crashed: boolean }) {
  const eyeShift =
    dir === "right" ? [4, 0] : dir === "left" ? [-4, 0] : dir === "up" ? [0, -3] : [0, 3];
  return (
    <g>
      {/* Тень */}
      <ellipse cx="0" cy="18" rx="18" ry="7" fill="rgba(0,0,0,0.28)" />
      {/* Корпус */}
      <rect
        x="-16"
        y="-14"
        width="32"
        height="30"
        rx="11"
        fill={crashed ? "#fecaca" : "#f8fafc"}
        stroke={crashed ? "#dc2626" : "#0f766e"}
        strokeWidth="2.5"
      />
      {/* Антенна */}
      <line x1="0" y1="-14" x2="0" y2="-23" stroke="#0f766e" strokeWidth="2.5" strokeLinecap="round" />
      <circle cx="0" cy="-25" r="3.5" fill={crashed ? "#ef4444" : "#22c55e"} />
      {/* Визор */}
      <rect x="-11" y="-8" width="22" height="12" rx="5" fill="#0f172a" />
      {/* Глазки смотрят в сторону движения */}
      {crashed ? (
        <g stroke="#ef4444" strokeWidth="2" strokeLinecap="round">
          <line x1="-6" y1="-4" x2="-2" y2="0" />
          <line x1="-2" y1="-4" x2="-6" y2="0" />
          <line x1="2" y1="-4" x2="6" y2="0" />
          <line x1="6" y1="-4" x2="2" y2="0" />
        </g>
      ) : (
        <g transform={`translate(${eyeShift[0]}, ${eyeShift[1]})`}>
          <circle cx="-4" cy="-2" r="2.3" fill="#38bdf8" />
          <circle cx="4" cy="-2" r="2.3" fill="#38bdf8" />
        </g>
      )}
      {/* Декоративная полоса на груди */}
      <rect x="-8" y="8" width="16" height="3.5" rx="1.75" fill="#0d9488" opacity="0.7" />
    </g>
  );
}
