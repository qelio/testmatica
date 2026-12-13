"""Генерация печатных черновиков A4 и ведомости логинов/паролей для учителя (решение №90).

Все координаты блоков задаются в миллиметрах от левого верхнего угла листа A4 (210×297 мм),
чтобы макет в визуальном конструкторе 1-в-1 совпадал с итоговым PDF.
"""

import io
from dataclasses import dataclass
from typing import Literal

from reportlab.lib.colors import HexColor, black, white
from reportlab.lib.pagesizes import A4
from reportlab.lib.units import mm
from reportlab.pdfbase.pdfmetrics import stringWidth
from reportlab.pdfgen.canvas import Canvas
from testmatica_common.pdf import fit_text, register_fonts

PAGE_W_MM = 210.0
PAGE_H_MM = 297.0
MARGIN_X = 12.0  # мм

INK = HexColor("#111827")
MUTED = HexColor("#4B5563")
BORDER = HexColor("#1F2937")
GRID_COLOR = HexColor("#D1D5DB")
HEADER_BG = HexColor("#F3F4F6")
BRAND = HexColor("#1F9D63")


@dataclass
class DraftBlockSpec:
    page: Literal[1, 2]
    kind: Literal["task", "scratch"]
    label: str
    x: float
    y: float
    w: float
    h: float
    answer_box: bool = True
    grid: Literal["none", "grid5", "lines"] = "none"


@dataclass
class DraftSheetSpec:
    title: str
    subtitle: str
    back_title: str
    instructions: str
    footer_left: str
    footer_right: str
    duplex: bool
    show_class: bool
    show_variant: bool
    show_credentials: bool
    reserve_count: int
    blocks: list[DraftBlockSpec]


@dataclass
class DraftStudent:
    full_name: str
    class_title: str
    variant: int | None
    login: str
    password: str
    is_reserve: bool = False


def _mm_y(y_top_mm: float, h_mm: float = 0.0) -> float:
    """Перевод координаты сверху вниз (мм) в систему ReportLab (снизу вверх, пункты)."""
    return (PAGE_H_MM - y_top_mm - h_mm) * mm


def _wrap_lines(text: str, font: str, size: float, max_w: float) -> list[str]:
    """Простой перенос текста по словам с сохранением ручных переводов строк."""
    out: list[str] = []
    for raw_line in text.splitlines():
        words = raw_line.split()
        if not words:
            out.append("")
            continue
        cur = words[0]
        for w in words[1:]:
            cand = f"{cur} {w}"
            if stringWidth(cand, font, size) <= max_w:
                cur = cand
            else:
                out.append(cur)
                cur = w
        out.append(cur)
    return out


def _draw_gecko_logo(c: Canvas, x: float, y: float, height: float) -> float:
    """Векторный значок ТестМатики (геккон из logo-mark.tsx, viewBox 210x200). Возвращает ширину."""
    s = height / 200.0
    w = 210.0 * s

    def pt(sx: float, sy: float) -> tuple[float, float]:
        return x + sx * s, y + (200.0 - sy) * s

    c.saveState()
    c.setLineJoin(1)  # round
    c.setLineCap(1)  # round

    # Шипы на спине
    spike = HexColor("#157a4c")
    c.setFillColor(spike)
    c.setStrokeColor(spike)
    c.setLineWidth(6.0 * s)
    for poly in (
        [(34, 132), (12, 112), (32, 102)],
        [(48, 92), (24, 72), (52, 68)],
        [(76, 46), (80, 20), (98, 40)],
    ):
        p = c.beginPath()
        p.moveTo(*pt(*poly[0]))
        p.lineTo(*pt(*poly[1]))
        p.lineTo(*pt(*poly[2]))
        p.close()
        c.drawPath(p, stroke=1, fill=1)

    # Тело геккона
    c.setFillColor(HexColor("#1f9d63"))
    body = c.beginPath()
    body.moveTo(*pt(30, 192))
    body.curveTo(*pt(20, 140), *pt(30, 90), *pt(60, 60))
    body.curveTo(*pt(85, 35), *pt(125, 30), *pt(150, 50))
    body.curveTo(*pt(165, 62), *pt(172, 72), *pt(186, 76))
    body.curveTo(*pt(202, 81), *pt(206, 100), *pt(196, 112))
    body.curveTo(*pt(186, 124), *pt(160, 128), *pt(135, 126))
    body.curveTo(*pt(115, 125), *pt(106, 140), *pt(110, 192))
    body.close()
    c.drawPath(body, stroke=0, fill=1)

    # Светлое брюшко
    c.setFillColor(HexColor("#9be7b4"))
    belly = c.beginPath()
    belly.moveTo(*pt(72, 192))
    belly.curveTo(*pt(78, 158), *pt(100, 134), *pt(136, 126))
    belly.curveTo(*pt(116, 134), *pt(108, 158), *pt(110, 192))
    belly.close()
    c.drawPath(belly, stroke=0, fill=1)

    # Пиксельные пятнышки
    c.setFillColor(HexColor("#b8f04a"))
    for rx, ry in ((34, 116), (49, 131), (64, 116), (79, 101)):
        px, py = pt(rx, ry + 13)
        c.roundRect(px, py, 13 * s, 13 * s, 3 * s, stroke=0, fill=1)

    # Глаз (белок, зрачок, блик)
    c.setFillColor(white)
    c.circle(*pt(118, 74), 24 * s, stroke=0, fill=1)
    logo_ink = HexColor("#0e3b2a")
    c.setFillColor(logo_ink)
    c.circle(*pt(127, 80), 12 * s, stroke=0, fill=1)
    c.setFillColor(white)
    c.circle(*pt(132, 75), 3.5 * s, stroke=0, fill=1)

    # Веко (прикрывает верхнюю часть глаза, срезанную линией брови)
    c.saveState()
    clip = c.beginPath()
    clip.circle(*pt(118, 74), 24.4 * s)
    c.clipPath(clip, stroke=0, fill=0)
    c.setFillColor(HexColor("#1f9d63"))
    lid = c.beginPath()
    lid.moveTo(*pt(86, 52))
    lid.lineTo(*pt(154, 67))
    lid.lineTo(*pt(154, 42))
    lid.lineTo(*pt(86, 42))
    lid.close()
    c.drawPath(lid, stroke=0, fill=1)
    c.restoreState()

    # Бровь
    c.setStrokeColor(logo_ink)
    c.setLineWidth(7.0 * s)
    c.line(*pt(90, 53), *pt(150, 66))

    # Ноздря
    c.saveState()
    nx, ny = pt(182, 88)
    c.translate(nx, ny)
    c.rotate(15)
    c.setFillColor(logo_ink)
    c.ellipse(-5 * s, -3.2 * s, 5 * s, 3.2 * s, stroke=0, fill=1)
    c.restoreState()

    # Улыбка (квадратичные Безье в кубические: C1 = P0 + 2/3*(Q-P0), C2 = P2 + 2/3*(Q-P2))
    c.setStrokeColor(logo_ink)
    c.setLineWidth(5.0 * s)
    for (p0, q, p2) in (
        ((140, 108), (166, 116), (192, 103)),
        ((140, 108), (133, 106), (132, 99)),
    ):
        c1 = (p0[0] + 2 / 3 * (q[0] - p0[0]), p0[1] + 2 / 3 * (q[1] - p0[1]))
        c2 = (p2[0] + 2 / 3 * (q[0] - p2[0]), p2[1] + 2 / 3 * (q[1] - p2[1]))
        smile = c.beginPath()
        smile.moveTo(*pt(*p0))
        smile.curveTo(*pt(*c1), *pt(*c2), *pt(*p2))
        c.drawPath(smile, stroke=1, fill=0)

    c.restoreState()
    return w


def _draw_top_header(c: Canvas, left_title: str, right_text: str) -> None:
    """Шапка листа: название работы слева, предмет + домен и логотип ТестМатики справа, разделительная линия."""
    left_x = MARGIN_X * mm
    right_x = (PAGE_W_MM - MARGIN_X) * mm
    y_text = _mm_y(14.5)

    # Логотип ТестМатики (векторный геккон) справа
    logo_h = 7.4 * mm
    logo_w = logo_h * (210.0 / 200.0)
    _draw_gecko_logo(c, right_x - logo_w, y_text - 1.4 * mm, logo_h)

    # Подпись справа
    sub_x = right_x - logo_w - 2.2 * mm
    c.setFillColor(INK)
    sub_txt, sub_sz = fit_text(right_text, "Sans-Bold", 9.0, 68 * mm, min_size=7.0)
    c.setFont("Sans-Bold", sub_sz)
    c.drawRightString(sub_x, y_text + 0.4 * mm, sub_txt)

    # Заголовок слева
    avail_left = (sub_x - stringWidth(sub_txt, "Sans-Bold", sub_sz) - 4 * mm) - left_x
    title_txt, title_sz = fit_text(left_title, "Sans-Bold", 13.5, max(40 * mm, avail_left), min_size=9.5)
    c.setFillColor(INK)
    c.setFont("Sans-Bold", title_sz)
    c.drawString(left_x, y_text, title_txt)

    # Горизонтальная линия под шапкой
    c.setStrokeColor(INK)
    c.setLineWidth(1.2)
    c.line(left_x, _mm_y(17.5), right_x, _mm_y(17.5))


def _draw_student_table(c: Canvas, spec: DraftSheetSpec, student: DraftStudent, top_mm: float) -> float:
    """Таблица с ФИО, классом, вариантом, логином и паролем. Возвращает Y нижней границы (мм)."""
    x0 = MARGIN_X * mm
    total_w = PAGE_W_MM - 2 * MARGIN_X

    if student.is_reserve:
        banner_h = 6.2
        c.setFillColor(INK)
        c.rect(x0, _mm_y(top_mm, banner_h), total_w * mm, banner_h * mm, stroke=0, fill=1)
        c.setFillColor(white)
        c.setFont("Sans-Bold", 8.5)
        c.drawCentredString(
            (PAGE_W_MM / 2) * mm,
            _mm_y(top_mm + banner_h - 1.9),
            "РЕЗЕРВНЫЙ ЛИСТ — фамилию, имя, класс, логин и пароль впишите от руки",
        )
        top_mm += banner_h + 1.5

    # Собираем колонки с долями ширины
    cols: list[tuple[str, str, float, str]] = [("ФАМИЛИЯ, ИМЯ", student.full_name, 0.38, "Sans-Bold")]
    if spec.show_class:
        cols.append(("КЛАСС", student.class_title, 0.13, "Sans-Bold"))
    if spec.show_variant:
        var_str = "" if student.is_reserve else (str(student.variant) if student.variant else "—")
        cols.append(("ВАРИАНТ", var_str, 0.11, "Sans-Bold"))
    if spec.show_credentials:
        cols.append(("ЛОГИН", student.login, 0.20, "Mono-Bold"))
        cols.append(("ПАРОЛЬ", student.password, 0.18, "Mono-Bold"))

    # Нормализуем доли на всю ширину
    weight_sum = sum(col[2] for col in cols)
    row_h = 12.0  # мм
    y_bottom = _mm_y(top_mm, row_h)

    c.setStrokeColor(BORDER)
    c.setLineWidth(0.8)
    cur_x = MARGIN_X
    for label, val, w_share, font in cols:
        col_w = total_w * (w_share / weight_sum)
        c.rect(cur_x * mm, y_bottom, col_w * mm, row_h * mm, stroke=1, fill=0)
        c.setFillColor(MUTED)
        c.setFont("Sans", 6.5)
        c.drawString((cur_x + 2.0) * mm, _mm_y(top_mm + 3.4), label)
        if val:
            txt, sz = fit_text(val, font, 11.0, (col_w - 4.0) * mm, min_size=7.5)
            c.setFillColor(INK)
            c.setFont(font, sz)
            c.drawString((cur_x + 2.0) * mm, _mm_y(top_mm + 9.8), txt)
        cur_x += col_w

    return top_mm + row_h


def _draw_instructions(c: Canvas, text: str, top_mm: float, max_bottom_mm: float) -> float:
    """Памятка под карточкой ученика. Возвращает нижний Y (мм)."""
    if not text.strip():
        return top_mm
    max_w = (PAGE_W_MM - 2 * MARGIN_X) * mm
    font, size, leading = "Sans", 8.0, 3.6
    lines = _wrap_lines(text.strip(), font, size, max_w)
    c.setFillColor(INK)
    c.setFont(font, size)
    y = top_mm + 3.0
    for line in lines:
        if y > max_bottom_mm:
            break
        if line:
            c.drawString(MARGIN_X * mm, _mm_y(y), line)
        y += leading
    return y


def _draw_grid(c: Canvas, x: float, y: float, w: float, h: float, grid: str) -> None:
    """Разлиновка внутри блока: клетка 5 мм или линейка 7 мм."""
    if grid == "none":
        return
    c.saveState()
    c.setStrokeColor(GRID_COLOR)
    c.setLineWidth(0.35)
    if grid == "grid5":
        step = 5.0
        gx = x + step
        while gx < x + w - 0.5:
            c.line(gx * mm, _mm_y(y), gx * mm, _mm_y(y + h))
            gx += step
        gy = y + step
        while gy < y + h - 0.5:
            c.line(x * mm, _mm_y(gy), (x + w) * mm, _mm_y(gy))
            gy += step
    elif grid == "lines":
        step = 7.0
        gy = y + step
        while gy < y + h - 0.5:
            c.line(x * mm, _mm_y(gy), (x + w) * mm, _mm_y(gy))
            gy += step
    c.restoreState()


def _draw_block(c: Canvas, b: DraftBlockSpec) -> None:
    """Отрисовка одного блока задания или свободного черновика по точным мм-координатам."""
    x_pt, y_pt = b.x * mm, _mm_y(b.y, b.h)
    w_pt, h_pt = b.w * mm, b.h * mm

    # Разлиновка под рамкой
    _draw_grid(c, b.x, b.y, b.w, b.h, b.grid)

    # Внешняя рамка блока
    c.setStrokeColor(BORDER)
    c.setLineWidth(0.75)
    c.rect(x_pt, y_pt, w_pt, h_pt, stroke=1, fill=0)

    if b.kind == "scratch":
        if b.label:
            c.setFillColor(MUTED)
            c.setFont("Sans-Bold", 7.5)
            c.drawString((b.x + 2.5) * mm, _mm_y(b.y + 4.5), b.label.upper())
        return

    # Блок задания: плашка с номером в левом верхнем углу
    badge_h = 6.2
    badge_w = max(7.5, min(26.0, stringWidth(b.label, "Sans-Bold", 9.0) / mm + 4.0))
    c.setFillColor(white)
    c.setStrokeColor(BORDER)
    c.setLineWidth(0.75)
    c.rect(x_pt, _mm_y(b.y, badge_h), badge_w * mm, badge_h * mm, stroke=1, fill=1)
    c.setFillColor(INK)
    lbl, sz = fit_text(b.label, "Sans-Bold", 9.0, (badge_w - 2.0) * mm, min_size=6.5)
    c.setFont("Sans-Bold", sz)
    c.drawCentredString((b.x + badge_w / 2) * mm, _mm_y(b.y + 4.4), lbl)

    # Поле «Ответ:» внизу блока
    if b.answer_box and b.h >= 16.0:
        ans_h = 6.5
        if b.w >= 115.0:
            # Широкий блок (1 колонка): «Ответ:» в правом нижнем углу, как в примере 9 класса
            ans_total_w = min(84.0, b.w * 0.45)
            ans_x = b.x + b.w - ans_total_w
        else:
            # Узкий блок (2 колонки): «Ответ:» на всю ширину внизу, как в компактном примере
            ans_total_w = b.w
            ans_x = b.x
        lbl_w = 13.5
        c.setFillColor(white)
        c.setStrokeColor(BORDER)
        c.setLineWidth(0.75)
        c.rect(ans_x * mm, y_pt, ans_total_w * mm, ans_h * mm, stroke=1, fill=1)
        c.line((ans_x + lbl_w) * mm, y_pt, (ans_x + lbl_w) * mm, y_pt + ans_h * mm)
        c.setFillColor(INK)
        c.setFont("Sans-Bold", 8.0)
        c.drawCentredString((ans_x + lbl_w / 2) * mm, y_pt + 2.0 * mm, "Ответ:")


def _draw_footer(c: Canvas, left: str, right: str) -> None:
    if not left and not right:
        return
    c.setFillColor(MUTED)
    c.setFont("Sans", 7.5)
    y = _mm_y(291.5)
    if left and not right:
        c.drawCentredString((PAGE_W_MM / 2) * mm, y, left)
    else:
        if left:
            c.drawString(MARGIN_X * mm, y, left)
        if right:
            c.drawRightString((PAGE_W_MM - MARGIN_X) * mm, y, right)


def _draw_front(c: Canvas, spec: DraftSheetSpec, student: DraftStudent) -> None:
    _draw_top_header(c, spec.title, spec.subtitle)
    bottom = _draw_student_table(c, spec, student, top_mm=20.0)
    front_blocks = [b for b in spec.blocks if b.page == 1]
    min_block_y = min((b.y for b in front_blocks), default=285.0)
    _draw_instructions(c, spec.instructions, top_mm=bottom + 1.5, max_bottom_mm=min_block_y - 2.0)
    for b in front_blocks:
        _draw_block(c, b)
    _draw_footer(c, spec.footer_left, spec.footer_right)


def _draw_back(c: Canvas, spec: DraftSheetSpec) -> None:
    _draw_top_header(c, spec.back_title or f"{spec.title} · оборот", spec.subtitle)
    for b in spec.blocks:
        if b.page == 2:
            _draw_block(c, b)
    _draw_footer(c, "", spec.footer_right)


def build_drafts_pdf(
    spec: DraftSheetSpec,
    students: list[DraftStudent],
    mode: Literal["single", "duplex", "front", "back"] = "single",
) -> bytes:
    """Собрать PDF с черновиками. mode: single (1 стр/ученик), duplex (лицо+оборот подряд), front/back (отдельно)."""
    register_fonts()
    buf = io.BytesIO()
    c = Canvas(buf, pagesize=A4)
    c.setTitle(spec.title)

    all_sheets = list(students) + [
        DraftStudent(full_name="", class_title="", variant=None, login="", password="", is_reserve=True)
        for _ in range(spec.reserve_count)
    ]

    for sheet in all_sheets:
        if mode in ("single", "front"):
            _draw_front(c, spec, sheet)
            c.showPage()
        elif mode == "back":
            _draw_back(c, spec)
            c.showPage()
        else:  # duplex
            _draw_front(c, spec, sheet)
            c.showPage()
            _draw_back(c, spec)
            c.showPage()

    c.save()
    return buf.getvalue()


def build_roster_pdf(
    title: str,
    subtitle: str,
    students: list[DraftStudent],
    show_class: bool = True,
    show_variant: bool = False,
) -> bytes:
    """Сводная ведомость логинов и временных паролей для учителя (на 1+ листов A4)."""
    register_fonts()
    buf = io.BytesIO()
    c = Canvas(buf, pagesize=A4)
    c.setTitle(f"Логины и пароли — {title}")

    cols: list[tuple[str, float, str]] = [("№", 0.06, "Sans")]
    if show_class:
        cols.append(("Класс", 0.12, "Sans"))
    cols.append(("Фамилия, имя", 0.36, "Sans"))
    if show_variant:
        cols.append(("Вар.", 0.07, "Sans"))
    cols.append(("Логин", 0.21, "Mono"))
    cols.append(("Пароль", 0.18, "Mono"))

    total_w = PAGE_W_MM - 2 * MARGIN_X
    w_sum = sum(x[1] for x in cols)
    col_widths = [total_w * (x[1] / w_sum) for x in cols]

    row_h = 6.6
    header_y = 21.0

    def draw_table_header() -> float:
        _draw_top_header(c, f"Логины и пароли — {title}", subtitle)
        y_bot = _mm_y(header_y, row_h)
        cx = MARGIN_X
        c.setStrokeColor(BORDER)
        c.setLineWidth(0.7)
        for (lbl, _, _), cw in zip(cols, col_widths, strict=True):
            c.setFillColor(HEADER_BG)
            c.rect(cx * mm, y_bot, cw * mm, row_h * mm, stroke=1, fill=1)
            c.setFillColor(INK)
            c.setFont("Sans-Bold", 8.5)
            c.drawString((cx + 2.0) * mm, y_bot + 2.0 * mm, lbl)
            cx += cw
        return header_y + row_h

    cur_y = draw_table_header()
    for idx, st in enumerate(students, 1):
        if cur_y + row_h > 286.0:
            c.showPage()
            cur_y = draw_table_header()
        y_bot = _mm_y(cur_y, row_h)
        values: list[str] = [str(idx)]
        if show_class:
            values.append(st.class_title)
        values.append(st.full_name)
        if show_variant:
            values.append(str(st.variant) if st.variant else "—")
        values.append(st.login)
        values.append(st.password)

        cx = MARGIN_X
        c.setStrokeColor(BORDER)
        c.setLineWidth(0.5)
        for (_, _, font), cw, val in zip(cols, col_widths, values, strict=True):
            c.rect(cx * mm, y_bot, cw * mm, row_h * mm, stroke=1, fill=0)
            txt, sz = fit_text(val, font, 9.0, (cw - 3.5) * mm, min_size=6.5)
            c.setFillColor(INK)
            c.setFont(font, sz)
            c.drawString((cx + 1.8) * mm, y_bot + 2.0 * mm, txt)
            cx += cw
        cur_y += row_h

    c.save()
    return buf.getvalue()
