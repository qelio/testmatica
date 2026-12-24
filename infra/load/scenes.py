"""32 синтетических кадра для измерения передачи мелкого текста."""
import subprocess
import sys

from PIL import Image, ImageDraw, ImageFont

fonts = {n: ImageFont.truetype(sys.argv[1], n) for n in (12, 14, 16)}
urls = ["ide.example.org/editor/487", "search.example.org/find/351",
        "help.example.org/python/729", "table.example.org/sheet/184"]
lines = ["def solve(n):", "    total = 0", "    for x in range(127, 843):",
         "        if x % 37 == 19:", "            total += x ** 2", "    return total", "print(solve(518))"]
cmd = ["ffmpeg", "-loglevel", "error", "-n", "-f", "rawvideo", "-pix_fmt", "rgb24", "-s", "1920x1080",
       "-i", "-", "-pix_fmt", "yuv420p", "-f", "rawvideo", sys.argv[2]]
with subprocess.Popen(cmd, stdin=subprocess.PIPE) as encoder:
    for i in range(32):
        dark = i % 16 < 8
        image = Image.new("RGB", (1920, 1080), "#1e2131" if dark else "#fbfcff")
        draw = ImageDraw.Draw(image)
        draw.rectangle((0, 0, 1920, 82), fill="#e8edf3")
        draw.text((48, 10), "Практикум ЕГЭ     ×       Решение задачи     ×       +", font=fonts[12], fill="black")
        draw.rounded_rectangle((94, 37, 1810, 74), 16, fill="white")
        draw.text((120, 47), "https://" + urls[i // 8], font=fonts[14], fill="#131e2c")
        color = "#eff1f4" if dark else "#192234"
        for j, font in enumerate(fonts.values()):
            y = 120 + j * 306
            for k, line in enumerate(lines):
                draw.text((92, y + 24 * k), line, font=font, fill=color)
            draw.text((92, y + 192), "Сколько чисел удовлетворяют условию?", font=font, fill=color)
        for k in range(41):
            values = "  ".join(str(10000 + (k + i % 8) * 321 + j * 143) for j in range(17))
            draw.text((700, 102 + 23 * k), values, font=fonts[14], fill=color)
        encoder.stdin.write(image.tobytes())
    encoder.stdin.close()
    if encoder.wait():
        sys.exit("Не удалось создать кадры")
