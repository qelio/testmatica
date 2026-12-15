"""Базовая аналитика: средневзвешенный балл и посещаемость."""

from collections.abc import Iterable
from uuid import UUID

from .models import Attendance, Grade
from .schemas import Stats


def compute(grades: Iterable[Grade], attendance: Iterable[Attendance], weights: dict[UUID, int] | None = None) -> Stats:
    items = list(grades)
    counts = {"present": 0, "late": 0, "absent": 0, "sick": 0}
    for a in attendance:
        counts[a.status] += 1
    marked = sum(counts.values())
    attended = counts["present"] + counts["late"]
    if items:
        if weights is not None:
            total_w = sum(max(1, weights.get(g.grade_type_id, 1)) for g in items)
            weighted = sum(g.value * max(1, weights.get(g.grade_type_id, 1)) for g in items)
            avg = round(weighted / total_w, 2)
        else:
            avg = round(sum(g.value for g in items) / len(items), 2)
    else:
        avg = None
    return Stats(
        average=avg,
        grades_count=len(items),
        attendance_rate=round(attended / marked, 3) if marked else None,
        **counts,
    )
