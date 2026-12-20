import { useId } from "react";
import type { Ornament, PetKind } from "@/lib/api";

export type Mood = "idle" | "walk" | "sleep" | "happy" | "oops" | "peek";

// Контур, свет, полутон, тень, акцент и цвет животика.
const palette = {
  cat: ["#6c3641", "#ffdd94", "#ffa34f", "#df6039", "#97402d", "#fff3d4"],
  dragon: ["#402568", "#dac0ff", "#a579fa", "#6941c5", "#6344b8", "#f4cdff"],
  capybara: ["#623734", "#f7c484", "#ca8553", "#935234", "#744035", "#ffdb9f"],
  robot: ["#24366a", "#ffffff", "#c3efff", "#648ddb", "#355291", "#163461"],
  frog: ["#165759", "#d8ff88", "#86e85d", "#2baa76", "#187560", "#fff9ae"],
  penguin: ["#1d224e", "#7199df", "#38548a", "#232958", "#ffa623", "#fff9e6"],
};
const spark = "M0 -10 Q1 -1 9 0 Q1 1 0 10 Q-1 1 -9 0 Q-1 -1 0 -10";
const heart = "M0 8 C-24 -6 -6 -16 0 -7 C6 -16 24 -6 0 8";

function Hat({ type }: { type: Ornament }) {
  switch (type) {
    case "none":
      return null;
    case "bow":
      return (
        <g stroke="#832451" fill="#ff538a">
          <path d="M0 0Q-25 -19 -19 6Q-18 17 0 4Q20 18 20 1Q21 -16 0 0" />
          <circle cy="2" r="6" fill="#ff9aba" />
          <path d="M-15 -4l5 2M10 -2l5 -2" stroke="#ffcede" />
        </g>
      );
    case "crown":
      return (
        <g fill="#ffbe30" stroke="#9e4f23">
          <path d="M-17 6L-23 -13L-9 -6L0 -20L9 -6L23 -13L17 6Z" />
          <path d="M-16 0H16" stroke="#fff499" />
          <path d="M0 -11L4 -6L0 -2L-4 -6Z" fill="#ff5084" />
          {[-22, 0, 22].map((x) => (
            <circle key={x} cx={x} cy={x ? -13 : -20} r="3" fill="#fff49c" />
          ))}
        </g>
      );
    case "sprout":
      return (
        <g stroke="#206448" fill="#76dc60">
          <path d="M0 6V-6Q-18 -3 -20 -19Q-2 -20 0 -6Q3 -25 20 -22Q19 -7 0 -6" />
          <path d="M4 -10L13 -16M-5 -10L-12 -14" stroke="#ceff84" />
        </g>
      );
    case "star":
      return (
        <g fill="#ffda50" stroke="#ab511c">
          <path d="M0 -17L6 -7L18 -5L10 4L11 16L0 11L-11 16L-10 4L-18 -5L-6 -7Z" />
          <path d="M-10 -2L-4 -4L0 -10" fill="none" stroke="#fffac9" />
        </g>
      );
  }
}

export function PetArt({
  kind,
  accessory,
  mood = "idle",
}: {
  kind: PetKind;
  accessory: Ornament;
  mood?: Mood;
}) {
  const id = useId().replace(/:/g, "");
  const [ink, light, base, shade, accent, cream] = palette[kind];
  const cat = kind === "cat",
    dragon = kind === "dragon",
    cap = kind === "capybara",
    bot = kind === "robot",
    frog = kind === "frog",
    bird = kind === "penguin";
  const fill = `url(#${id})`;
  const happy = mood === "happy",
    sleep = mood === "sleep",
    oops = mood === "oops";
  const eyes = bot ? "#65fbff" : "#271b35";
  return (
    <svg
      viewBox="0 0 160 160"
      aria-hidden
      className="pet-art"
      data-mood={mood}
      data-pet={kind}
      fill={fill}
      stroke={ink}
      strokeWidth="3"
      strokeLinejoin="round"
      strokeLinecap="round"
    >
      <defs>
        <radialGradient id={id} cx=".38" cy=".2" r=".82">
          <stop stopColor={light} />
          <stop offset=".6" stopColor={base} />
          <stop offset="1" stopColor={shade} />
        </radialGradient>
      </defs>
      <ellipse
        className="pet-shadow"
        cx="80"
        cy="145"
        rx="43"
        ry="6"
        fill="#351952"
        opacity=".19"
        stroke="none"
      />
      <g className="pet-motion">
        {cat && (
          <g className="pet-tail">
            <path d="M60 129Q14 146 16 104" fill="none" strokeWidth="19" />
            <path
              d="M60 129Q14 146 16 104"
              fill="none"
              stroke={base}
              strokeWidth="13"
            />
            <path d="M16 104L16 110" stroke={cream} strokeWidth="13" />
            <path
              d="M15 124L23 118M23 132L29 125"
              stroke={accent}
              strokeWidth="4"
            />
          </g>
        )}
        {dragon && (
          <g className="pet-tail">
            <path d="M71 136Q14 150 16 99Q29 130 62 114Z" />
            <path
              d="M17 111Q-1 102 16 80Q16 92 23 93L26 86Q35 105 17 111"
              fill="#ff8941"
              stroke="#933451"
            />
            <path
              d="M18 106Q11 101 18 96Q25 102 18 106"
              stroke="none"
              fill="#fff07e"
            />
          </g>
        )}
        {[-1, 1].map((s) => (
          <g key={s} transform={s === 1 ? "" : "translate(160) scale(-1 1)"}>
            {dragon && (
              <g className="pet-wing">
                <path
                  d="M99 117Q123 76 151 87Q141 98 144 114Q128 106 122 124L105 122Z"
                  fill="#915ad5"
                />
                <path
                  d="M108 116Q120 97 142 91Q130 97 124 110Z"
                  fill="#fd9cdd"
                  strokeWidth="2"
                />
              </g>
            )}
            <g className={s === 1 ? "pet-step" : "pet-step alt"}>
              {bot ? (
                <rect x="88" y="126" width="23" height="17" rx="6" />
              ) : (
                <path
                  d="M87 128Q111 114 119 136Q124 146 99 144Q86 145 87 128"
                  fill={bird ? "#ffa537" : frog ? cream : fill}
                />
              )}
              {!bot && <path d="M109 138V142M102 139V143" strokeWidth="2" />}
            </g>
          </g>
        ))}
        <g className="pet-body">
          {bot ? (
            <rect x="48" y="85" width="64" height="49" rx="17" />
          ) : (
            <path d="M53 88C26 132 60 137 80 137S135 130 107 88Z" />
          )}
          <ellipse
            cx="81"
            cy="117"
            rx={bot ? 16 : 21}
            ry={bot ? 11 : 16}
            fill={cream}
            stroke="none"
          />
          {bot && (
            <path
              transform="translate(81 118) scale(.65)"
              d={heart}
              fill="#ff6385"
              stroke="none"
            />
          )}
          {dragon && (
            <path
              d="M67 119Q80 125 94 119M72 127Q80 130 89 127"
              stroke="#cf89df"
              fill="none"
              strokeWidth="2"
            />
          )}
          {[-1, 1].map((s) => (
            <g key={s} transform={s === 1 ? "" : "translate(160) scale(-1 1)"}>
              <g className="pet-arm">
                <path
                  d={
                    bird
                      ? "M107 93Q136 106 124 129Q117 132 103 110"
                      : "M106 93Q124 102 117 120C113 130 100 124 102 112"
                  }
                  fill={bot ? accent : fill}
                />
                {bot && <rect x="100" y="107" width="19" height="17" rx="7" />}
              </g>
            </g>
          ))}
          <g className="pet-head">
            {[-1, 1].map((s) => (
              <g
                key={s}
                transform={s === 1 ? "" : "translate(160) scale(-1 1)"}
              >
                <g className="pet-ear">
                  {cat && (
                    <>
                      <path d="M94 41Q118 7 125 23Q133 48 125 67Z" />
                      <path
                        d="M107 41L120 28L122 54Z"
                        fill="#f88583"
                        stroke="none"
                      />
                    </>
                  )}
                  {cap && (
                    <>
                      <circle cx="112" cy="39" r="14" />
                      <circle
                        cx="112"
                        cy="39"
                        r="8"
                        fill={accent}
                        stroke="none"
                      />
                    </>
                  )}
                  {dragon && (
                    <>
                      <path d="M106 55Q139 31 143 50L137 72L113 81Z" />
                      <path
                        d="M118 59L136 49L130 66Z"
                        stroke="none"
                        fill="#fa9adc"
                      />
                      <path
                        d="M96 45Q114 36 113 15Q136 46 107 54Z"
                        fill="#ffd46a"
                      />
                    </>
                  )}
                  {bot && (
                    <rect
                      x="123"
                      y="52"
                      width="16"
                      height="32"
                      rx="7"
                      fill="#5792e9"
                    />
                  )}
                </g>
              </g>
            ))}
            {bot && (
              <>
                <path d="M80 42V21" />
                <circle cx="80" cy="19" r="7" fill="#ff8098" />
              </>
            )}
            {frog ? (
              <path d="M28 66C12 18 66 13 70 41Q80 39 90 41C98 10 150 24 132 66C156 125 4 125 28 66Z" />
            ) : bot ? (
              <>
                <rect x="29" y="33" width="102" height="71" rx="24" />
                <rect
                  x="38"
                  y="46"
                  width="84"
                  height="50"
                  rx="19"
                  fill={cream}
                />
                <path d="M46 63Q46 53 60 53" stroke="#3d6299" fill="none" />
              </>
            ) : (
              <path d="M29 70C30 43 46 30 80 30S128 44 131 70C139 117 21 117 29 70Z" />
            )}
            {cat && (
              <>
                <path
                  d="M54 38Q60 51 65 50L64 34L75 32Q80 68 85 32L96 34L95 50Q101 51 106 38"
                  stroke="none"
                  fill={accent}
                />
                <path
                  d="M29 70L43 75M30 82L42 82M131 70L117 75M130 82L118 82"
                  stroke={accent}
                  strokeWidth="5"
                />
                <path
                  d="M44 91Q58 84 68 77Q80 66 92 77Q102 84 116 91Q83 114 44 91"
                  stroke="none"
                  fill={cream}
                />
                <path
                  d="M40 85L19 82M41 90L23 95M120 85L141 82M119 90L137 95"
                  strokeWidth="2"
                />
              </>
            )}
            {bird && (
              <path
                d="M80 60C57 28 28 68 41 87C52 108 108 108 119 87C132 68 103 28 80 60"
                fill={cream}
                stroke="none"
              />
            )}
            {cap && (
              <>
                <ellipse
                  cx="80"
                  cy="83"
                  rx="26"
                  ry="17"
                  fill={accent}
                  stroke="none"
                />
                <path
                  d="M69 77l5 3M91 77l-5 3"
                  stroke="#351f2a"
                  strokeWidth="4"
                />
              </>
            )}
            {dragon && (
              <>
                <path
                  d="M72 42L80 31L88 42L80 51Z"
                  fill="#fff3a2"
                  strokeWidth="2"
                />
                <ellipse
                  cx="80"
                  cy="84"
                  rx="24"
                  ry="15"
                  fill={cream}
                  stroke="none"
                />
                <path d="M73 78h1M86 78h1" strokeWidth="4" />
              </>
            )}
            {frog && (
              <path
                d="M34 79Q80 67 126 79Q112 103 80 103T34 79"
                fill={cream}
                stroke="none"
              />
            )}
            {[-1, 1].map((s) => (
              <g
                key={s}
                transform={`translate(${80 + s * (frog ? 32 : cap ? 30 : 23)} ${frog ? 49 : bot ? 70 : 67})`}
              >
                <ellipse
                  cx={s * 8}
                  cy={frog ? 20 : 13}
                  rx="8"
                  ry="4"
                  fill="#ff7390"
                  opacity={bot ? 0.85 : 0.58}
                  stroke="none"
                />
                {sleep || happy ? (
                  <path
                    d={sleep ? "M-7 0Q0 7 7 0" : "M-7 1Q0 -10 7 1"}
                    stroke={eyes}
                    strokeWidth="4"
                    fill="none"
                  />
                ) : (
                  <g className="pet-blink" stroke="none">
                    {frog && <circle r="16" fill="white" />}
                    <ellipse
                      rx={bot ? 5 : cap ? 5 : 8}
                      ry={bot ? 10 : cap ? 6 : 10}
                      fill={eyes}
                    />
                    {!bot && (
                      <>
                        <circle cx="-2" cy="-4" r={cap ? 2 : 3} fill="white" />
                        <circle cx="3" cy="4" r="1.5" fill="#fff4e8" />
                      </>
                    )}
                  </g>
                )}
              </g>
            ))}
            {bird ? (
              <path
                d="M69 77Q80 68 91 77L80 86Z"
                fill="#ffaf27"
                strokeWidth="2"
              />
            ) : (
              <g
                transform={`translate(80 ${cap || dragon ? 87 : bot ? 79 : 81})`}
                stroke={eyes}
                strokeWidth="2.7"
              >
                {happy ? (
                  <path d="M-8 -1H8Q0 16 -8 -1" fill="#ff7c91" />
                ) : oops ? (
                  <ellipse rx="4" ry="5" fill="#ff99a1" />
                ) : cat ? (
                  <>
                    <path d="M-4 -5H4L0 -1Z" fill="#6c3641" />
                    <path d="M-10 1Q-5 7 0 0Q5 7 10 1" fill="none" />
                  </>
                ) : (
                  <path
                    d={frog ? "M-17 -2 Q0 10 17 -2" : "M-6 0 Q0 6 6 0"}
                    fill="none"
                  />
                )}
              </g>
            )}
            {!cat && !frog && (
              <path d="M51 46l6 -3" stroke="#ffffff90" strokeWidth="4" />
            )}
            <g
              transform={
                accessory === "bow" || accessory === "star"
                  ? "translate(111 44) rotate(23)"
                  : "translate(80 32) rotate(-8)"
              }
            >
              <Hat type={accessory} />
            </g>
          </g>
        </g>
      </g>
      {happy && (
        <g className="pet-pop" stroke="none" fill="#ff477b">
          <path d={heart} transform="translate(130 23)" />
          <path d={spark} transform="translate(24 43)" fill="#ffcb33" />
          <path d={spark} transform="translate(141 75)" fill="#ffcb33" />
        </g>
      )}
      {sleep && (
        <path
          className="pet-pop"
          d="M118 38h9l-9 10h9M131 19h14l-14 15h14"
          fill="none"
          stroke="#9571ef"
          strokeWidth="5"
        />
      )}
      {oops && (
        <path
          className="pet-drop"
          d="M129 43Q110 69 129 69Q148 69 129 43"
          fill="#67eaff"
          stroke="#2763ab"
        />
      )}
    </svg>
  );
}
