export const titles = {
  classic: "Обычный",
  confetti: "Конфетти",
  pixel: "Пиксельный взрыв",
  fireworks: "Салют",
  wave: "Неоновая волна",
  pet: "Питомец",
  sound: "Аккорд",
  rpg: "Опыт RPG",
};
export type Effect = keyof typeof titles;

// Траектории зависят от времени, поэтому предпросмотр и полный эффект совпадают.
const tau = Math.PI * 2;
const random = (n: number) =>
  Math.abs(Math.sin(n * 47.11 + 12.57) * 7654.32) % 1;
const clamp = (x: number) => Math.min(1, Math.max(0, x));

export function painter(
  canvas: HTMLCanvasElement,
  effect: Effect,
  mini = false,
) {
  const ctx = canvas.getContext("2d")!;
  const style = getComputedStyle(canvas);
  const [pink, lilac, cyan, gold, mint, light, night] = [
    "rose",
    "lilac",
    "cyan",
    "gold",
    "mint",
    "light",
    "night",
  ].map((k) => style.getPropertyValue("--fx-" + k).trim());
  const colors = [pink, cyan, gold, lilac, mint, light];
  const w = canvas.clientWidth,
    h = canvas.clientHeight;
  const ratio = Math.min(2, devicePixelRatio);
  canvas.width = Math.round(w * ratio);
  canvas.height = Math.round(h * ratio);
  const scale = Math.min(w / 440, h / 300, mini ? 1 : 1.65);
  ctx.setTransform(
    scale * ratio,
    0,
    0,
    scale * ratio,
    (w * ratio) / 2,
    (h * ratio) / 2,
  );
  const width = w / scale,
    height = h / scale;
  function star(x: number, y: number, r: number, color: string) {
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.moveTo(x, y - r);
    for (let i = 1; i <= 4; i++)
      ctx.quadraticCurveTo(
        x,
        y,
        x + r * Math.sin((i * tau) / 4),
        y - r * Math.cos((i * tau) / 4),
      );
    ctx.fill();
  }
  function line(
    x: number,
    y: number,
    u: number,
    v: number,
    color: string,
    size: number,
  ) {
    ctx.strokeStyle = color;
    ctx.lineWidth = size;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(u, v);
    ctx.stroke();
  }
  return (t: number) => {
    ctx.clearRect(-width / 2, -height / 2, width, height);
    ctx.save();
    ctx.lineCap = "round";
    const fade = clamp((2.1 - t) * 2.5);
    ctx.globalAlpha = fade;
    if (effect === "wave" || effect === "sound") {
      const sound = effect === "sound";
      for (let i = 0; i < (sound ? 45 : 9); i++) {
        const color = [cyan, lilac, pink][i % 3];
        ctx.shadowBlur = mini ? 5 : 13;
        ctx.shadowColor = color;
        if (sound) {
          const x = (i - 22) * 8;
          const a =
            (7 +
              65 *
                Math.pow(Math.sin(i * 0.43 + t * 6), 2) *
                Math.cos(x / 120)) *
            (0.6 + 0.4 * Math.sin(i * 12 + t * 8));
          line(x, -a, x, a, color, 4);
        } else {
          const gradient = ctx.createLinearGradient(
            -width / 2,
            0,
            width / 2,
            0,
          );
          gradient.addColorStop(0, cyan);
          gradient.addColorStop(0.5, color);
          gradient.addColorStop(1, pink);
          ctx.strokeStyle = gradient;
          ctx.lineWidth = i % 3 === 0 ? 2.6 : 1;
          ctx.beginPath();
          for (let x = -width / 2; x <= width / 2; x += 3) {
            const envelope = Math.exp(
              -Math.pow((x / width + 0.72 - t * 0.79) * 2.8, 2),
            );
            ctx.lineTo(
              x,
              Math.sin(x * 0.021 - t * 6 + i * 0.31) * envelope * 87 +
                (i - 4) * 5,
            );
          }
          ctx.stroke();
        }
      }
    } else if (effect === "fireworks") {
      for (const [j, x, y, delay] of [
        [0, -125, -30, 0],
        [1, 115, 2, 0.19],
        [2, 0, -66, 0.38],
      ]) {
        const age = t - delay;
        if (age < 0) continue;
        const color = [pink, cyan, gold][j];
        if (age < 0.24) {
          const pos = y + height * 0.65 * (1 - age / 0.24) ** 2;
          line(x, pos, x, pos + 30, color, 2);
          star(x, pos, 8, light);
          continue;
        }
        const u = age - 0.24;
        for (let i = 0; i < 82; i++) {
          const a = i * 2.4,
            radius = 38 + random(i) * 87;
          const r = radius * (1 - Math.exp(-3.7 * u));
          const dx = Math.cos(a),
            dy = Math.sin(a);
          const px = x + r * dx,
            py = y + r * dy + 51 * u * u;
          const tail = 22 * Math.exp(-3 * u);
          ctx.globalAlpha = clamp(1.6 - u * 1.35) * fade;
          line(
            px,
            py,
            px - dx * tail,
            py - dy * tail - 6 * u,
            i % 4 ? color : light,
            mini ? 3 : 1.55,
          );
          if (i % 4 === 0)
            star(px, py, 2 + 3 * Math.sin(i + u * 6) ** 2, light);
        }
      }
    } else if (effect === "confetti") {
      for (let i = 0; i < 150; i++) {
        const u = t - random(i) * 0.27;
        if (u < 0) continue;
        const dir = i % 2 ? 1 : -1;
        const x =
          dir *
            (Math.min(360, width * 0.52) - (140 + random(i + 4) * 390) * u) +
          14 * Math.sin(i + u * 6);
        const y = 145 - (370 + random(i + 67) * 355) * u + 395 * u * u;
        ctx.save();
        ctx.translate(x, y);
        ctx.rotate(i + u * (2 + random(i) * 6));
        ctx.fillStyle = colors[i % 6];
        if (i % 5 === 0) star(0, 0, 9, ctx.fillStyle);
        else ctx.fillRect(-4, -8, 8, 16 * Math.cos(i + u * 8));
        ctx.restore();
      }
    } else {
      const pixel = effect === "pixel";
      for (let i = 0; i < 86; i++) {
        const a = i * 2.4,
          u = clamp(t * 0.88 - random(i) * 0.17);
        const r = (1 - (1 - u) ** 4) * (50 + random(i + 10) * 175);
        const x = r * Math.cos(a),
          y = r * Math.sin(a) * 0.67 + (pixel ? 75 * u * u : -u * 48);
        ctx.globalAlpha = fade * (0.6 + 0.4 * Math.sin(t * 7 + i));
        const c = effect === "rpg" ? (i % 2 ? gold : light) : colors[i % 6];
        if (pixel) {
          ctx.fillStyle = c;
          ctx.fillRect(Math.round(x / 8) * 8, Math.round(y / 8) * 8, 10, 10);
        } else star(x, y, 3 + random(i) * 8, c);
      }
      ctx.globalAlpha = fade;
      if (pixel) {
        ctx.scale(clamp(t * 5) * (1 + 0.05 * Math.sin(t * 10)), clamp(t * 5));
        [
          "0110110",
          "1111111",
          "1111111",
          "0111110",
          "0011100",
          "0001000",
        ].forEach((row, j) => {
          [...row].forEach((v, i) => {
            if (v === "0") return;
            ctx.fillStyle = night;
            ctx.fillRect(i * 15 - 55, j * 15 - 46, 20, 20);
            ctx.fillStyle = i === 1 && j === 1 ? light : j < 3 ? pink : lilac;
            ctx.fillRect(i * 15 - 52, j * 15 - 44, 15, 15);
          });
        });
      }
      if (effect === "rpg") {
        ctx.translate(0, mini ? 0 : 30 * (1 - clamp(t * 3)) - t * 11);
        ctx.textAlign = "center";
        ctx.font = "900 italic 62px monospace";
        ctx.lineWidth = 9;
        ctx.strokeStyle = night;
        ctx.strokeText("XP ↑", 0, 6);
        ctx.fillStyle = gold;
        ctx.fillText("XP ↑", 0, 6);
        for (let i = 0; i < 14; i++) {
          ctx.fillStyle = night;
          ctx.fillRect(-100 + 14 * i, 24, 16, 22);
          ctx.fillStyle = i < 14 * clamp(t * 0.94) ? gold : lilac;
          ctx.fillRect(-97 + 14 * i, 27, 10, 16);
        }
      }
    }
    ctx.restore();
  };
}
