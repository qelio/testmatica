import type { Frame } from "@/components/ai-review/client";
// Вымышленные кадры не требуют доступа к хранилищу и записям класса.
export async function screen(f: Frame) {
  const canvas = document.createElement("canvas");
  canvas.width = 1600;
  canvas.height = 900;
  const c = canvas.getContext("2d")!;
  const color = (key: string) =>
    getComputedStyle(document.documentElement)
      .getPropertyValue("--" + key)
      .trim();
  function box(x: number, y: number, w: number, h: number, tone = "surface", r = 12) {
    c.fillStyle = color(tone);
    c.beginPath();
    c.roundRect(x, y, w, h, r);
    c.fill();
  }
  function text(x: number, y: number, value: string, size = 24, bold = false, tone = "fg") {
    c.fillStyle = color(tone);
    c.font = (bold ? "600 " : "400 ") + size + "px Arial";
    c.fillText(value, x, y);
  }
  const app = f.observation!.application;
  const num = f.media_id.split("-")[1];
  box(0, 0, 1600, 900, "bg", 0);
  box(0, 0, 1600, 100, "muted", 0);
  box(28, 8, 355, 42);
  text(49, 37, app + "   ×", 20, true);
  box(112, 54, 1430, 37);
  text(24, 81, "‹   ›   ↻", 24);
  text(
    134,
    81,
    app === "ГигаЧат"
      ? "giga.chat/dialog"
      : app === "ТестМатика"
        ? "testmatica.ru/dashboard/attempts/demo"
        : "Задание " + num + " · " + app,
    20,
  );
  const task =
    num === "18" ? "Робот движется по клеткам таблицы вправо или вниз." : "Задание №" + num + " по информатике";
  if (app === "ГигаЧат") {
    box(0, 100, 340, 800, "surface", 0);
    text(32, 162, "✳  ГигаЧат", 34, true, "brand-text");
    box(25, 205, 290, 58, "muted");
    text(46, 243, "＋  Новый чат", 24, true);
    text(30, 340, "Сегодня", 21, false, "fg-soft");
    box(24, 366, 290, 65, "bg");
    text(38, 406, "Робот на поле", 23, true);
    text(424, 164, "Робот на поле", 30, true);
    box(705, 211, 800, 208, "muted", 26);
    text(739, 254, "robot_84.ods   ·   36 КБ", 21, true, "brand-text");
    text(739, 305, task, 25);
    text(739, 342, "Найди максимум и минимум монет по пути.", 25);
    text(739, 379, "Запиши два числа подряд.", 25);
    text(442, 495, "✳  ГигаЧат", 26, true, "brand-text");
    if (f.observation?.activity === "solution") {
      text(444, 552, "Вычислим суммы по строкам и столбцам. Для каждой клетки берём", 26);
      text(444, 592, "лучший из двух путей — сверху или слева.", 26);
      text(444, 652, "Максимум — 3786, минимум — 205.", 26);
      text(444, 712, "Ответ: 3786205", 32, true);
    }
    box(423, 780, 1080, 80);
    text(463, 831, "Напишите сообщение", 23, false, "fg-soft");
  } else if (app === "LibreOffice Calc") {
    text(30, 143, "Файл     Правка     Вид     Вставка     Формат     Данные     Сервис", 22);
    box(15, 165, 1550, 45);
    text(31, 197, "D5           ƒx      =МАКС(C5;D4)+B2", 21);
    for (let row = 0; row < 17; row++)
      for (let col = 0; col < 14; col++) {
        const x = 14 + col * 112,
          y = 224 + row * 39;
        box(x, y, 110, 37, row && col ? (row === 5 && col === 4 ? "brand-fill" : "surface") : "muted", 0);
        text(
          x + 36,
          y + 27,
          row
            ? col
              ? String((row * 43 + col * 17) % 103)
              : String(row)
            : col
              ? String.fromCharCode(64 + col)
              : "",
          21,
          false,
          row === 5 && col === 4 ? "on-brand" : "fg",
        );
      }
  } else if (app === "VS Code") {
    box(0, 100, 280, 800, "muted", 0);
    text(24, 154, "ПРОВОДНИК", 19, true);
    text(30, 225, "⌄  Задания ЕГЭ", 23);
    text(57, 277, "main.py", 24, true);
    [
      "from itertools import product",
      "",
      "count = 0",
      "for bits in product([0, 1], repeat=8):",
      "    if sum(bits) == 4:",
      "        count += 1",
      "",
      "print(count)",
    ].forEach((line, i) => {
      text(326, 189 + i * 47, String(i + 1), 24);
      text(406, 189 + i * 47, line, 29, true, "brand-text");
    });
  } else {
    box(0, 100, 1600, 94, "surface", 0);
    text(60, 162, "ТестМатика", 34, true, "brand-text");
    text(1280, 160, "Информатика · ЕГЭ", 24);
    box(163, 244, 1274, 513);
    text(220, 328, "Задание №" + num, 34, true);
    text(220, 412, task, 28);
    if (num === "18") {
      text(220, 464, "Найдите максимум и минимум монет по пути. Запишите числа подряд.", 27);
      text(220, 533, "↓  robot_84.ods", 26, true, "brand-text");
    }
    text(220, 612, "Ваш ответ", 21, true);
    box(220, 633, 842, 72, "muted");
    if (f.media_id.endsWith("-filled")) text(248, 680, num === "18" ? "3786205" : "", 28);
  }
  return new Promise<Blob>((resolve, reject) =>
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error())), "image/jpeg", 0.94),
  );
}
