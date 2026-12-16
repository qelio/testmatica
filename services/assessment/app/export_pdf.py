"""Экспорт заданий теста и ведомости результатов назначенной работы в PDF (ReportLab)."""

import io
import re
from dataclasses import dataclass, field
from datetime import datetime
from typing import Any
from xml.sax.saxutils import escape

from reportlab.lib import colors
from reportlab.lib.enums import TA_CENTER, TA_LEFT, TA_RIGHT
from reportlab.lib.pagesizes import A4, landscape
from reportlab.lib.styles import ParagraphStyle
from reportlab.lib.units import mm
from reportlab.platypus import (
    KeepTogether,
    Paragraph,
    Preformatted,
    SimpleDocTemplate,
    Spacer,
    Table,
    TableStyle,
)
from testmatica_common.pdf import fit_text, register_fonts

from .drafts_pdf import _draw_gecko_logo

INK = colors.HexColor("#111827")
SOFT = colors.HexColor("#4B5563")
MUTED = colors.HexColor("#6B7280")
LINE = colors.HexColor("#D1D5DB")
LINE_SOFT = colors.HexColor("#E5E7EB")
BG_SOFT = colors.HexColor("#F9FAFB")
BG_CODE = colors.HexColor("#F3F4F6")
BRAND = colors.HexColor("#1F9D63")
BRAND_BG = colors.HexColor("#ECFDF5")
OK_BG = colors.HexColor("#DCFCE7")
OK_FG = colors.HexColor("#166534")
ERR_BG = colors.HexColor("#FEE2E2")
ERR_FG = colors.HexColor("#991B1B")
WARN_BG = colors.HexColor("#FEF3C7")
WARN_FG = colors.HexColor("#92400E")

TYPE_LABELS = {
    "choice": "Выбор ответа",
    "short": "Короткий ответ",
    "long": "Развёрнутый ответ",
    "code": "Программирование",
    "robot": "Робот (Кумир)",
}

STATUS_LABELS = {
    "graded": "Проверено",
    "pending": "На проверке",
    "in_progress": "Решает",
    "not_started": "Не начал",
}


# ---- Markdown → ReportLab Flowables ----

_LATEX_MAP = {
    r"\times": "×",
    r"\cdot": "·",
    r"\div": "÷",
    r"\pm": "±",
    r"\le": "≤",
    r"\leq": "≤",
    r"\ge": "≥",
    r"\geq": "≥",
    r"\ne": "≠",
    r"\neq": "≠",
    r"\approx": "≈",
    r"\infty": "∞",
    r"\to": "→",
    r"\rightarrow": "→",
    r"\leftarrow": "←",
    r"\Rightarrow": "⇒",
    r"\Leftrightarrow": "⇔",
    r"\in": "∈",
    r"\notin": "∉",
    r"\subset": "⊂",
    r"\cup": "∪",
    r"\cap": "∩",
    r"\land": "∧",
    r"\lor": "∨",
    r"\neg": "¬",
    r"\equiv": "≡",
    r"\alpha": "α",
    r"\beta": "β",
    r"\gamma": "γ",
    r"\delta": "δ",
    r"\pi": "π",
    r"\sigma": "σ",
    r"\omega": "ω",
    r"\Delta": "Δ",
    r"\Sigma": "Σ",
    r"\sqrt": "√",
    r"\ldots": "…",
    r"\dots": "…",
}


def _clean_latex(expr: str) -> str:
    s = expr.strip()
    # \frac{a}{b} → (a)/(b)
    s = re.sub(r"\\frac\{([^{}]+)\}\{([^{}]+)\}", r"(\1)/(\2)", s)
    for k, v in _LATEX_MAP.items():
        s = s.replace(k, v)
    s = re.sub(r"\\text\{([^{}]+)\}", r"\1", s)
    s = s.replace("{", "").replace("}", "")
    return s


def _inline_md_to_rml(text: str) -> str:
    """Превратить инлайн-разметку Markdown (код, LaTeX, жирный, курсив, ссылки) в безопасный RML для Paragraph."""
    tokens: list[str] = []

    def hold(rml: str) -> str:
        tokens.append(rml)
        return f"\x00T{len(tokens) - 1}\x00"

    # Сначала вынимаем инлайн-код `...`
    def _code_sub(m: re.Match[str]) -> str:
        return hold(f'<font face="Mono" size="8.5" backColor="#F3F4F6"> {escape(m.group(1))} </font>')

    s = re.sub(r"`([^`]+)`", _code_sub, text)

    # Инлайн-формулы $...$ и $$...$$
    def _math_sub(m: re.Match[str]) -> str:
        cleaned = _clean_latex(m.group(1))
        return hold(f'<i>{escape(cleaned)}</i>')

    s = re.sub(r"\$\$(.+?)\$\$", _math_sub, s)
    s = re.sub(r"\$([^$\n]+?)\$", _math_sub, s)

    # Картинки ![alt](url) → текстовая пометка (URL-ы в S3 могут быть приватными/недоступными в тестах)
    s = re.sub(r"!\[([^\]]*)\]\([^)]+\)", lambda m: hold(f'<font color="#6B7280">[Изображение: {escape(m.group(1) or "рисунок")}]</font>'), s)
    # Ссылки [text](url) → text
    s = re.sub(r"\[([^\]]+)\]\([^)]+\)", lambda m: hold(escape(m.group(1))), s)

    s = escape(s)
    # Жирный и курсив
    s = re.sub(r"\*\*(.+?)\*\*", r"<b>\1</b>", s)
    s = re.sub(r"__(.+?)__", r"<b>\1</b>", s)
    s = re.sub(r"(?<!\*)\*(?!\*)(.+?)(?<!\*)\*(?!\*)", r"<i>\1</i>", s)

    for idx, val in enumerate(tokens):
        s = s.replace(f"\x00T{idx}\x00", val)
    return s


def _md_to_flowables(
    text: str,
    body_style: ParagraphStyle,
    code_style: ParagraphStyle,
    list_style: ParagraphStyle,
    max_width: float,
) -> list[Any]:
    """Разбить Markdown на Flowables: абзацы, списки, блоки кода и таблицы."""
    if not text or not text.strip():
        return []
    lines = text.replace("\r\n", "\n").split("\n")
    out: list[Any] = []
    i = 0
    n = len(lines)

    while i < n:
        line = lines[i]
        stripped = line.strip()
        if not stripped:
            i += 1
            continue

        # Блок кода ```...```
        if stripped.startswith("```"):
            code_lines: list[str] = []
            i += 1
            while i < n and not lines[i].strip().startswith("```"):
                code_lines.append(lines[i])
                i += 1
            if i < n:
                i += 1
            code_txt = "\n".join(code_lines)
            box = Table([[Preformatted(code_txt, code_style)]], colWidths=[max_width])
            box.setStyle(
                TableStyle(
                    [
                        ("BACKGROUND", (0, 0), (-1, -1), BG_CODE),
                        ("BOX", (0, 0), (-1, -1), 0.5, LINE),
                        ("LEFTPADDING", (0, 0), (-1, -1), 6),
                        ("RIGHTPADDING", (0, 0), (-1, -1), 6),
                        ("TOPPADDING", (0, 0), (-1, -1), 4),
                        ("BOTTOMPADDING", (0, 0), (-1, -1), 4),
                    ]
                )
            )
            out.append(box)
            out.append(Spacer(1, 2 * mm))
            continue

        # Markdown-таблица (строка с | и следующая с ---)
        if "|" in stripped and i + 1 < n and re.match(r"^\s*\|?[\s:\-|]+\|?\s*$", lines[i + 1]):
            raw_rows: list[list[str]] = []
            while i < n and "|" in lines[i]:
                row_s = lines[i].strip().strip("|")
                if not re.match(r"^[\s:\-|]+$", row_s):
                    raw_rows.append([c.strip() for c in row_s.split("|")])
                i += 1
            if raw_rows:
                cols = max(len(r) for r in raw_rows)
                norm = [r + [""] * (cols - len(r)) for r in raw_rows]
                cell_st = ParagraphStyle("TblCell", parent=body_style, fontSize=8.5, leading=11)
                hdr_st = ParagraphStyle("TblHdr", parent=cell_st, fontName="Sans-Bold")
                data = [
                    [Paragraph(_inline_md_to_rml(c), hdr_st if ri == 0 else cell_st) for c in row]
                    for ri, row in enumerate(norm)
                ]
                tbl = Table(data, colWidths=[max_width / cols] * cols)
                tbl.setStyle(
                    TableStyle(
                        [
                            ("BACKGROUND", (0, 0), (-1, 0), BG_SOFT),
                            ("GRID", (0, 0), (-1, -1), 0.5, LINE),
                            ("VALIGN", (0, 0), (-1, -1), "TOP"),
                            ("LEFTPADDING", (0, 0), (-1, -1), 4),
                            ("RIGHTPADDING", (0, 0), (-1, -1), 4),
                            ("TOPPADDING", (0, 0), (-1, -1), 3),
                            ("BOTTOMPADDING", (0, 0), (-1, -1), 3),
                        ]
                    )
                )
                out.append(tbl)
                out.append(Spacer(1, 2 * mm))
            continue

        # Заголовки # / ## / ###
        m_hdr = re.match(r"^(#{1,4})\s+(.+)$", stripped)
        if m_hdr:
            out.append(Paragraph(f"<b>{_inline_md_to_rml(m_hdr.group(2))}</b>", body_style))
            i += 1
            continue

        # Маркированный или нумерованный список
        m_ul = re.match(r"^[-*•]\s+(.+)$", stripped)
        m_ol = re.match(r"^(\d+)[.)]\s+(.+)$", stripped)
        if m_ul:
            out.append(Paragraph(f"• {_inline_md_to_rml(m_ul.group(1))}", list_style))
            i += 1
            continue
        if m_ol:
            out.append(Paragraph(f"{m_ol.group(1)}. {_inline_md_to_rml(m_ol.group(2))}", list_style))
            i += 1
            continue

        # Обычный абзац (собираем подряд идущие текстовые строки)
        para_lines = [stripped]
        i += 1
        while i < n:
            nxt = lines[i].strip()
            if (
                not nxt
                or nxt.startswith("```")
                or re.match(r"^(#{1,4}\s+|[-*•]\s+|\d+[.)]\s+)", nxt)
                or ("|" in nxt and i + 1 < n and re.match(r"^\s*\|?[\s:\-|]+\|?\s*$", lines[i + 1]))
            ):
                break
            para_lines.append(nxt)
            i += 1
        out.append(Paragraph(_inline_md_to_rml(" ".join(para_lines)), body_style))
    return out


# ---- Экспорт заданий теста в PDF ----


@dataclass
class ExportTaskOption:
    text: str
    is_correct: bool


@dataclass
class ExportTask:
    number: int
    title: str
    task_type: str
    points: float
    statement: str
    options: list[ExportTaskOption] = field(default_factory=list)
    answers: list[dict[str, Any]] = field(default_factory=list)
    explanation: str = ""
    starter_code: str = ""
    language: str = "python"
    tests: list[tuple[str, str]] = field(default_factory=list)


@dataclass
class ExportTestSpec:
    title: str
    subtitle: str
    description: str = ""
    time_label: str = ""
    max_score: float = 0.0
    with_answers: bool = False
    tasks: list[ExportTask] = field(default_factory=list)


def _fmt_points(pts: float) -> str:
    return str(int(pts)) if float(pts).is_integer() else f"{pts:.1f}".replace(".", ",")


def _make_page_chrome(title: str, subtitle: str, page_size: tuple[float, float], margin_x: float):
    """Колонтитулы (верхняя полоса с логотипом геккона + номер страницы внизу)."""
    page_w, page_h = page_size

    def _draw(canvas, doc) -> None:
        canvas.saveState()
        left_x = margin_x
        right_x = page_w - margin_x
        top_y = page_h - 11.5 * mm

        logo_h = 5.6 * mm
        logo_w = logo_h * (210.0 / 200.0)
        _draw_gecko_logo(canvas, right_x - logo_w, top_y - 1.2 * mm, logo_h)

        sub_x = right_x - logo_w - 2.0 * mm
        sub_txt, sub_sz = fit_text(subtitle, "Sans-Bold", 8.0, 70 * mm, min_size=6.5)
        canvas.setFillColor(SOFT)
        canvas.setFont("Sans-Bold", sub_sz)
        canvas.drawRightString(sub_x, top_y, sub_txt)

        hdr_txt, hdr_sz = fit_text(title, "Sans", 8.0, right_x - left_x - 85 * mm, min_size=6.5)
        canvas.setFillColor(MUTED)
        canvas.setFont("Sans", hdr_sz)
        canvas.drawString(left_x, top_y, hdr_txt)

        canvas.setStrokeColor(LINE)
        canvas.setLineWidth(0.6)
        canvas.line(left_x, page_h - 13.8 * mm, right_x, page_h - 13.8 * mm)

        # Нижний колонтитул
        canvas.setFillColor(MUTED)
        canvas.setFont("Sans", 7.5)
        canvas.drawString(left_x, 9 * mm, "testmatica.ru")
        canvas.drawRightString(right_x, 9 * mm, f"Стр. {doc.page}")
        canvas.restoreState()

    return _draw


def build_test_tasks_pdf(spec: ExportTestSpec) -> bytes:
    """Сформировать PDF с заданиями теста (для учеников или с ответами и разбором для учителя)."""
    register_fonts()
    buf = io.BytesIO()
    margin_x = 14 * mm
    doc = SimpleDocTemplate(
        buf,
        pagesize=A4,
        leftMargin=margin_x,
        rightMargin=margin_x,
        topMargin=17 * mm,
        bottomMargin=15 * mm,
        title=spec.title,
    )
    content_w = A4[0] - 2 * margin_x

    st_title = ParagraphStyle("Title", fontName="Sans-Bold", fontSize=15, leading=19, textColor=INK, spaceAfter=3)
    st_meta = ParagraphStyle("Meta", fontName="Sans", fontSize=9, leading=13, textColor=SOFT, spaceAfter=6)
    st_body = ParagraphStyle("Body", fontName="Sans", fontSize=9.5, leading=13.5, textColor=INK, spaceAfter=3)
    st_list = ParagraphStyle("List", parent=st_body, leftIndent=10, spaceAfter=2)
    st_code = ParagraphStyle("Code", fontName="Mono", fontSize=8, leading=10.5, textColor=INK)
    st_task_hdr = ParagraphStyle("TaskHdr", fontName="Sans-Bold", fontSize=10, leading=13, textColor=INK)
    st_task_meta = ParagraphStyle("TaskMeta", fontName="Sans", fontSize=8.5, leading=11, textColor=SOFT, alignment=TA_RIGHT)
    st_opt = ParagraphStyle("Opt", fontName="Sans", fontSize=9.5, leading=13, textColor=INK, leftIndent=12, spaceAfter=2)
    st_ans = ParagraphStyle("Ans", fontName="Sans", fontSize=9, leading=13, textColor=OK_FG)

    story: list[Any] = [Paragraph(escape(spec.title), st_title)]
    meta_parts = [f"Заданий: {len(spec.tasks)}", f"Макс. балл: {_fmt_points(spec.max_score)}"]
    if spec.time_label:
        meta_parts.append(spec.time_label)
    if spec.with_answers:
        meta_parts.append('<font color="#166534"><b>Версия для учителя (с ответами и разбором)</b></font>')
    story.append(Paragraph(" · ".join(meta_parts), st_meta))

    if spec.description and spec.description.strip():
        story.extend(_md_to_flowables(spec.description, st_body, st_code, st_list, content_w))
        story.append(Spacer(1, 2 * mm))

    for t in spec.tasks:
        block: list[Any] = []
        hdr_left = f"Задание №{t.number}" + (f" · {escape(t.title)}" if t.title else "")
        hdr_right = f"{TYPE_LABELS.get(t.task_type, t.task_type)} · {_fmt_points(t.points)} б."
        hdr_tbl = Table(
            [[Paragraph(hdr_left, st_task_hdr), Paragraph(hdr_right, st_task_meta)]],
            colWidths=[content_w * 0.70, content_w * 0.30],
        )
        hdr_tbl.setStyle(
            TableStyle(
                [
                    ("BACKGROUND", (0, 0), (-1, -1), BG_SOFT),
                    ("LINEABOVE", (0, 0), (-1, 0), 0.8, BRAND),
                    ("LINEBELOW", (0, 0), (-1, -1), 0.5, LINE),
                    ("VALIGN", (0, 0), (-1, -1), "MIDDLE"),
                    ("LEFTPADDING", (0, 0), (-1, -1), 6),
                    ("RIGHTPADDING", (0, 0), (-1, -1), 6),
                    ("TOPPADDING", (0, 0), (-1, -1), 4),
                    ("BOTTOMPADDING", (0, 0), (-1, -1), 4),
                ]
            )
        )
        block.append(hdr_tbl)
        block.append(Spacer(1, 2 * mm))

        block.extend(_md_to_flowables(t.statement, st_body, st_code, st_list, content_w))

        # Варианты ответа (choice)
        if t.task_type == "choice" and t.options:
            multi = sum(1 for o in t.options if o.is_correct) > 1
            for opt in t.options:
                if spec.with_answers and opt.is_correct:
                    mark = '<font color="#166534"><b>✓</b></font>'
                    txt = f'<font color="#166534"><b>{_inline_md_to_rml(opt.text)}</b></font>'
                else:
                    mark = "□" if multi else "○"
                    txt = _inline_md_to_rml(opt.text)
                block.append(Paragraph(f"{mark}  {txt}", st_opt))
            block.append(Spacer(1, 1.5 * mm))

        # Короткий ответ (short)
        elif t.task_type == "short":
            if spec.with_answers and t.answers:
                vals = [str(a.get("value", "")) for a in t.answers if a.get("value")]
                ans_str = ", ".join(vals) if vals else "—"
                block.append(Paragraph(f"<b>Ответ:</b> {escape(ans_str)}", st_ans))
            else:
                block.append(Paragraph("Ответ: ________________________________________", st_body))
            block.append(Spacer(1, 1.5 * mm))

        # Программирование (code)
        elif t.task_type == "code":
            if t.starter_code and t.starter_code.strip():
                code_box = Table([[Preformatted(t.starter_code, st_code)]], colWidths=[content_w])
                code_box.setStyle(
                    TableStyle(
                        [
                            ("BACKGROUND", (0, 0), (-1, -1), BG_CODE),
                            ("BOX", (0, 0), (-1, -1), 0.5, LINE),
                            ("LEFTPADDING", (0, 0), (-1, -1), 6),
                            ("RIGHTPADDING", (0, 0), (-1, -1), 6),
                            ("TOPPADDING", (0, 0), (-1, -1), 4),
                            ("BOTTOMPADDING", (0, 0), (-1, -1), 4),
                        ]
                    )
                )
                block.append(code_box)
                block.append(Spacer(1, 1.5 * mm))
            if spec.with_answers and t.tests:
                rows = [[Paragraph("<b>Вход</b>", st_body), Paragraph("<b>Ожидаемый вывод</b>", st_body)]]
                for inp, exp in t.tests[:5]:
                    rows.append([Preformatted(inp or "—", st_code), Preformatted(exp or "—", st_code)])
                tt = Table(rows, colWidths=[content_w * 0.5, content_w * 0.5])
                tt.setStyle(
                    TableStyle(
                        [
                            ("BACKGROUND", (0, 0), (-1, 0), BG_SOFT),
                            ("GRID", (0, 0), (-1, -1), 0.5, LINE),
                            ("VALIGN", (0, 0), (-1, -1), "TOP"),
                            ("LEFTPADDING", (0, 0), (-1, -1), 4),
                            ("RIGHTPADDING", (0, 0), (-1, -1), 4),
                            ("TOPPADDING", (0, 0), (-1, -1), 3),
                            ("BOTTOMPADDING", (0, 0), (-1, -1), 3),
                        ]
                    )
                )
                block.append(tt)
                block.append(Spacer(1, 1.5 * mm))

        # Разбор (в версии для учителя)
        if spec.with_answers and t.explanation and t.explanation.strip():
            expl_flow = [Paragraph("<b>Разбор:</b>", st_ans)]
            expl_flow.extend(_md_to_flowables(t.explanation, st_body, st_code, st_list, content_w - 10))
            expl_tbl = Table([[expl_flow]], colWidths=[content_w])
            expl_tbl.setStyle(
                TableStyle(
                    [
                        ("BACKGROUND", (0, 0), (-1, -1), BRAND_BG),
                        ("LINEBEFORE", (0, 0), (0, -1), 2.0, BRAND),
                        ("LEFTPADDING", (0, 0), (-1, -1), 6),
                        ("RIGHTPADDING", (0, 0), (-1, -1), 6),
                        ("TOPPADDING", (0, 0), (-1, -1), 4),
                        ("BOTTOMPADDING", (0, 0), (-1, -1), 4),
                    ]
                )
            )
            block.append(expl_tbl)

        block.append(Spacer(1, 4.5 * mm))
        # Держим заголовок с началом задачи вместе, а небольшие задачи — целиком на одной странице.
        if len(t.statement) < 900 and len(t.options) <= 6:
            story.append(KeepTogether(block))
        else:
            story.extend(block)

    chrome = _make_page_chrome(spec.title, spec.subtitle, A4, margin_x)
    doc.build(story, onFirstPage=chrome, onLaterPages=chrome)
    return buf.getvalue()


# ---- Экспорт результатов назначенной работы в PDF ----


@dataclass
class ExportResultRow:
    full_name: str
    variant: int | None
    status: str  # graded | pending | in_progress | not_started
    dots: list[str]  # correct | incorrect | partial | pending | answered | empty
    score: float | None
    max_score: float
    percent: float | None
    grade: int | None


@dataclass
class ExportResultsSpec:
    title: str
    subtitle: str
    target_title: str
    exported_at: datetime
    tasks_count: int
    max_score: float
    has_variants: bool
    rows: list[ExportResultRow]
    show_grades: bool = True


def build_assignment_results_pdf(spec: ExportResultsSpec) -> bytes:
    """Сформировать альбомную ведомость результатов класса в PDF с матрицей по заданиям и сводкой."""
    register_fonts()
    buf = io.BytesIO()
    page_size = landscape(A4)
    margin_x = 12 * mm
    doc = SimpleDocTemplate(
        buf,
        pagesize=page_size,
        leftMargin=margin_x,
        rightMargin=margin_x,
        topMargin=16 * mm,
        bottomMargin=14 * mm,
        title=f"Результаты — {spec.title}",
    )
    content_w = page_size[0] - 2 * margin_x

    st_title = ParagraphStyle("RTitle", fontName="Sans-Bold", fontSize=13.5, leading=17, textColor=INK, spaceAfter=2)
    st_sub = ParagraphStyle("RSub", fontName="Sans", fontSize=8.5, leading=11.5, textColor=SOFT, spaceAfter=6)
    st_card_val = ParagraphStyle("CardVal", fontName="Sans-Bold", fontSize=12, leading=14, textColor=INK)
    st_card_lbl = ParagraphStyle("CardLbl", fontName="Sans", fontSize=7.5, leading=10, textColor=MUTED)
    st_th = ParagraphStyle("TH", fontName="Sans-Bold", fontSize=7.5, leading=9.5, textColor=INK, alignment=TA_CENTER)
    st_th_l = ParagraphStyle("THL", parent=st_th, alignment=TA_LEFT)
    st_td = ParagraphStyle("TD", fontName="Sans", fontSize=8, leading=10, textColor=INK, alignment=TA_CENTER)
    st_td_l = ParagraphStyle("TDL", parent=st_td, alignment=TA_LEFT)

    story: list[Any] = [Paragraph(escape(spec.title), st_title)]
    date_str = spec.exported_at.strftime("%d.%m.%Y %H:%M UTC")
    story.append(
        Paragraph(
            f"{escape(spec.target_title)} · сформировано {date_str}",
            st_sub,
        )
    )

    # Сводные показатели
    total = len(spec.rows)
    submitted = sum(1 for r in spec.rows if r.status in ("graded", "pending"))
    percents = [r.percent for r in spec.rows if r.percent is not None]
    avg_pct = f"{round(sum(percents) / len(percents))}%" if percents else "—"
    grade_counts = {g: sum(1 for r in spec.rows if r.grade == g) for g in (5, 4, 3, 2)}
    grades_str = " · ".join(f"{g}: {grade_counts[g]}" for g in (5, 4, 3, 2))

    cards = [
        [
            [Paragraph(f"{submitted} из {total}", st_card_val), Paragraph("сдали работу", st_card_lbl)],
            [Paragraph(avg_pct, st_card_val), Paragraph("средний результат", st_card_lbl)],
            [Paragraph(grades_str, st_card_val), Paragraph("распределение оценок", st_card_lbl)],
            [Paragraph(f"{spec.tasks_count} зад. / {_fmt_points(spec.max_score)} б.", st_card_val), Paragraph("параметры работы", st_card_lbl)],
        ]
    ]
    if not spec.show_grades:
        cards[0].pop(2)
    widths = [0.20, 0.20, 0.36, 0.24] if spec.show_grades else [0.32, 0.34, 0.34]
    cards_tbl = Table(cards, colWidths=[content_w * width for width in widths])
    cards_tbl.setStyle(
        TableStyle(
            [
                ("BACKGROUND", (0, 0), (-1, -1), BG_SOFT),
                ("BOX", (0, 0), (-1, -1), 0.6, LINE),
                ("INNERGRID", (0, 0), (-1, -1), 0.6, LINE_SOFT),
                ("LEFTPADDING", (0, 0), (-1, -1), 8),
                ("RIGHTPADDING", (0, 0), (-1, -1), 8),
                ("TOPPADDING", (0, 0), (-1, -1), 5),
                ("BOTTOMPADDING", (0, 0), (-1, -1), 5),
            ]
        )
    )
    story.append(cards_tbl)
    story.append(Spacer(1, 4 * mm))

    # Таблица учеников с матрицей заданий (показываем до 25 заданий в матрице, чтобы колонки оставались читаемыми)
    show_matrix = 0 < spec.tasks_count <= 25
    n_dots = spec.tasks_count if show_matrix else 0

    headers: list[Paragraph] = [Paragraph("№", st_th), Paragraph("Ученик", st_th_l)]
    col_widths: list[float] = [9 * mm, 52 * mm]
    if spec.has_variants:
        headers.append(Paragraph("Вар.", st_th))
        col_widths.append(10 * mm)
    headers.append(Paragraph("Статус", st_th))
    col_widths.append(22 * mm)

    dot_start_col = len(headers)
    fixed_tail = (43 if spec.show_grades else 30) * mm  # Баллы + % + Оценка
    avail_for_dots = content_w - sum(col_widths) - fixed_tail
    if show_matrix:
        dot_w = min(9.5 * mm, max(5.8 * mm, avail_for_dots / n_dots))
        for idx in range(1, n_dots + 1):
            headers.append(Paragraph(str(idx), st_th))
            col_widths.append(dot_w)
        # Лишнее место отдаём колонке «Ученик»
        extra = content_w - sum(col_widths) - fixed_tail
        if extra > 0:
            col_widths[1] += extra
    else:
        col_widths[1] += max(0.0, avail_for_dots)

    headers.extend([Paragraph("Баллы", st_th), Paragraph("%", st_th), Paragraph("Оценка", st_th)])
    col_widths.extend([17 * mm, 13 * mm, 13 * mm])

    if not spec.show_grades:
        headers.pop()
        col_widths.pop()
    table_data: list[list[Any]] = [headers]
    style_cmds: list[Any] = [
        ("BACKGROUND", (0, 0), (-1, 0), BG_SOFT),
        ("GRID", (0, 0), (-1, -1), 0.5, LINE),
        ("VALIGN", (0, 0), (-1, -1), "MIDDLE"),
        ("TOPPADDING", (0, 0), (-1, -1), 3),
        ("BOTTOMPADDING", (0, 0), (-1, -1), 3),
        ("LEFTPADDING", (0, 0), (-1, -1), 2.5),
        ("RIGHTPADDING", (0, 0), (-1, -1), 2.5),
    ]

    dot_symbols = {
        "correct": ("+", OK_BG, OK_FG),
        "incorrect": ("−", ERR_BG, ERR_FG),
        "partial": ("½", WARN_BG, WARN_FG),
        "pending": ("?", WARN_BG, WARN_FG),
        "answered": ("•", BRAND_BG, OK_FG),
        "empty": ("·", colors.white, MUTED),
    }

    for r_idx, row in enumerate(spec.rows, start=1):
        cells: list[Any] = [Paragraph(str(r_idx), st_td), Paragraph(escape(row.full_name), st_td_l)]
        if spec.has_variants:
            cells.append(Paragraph(str(row.variant) if row.variant else "—", st_td))
        cells.append(Paragraph(STATUS_LABELS.get(row.status, row.status), st_td))

        if show_matrix:
            for d_idx in range(n_dots):
                st = row.dots[d_idx] if d_idx < len(row.dots) else "empty"
                sym, bg, fg = dot_symbols.get(st, ("·", colors.white, MUTED))
                col_i = dot_start_col + d_idx
                cells.append(Paragraph(f'<font color="{fg.hexval()}"><b>{sym}</b></font>', st_td))
                if bg != colors.white:
                    style_cmds.append(("BACKGROUND", (col_i, r_idx), (col_i, r_idx), bg))

        score_s = f"{_fmt_points(row.score)} / {_fmt_points(row.max_score)}" if row.score is not None else "—"
        pct_s = f"{round(row.percent)}%" if row.percent is not None else "—"
        if row.grade is not None:
            g_col = OK_FG.hexval() if row.grade >= 4 else (ERR_FG.hexval() if row.grade <= 2 else INK.hexval())
            grade_p = Paragraph(f'<font color="{g_col}"><b>{row.grade}</b></font>', st_td)
        else:
            grade_p = Paragraph("—", st_td)

        cells.extend([Paragraph(score_s, st_td), Paragraph(pct_s, st_td), grade_p])
        table_data.append(cells if spec.show_grades else cells[:-1])

    # Итоговая строка по проценту верных решений для каждого задания
    if show_matrix and submitted > 0:
        stat_row: list[Any] = [Paragraph("", st_td), Paragraph("<b>Решили верно (%)</b>", st_td_l)]
        if spec.has_variants:
            stat_row.append(Paragraph("", st_td))
        stat_row.append(Paragraph("", st_td))
        submitted_rows = [r for r in spec.rows if r.status in ("graded", "pending")]
        stat_r_idx = len(table_data)
        for d_idx in range(n_dots):
            ok_cnt = sum(1 for r in submitted_rows if d_idx < len(r.dots) and r.dots[d_idx] == "correct")
            pct = round(ok_cnt * 100 / len(submitted_rows))
            col_i = dot_start_col + d_idx
            fg = ERR_FG.hexval() if pct < 50 else (OK_FG.hexval() if pct >= 75 else INK.hexval())
            stat_row.append(Paragraph(f'<font color="{fg}"><b>{pct}</b></font>', st_td))
            if pct < 50:
                style_cmds.append(("BACKGROUND", (col_i, stat_r_idx), (col_i, stat_r_idx), ERR_BG))
        stat_row.extend([Paragraph("", st_td), Paragraph(f"<b>{avg_pct}</b>", st_td), Paragraph("", st_td)])
        table_data.append(stat_row if spec.show_grades else stat_row[:-1])
        style_cmds.append(("BACKGROUND", (0, stat_r_idx), (dot_start_col - 1, stat_r_idx), BG_SOFT))
        style_cmds.append(("LINEABOVE", (0, stat_r_idx), (-1, stat_r_idx), 1.0, INK))

    res_tbl = Table(table_data, colWidths=col_widths, repeatRows=1)
    res_tbl.setStyle(TableStyle(style_cmds))
    story.append(res_tbl)

    if show_matrix:
        story.append(Spacer(1, 2.5 * mm))
        story.append(
            Paragraph(
                '<font color="#166534"><b>+</b></font> верно · '
                '<font color="#991B1B"><b>−</b></font> ошибка · '
                '<font color="#92400E"><b>½</b></font> частично · '
                '<font color="#92400E"><b>?</b></font> на проверке · '
                '<font color="#6B7280"><b>·</b></font> нет ответа',
                ParagraphStyle("Leg", fontName="Sans", fontSize=7.5, leading=10, textColor=MUTED),
            )
        )

    chrome = _make_page_chrome(f"Результаты · {spec.title}", spec.subtitle, page_size, margin_x)
    doc.build(story, onFirstPage=chrome, onLaterPages=chrome)
    return buf.getvalue()
