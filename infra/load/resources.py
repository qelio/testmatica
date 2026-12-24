"""Замеры Docker Compose в CSV. Исключаем локальное хранилище и почту, как на внешнем S3."""
import argparse
import csv
import re
import subprocess
import sys
import time
from datetime import datetime, timezone


def mib(value):
    number, unit = re.fullmatch(r"([0-9.]+)([A-Za-z]+)", value).groups()
    return float(number) * {"GiB": 1024, "MiB": 1, "KiB": 1 / 1024, "B": 1 / 1048576}[unit]


def snapshots():
    ids = subprocess.check_output(["docker", "compose", "ps", "-q", "--status", "running"], text=True).split()
    if not ids:
        sys.exit("Локальный стенд не запущен")
    rows = subprocess.check_output(["docker", "inspect", "--format",
                                    '{{.Id}} {{index .Config.Labels "com.docker.compose.service"}}', *ids], text=True)
    names = {cid: service for cid, service in (line.split() for line in rows.splitlines())
             if service not in ("s3", "mailpit", "s3-link")}
    if "egress" not in names.values():
        sys.exit("Нет контейнера Egress")
    while True:
        yield str(int(time.time()))
        stats = subprocess.check_output(["docker", "stats", "--no-stream", "--no-trunc", "--format",
                                         "{{.ID}} {{.CPUPerc}} {{.MemUsage}}", *names], text=True, timeout=30)
        for line in stats.splitlines():
            cid, values = line.split(maxsplit=1)
            yield f"{cid[:12]}/{names[cid]} {values}"
        if len(stats.splitlines()) != len(names):
            sys.exit("Неполный замер Docker")
        time.sleep(args.pause)


def convert(lines):
    writer = csv.writer(sys.stdout)
    writer.writerow(["Время UTC", "Контейнеры", "CPU %", "Память МиБ", "CPU Egress %", "Egress МиБ"])
    stamp, metrics = None, {}
    for raw in lines:
        line = raw.strip()
        if line.isdigit():
            if stamp is not None:
                emit(writer, stamp, metrics)
            stamp, metrics = int(line), {}
        elif line:
            name, cpu, memory, *_ = line.split()
            metrics[name] = (float(cpu.rstrip("%")), mib(memory))
    if stamp is not None and metrics:
        emit(writer, stamp, metrics)


def emit(writer, stamp, metrics):
    cpu, ram = (sum(values) for values in zip(*metrics.values()))
    recorders = [pair for name, pair in metrics.items()
                 if name.split("/")[-1] == "egress" or re.search(r"-egress-\d+$", name)]
    if not recorders:
        sys.exit("Не найден Egress в замере Docker")
    ecpu, eram = (sum(values) for values in zip(*recorders))
    writer.writerow([datetime.fromtimestamp(stamp, timezone.utc).isoformat(), len(metrics),
                     round(cpu, 2), round(ram, 2), round(ecpu, 2), round(eram, 2)])
    sys.stdout.flush()


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--stdin", action="store_true", help="Пересчитать ранее сохранённые снимки docker stats")
    parser.add_argument("--pause", type=int, default=0, help="Дополнительная пауза между замерами, с")
    args = parser.parse_args()
    try:
        convert(sys.stdin if args.stdin else snapshots())
    except KeyboardInterrupt:
        pass
