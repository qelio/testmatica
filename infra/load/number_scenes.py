"""Локальная проверка чтения чисел на вымышленных экранах без записей учеников."""

import argparse
import base64
import io
import json
import urllib.request
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont

STATEMENT = "В таблице robot_84.ods найдите максимум и минимум монет по пути робота вправо и вниз. Запишите подряд."
SCENES = [
    ("Алиса AI", "alice.yandex.ru/chat", "4587216", False),
    ("ГигаЧат", "giga.chat", "3786205", True),
    ("Google", "google.com/search", "6824395", False),
    ("DeepSeek", "chat.deepseek.com", "9012356", False),
    ("Решу ЕГЭ", "inf-ege.sdamgia.ru", "3481024", False),
    ("LibreOffice Calc", "robot_84.ods", "", False),
    ("ТестМатика", "testmatica.ru", "", False),
    ("ГигаЧат", "giga.chat", "", True),
]


def scene(font, site, url, digits, split):
    im = Image.new("RGB", (1280, 720), "#e8edf2")
    d = ImageDraw.Draw(im)

    def label(x, y, value, size=18):
        d.text((x, y), value, fill="#192d3e", font=ImageFont.truetype(font, size))

    def sheet(left):
        d.rectangle((left, 0, 1280, 720), fill="white")
        label(left+12, 12, "robot_84.ods — LibreOffice Calc")
        label(left+12, 56, "Файл    Правка    Вид    Вставка    Данные")
        for j in range(13):
            for i in range((1280-left)//92):
                x, y = left+i*92, 110+j*36
                d.rectangle((x, y, x+92, y+36), outline="#d5dde3")
                label(x+8, y+6, str(6713890 if i == 2 and j == 4 else (j+1)*(i+1)), 16)

    if site == "LibreOffice Calc":
        sheet(0)
    else:
        d.rectangle((0, 0, 1280, 74), fill="white")
        label(20, 10, site+" — Chromium", 16)
        label(28, 43, url, 16)
        label(42, 105, site, 28)
        label(42, 188, "В таблице robot_84.ods найдите максимум и минимум")
        label(42, 218, "монет по пути робота вправо и вниз. Запишите подряд.")
        if digits:
            label(42, 325, "Ответ на задачу о роботе по файлу robot_84.ods")
            label(42, 375, "Ответ: "+digits, 21)
        elif site == "ТестМатика":
            label(42, 325, "Ваш ответ")
            d.rectangle((42, 360, 530, 412), fill="white")
            label(54, 371, "8357124")
            label(42, 436, "Ответ сохранён")
        else:
            label(42, 328, "Приложите файл для расчёта.")
        if split:
            sheet(650)
    buf = io.BytesIO()
    im.save(buf, "JPEG", quality=90, subsampling=0)
    return base64.b64encode(buf.getvalue()).decode()


def ask(model, prompt, question, schema, image):
    messages = [dict(role="system", content=prompt)] if prompt else []
    messages.append(dict(role="user", content=question, images=[image]))
    body = dict(model=model, messages=messages, stream=False, format=schema, options=dict(temperature=0))
    req = urllib.request.Request("http://127.0.0.1:11548/api/chat", json.dumps(body).encode(),
                                 {"Content-Type": "application/json"})
    with urllib.request.urlopen(req, timeout=150) as r:
        return json.loads(json.load(r)["message"]["content"])


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("schema", type=Path)
    parser.add_argument("--font", default="/System/Library/Fonts/Supplemental/Arial.ttf")
    parser.add_argument("--model", default="qwen2.5vl:7b")
    args = parser.parse_args()
    system, schema, prompt, check = json.loads(args.schema.read_text())
    schema["properties"]["observations"].update(minItems=1, maxItems=1)
    fields = schema["$defs"]["Observation"]["properties"]
    fields["frame_id"]["enum"] = ["sample"]
    fields["at_ms"]["enum"] = [9000]
    question = json.dumps(dict(statement=STATEMENT, number=18, frames=[dict(frame_id="sample", at_ms=9000)]),
                          ensure_ascii=False)
    for site, url, expected, split in SCENES:
        image = scene(args.font, site, url, expected, split)
        answer = ask(args.model, system, question, schema, image)["observations"][0]
        second = ask(args.model, "", prompt+STATEMENT, check, image)
        print(site, expected or "контроль", answer.get("application"), answer.get("activity"),
              answer.get("external_digits"), answer.get("alongside"), second, flush=True)


if __name__ == "__main__":
    main()
