"""Проверка ссылок между таблицами и пересчёт результатов без сети и модели."""
import csv
from collections import Counter
from graphlib import TopologicalSorter
from pathlib import Path


def rows(name):
    with Path(__file__).with_name(name + ".psv").open(encoding="utf-8", newline="") as stream:
        header, *data = csv.reader(stream, delimiter="|")
    assert all(len(r) == len(header) for r in data), name
    return data


def main():
    keys = {kind + str(n) for kind, last in [("e", 27), ("o", 16)] for n in range(1, last + 1)}
    base = {k: pre.split() for k, _, pre, _ in rows("foundations")}
    assert len(base) == 34 and set(TopologicalSorter(base).static_order()) == set(base)
    assert Counter(r[0] for r in rows("guide")) == Counter(keys)
    for _, _, pre, *_ in rows("guide"):
        assert set(pre.split()) <= base.keys()
    assert Counter(r[0] for r in rows("routes")) == Counter(keys)
    assert all(a.isdigit() and b.isdigit() and a != b and note for _, a, b, _, note in rows("routes"))
    for year in ("2026", "2027"):
        plan = [r for r in rows("fipi") if r[0] == year]
        assert Counter(r[1] for r in plan) == Counter(keys)
        for exam, points in [("e", 29), ("o", 21)]:
            assert sum(int(r[6]) for r in plan if r[1].startswith(exam)) == points
    families = {}
    for key, ids, title, near, skill in rows("families"):
        assert skill in base and set(near.split()) <= keys
        for cat in ids.split():
            assert (key[0], cat) not in families
            families[key[0], cat] = key, title
    expected, got = Counter(), Counter()
    for name, cat, title, total, count, url in rows("sources"):
        ex = {"ЕГЭ": "e", "ОГЭ": "o"}[name[:3]]
        key, family = families.pop((ex, cat))
        assert family == title and url.endswith("=" + cat)
        assert key[1:] == "0" or name == name[:3] + " №" + key[1:]
        expected[key] += int(total)
        got[key] += int(count)
    assert not families and sum(expected.values()) == 8008 and sum(got.values()) == 8005
    assert expected - got == Counter(e18=1, e27=1, o12=1)
    assert Counter(r[0] for r in rows("coverage")) == Counter(keys)
    sums = Counter()
    for key, *data in rows("coverage"):
        n, m, shapes, before, after, reviews, long = map(int, data)
        assert n == expected[key] and m == got[key] == after + reviews
        assert max(before, long, shapes) <= m
        sums.update(before=before, after=after, long=long)
    assert sums == Counter(before=1602, after=2994, long=195)
    for key, _, count, size in rows("operations"):
        assert key in keys and 0 < int(count) <= int(size) == got[key]
    control = rows("control")
    assert len({(r[0][:3], r[1]) for r in control}) == len(control) == 160
    for key, sample, *metrics in rows("metrics"):
        name = ("ЕГЭ" if key.startswith("e") else "ОГЭ") + " №" + key[1:]
        subset = [r[3:7] for r in control if r[2] == sample and (key == "итого" or r[0] == name)]
        scores = [len(subset), sum(a == b for a, b, _, _ in subset) if sample == "1" else "",
                  sum(a == c for a, _, c, _ in subset), sum(a == d for a, _, _, d in subset),
                  sum(c == d for _, _, c, d in subset), sum(a == c == d for a, _, c, d in subset)]
        assert list(map(str, scores)) == metrics, (key, sample)
    diff = rows("mismatch")
    assert len(diff) == len({r[-1] for r in diff}) == 156
    assert all(r[2] != r[3] and r[4] for r in diff)
    assert {r[-1] for r in diff if r[5] != "после сравнения"} == {r[-1] for r in control if r[5] != r[6]}
    print("Проверены 43 номера, 271 рубрика, 160 ориентиров и 156 расхождений")


if __name__ == "__main__":
    main()
