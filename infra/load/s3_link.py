"""Локальный TCP-стенд для S3. Запускать только в отдельной сети Compose без публикации порта."""
import asyncio
import time
from pathlib import Path


async def relay(reader, writer, upload):
    while data := await reader.read(65536):
        if upload:
            # Пропускная способность одного соединения до 10 МиБ/с.
            await asyncio.sleep(len(data) / (10 * 1024**2))
        else:
            await asyncio.sleep(0.06)
        writer.write(data)
        await writer.drain()


async def connection(reader, writer):
    remote = None
    tasks = []
    try:
        if Path("/tmp/outage").exists():
            writer.transport.abort()
            return
        response, remote = await asyncio.open_connection("s3", 8333)
        tasks = [asyncio.create_task(relay(reader, remote, True)),
                 asyncio.create_task(relay(response, writer, False))]
        while not any(t.done() for t in tasks):
            if Path("/tmp/outage").exists():
                print(int(time.time()), "обрыв", flush=True)
                writer.transport.abort()
                break
            await asyncio.wait(tasks, timeout=.1, return_when=asyncio.FIRST_COMPLETED)
    finally:
        for task in tasks:
            task.cancel()
        await asyncio.gather(*tasks, return_exceptions=True)
        writer.close()
        if remote:
            remote.close()


async def main():
    async with await asyncio.start_server(connection, "0.0.0.0", 8333) as server:
        await server.serve_forever()


if __name__ == "__main__":
    asyncio.run(main())
