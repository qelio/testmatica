"""Диагностика локальной модели на искусственном кадре."""
import asyncio
import base64
import io
from uuid import uuid4

import httpx
from PIL import Image, ImageDraw

from . import inference
from .config import settings
from .mac import bridge


async def main():
    image = Image.new("RGB", (1280, 720), "white")
    ImageDraw.Draw(image).text((40, 100), "LibreOffice Calc   |   robot.ods", fill="black", font_size=32)
    buf = io.BytesIO()
    image.save(buf, "JPEG")

    async def get(_):
        return dict(jpeg=base64.b64encode(buf.getvalue()).decode())

    settings.proctoring_vllm_url = "http://local.invalid/v1"
    async with httpx.AsyncClient(transport=httpx.MockTransport(bridge)) as client:
        await inference.infer(client, None, dict(statement="Задача про робота", number=18),
                              [dict(media_id=str(uuid4()), at_ms=1000)], False, get_frame=get)


if __name__ == "__main__":
    asyncio.run(main())
