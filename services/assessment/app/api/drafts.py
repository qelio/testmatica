"""Шаблоны печатных черновиков и генерация PDF/ZIP с временными паролями (решение №90)."""

import io
import zipfile
from datetime import UTC, datetime, timedelta
from typing import Any, Literal
from urllib.parse import urlsplit
from uuid import UUID

from fastapi import APIRouter, Depends, Response
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import defer
from testmatica_common.auth import ROLE_MODERATOR, ROLE_TEACHER, Principal
from testmatica_common.errors import ApiError

from .. import views
from ..config import settings
from ..deps import auth, db, identity
from ..drafts_pdf import DraftBlockSpec, DraftSheetSpec, DraftStudent, build_drafts_pdf, build_roster_pdf
from ..models import SELF, DraftBatch
from .assignments import _assignment

router = APIRouter(tags=["drafts"])
teacher = auth.require(ROLE_TEACHER, ROLE_MODERATOR)


class DraftBlockIn(BaseModel):
    page: Literal[1, 2] = 1
    kind: Literal["task", "scratch"] = "task"
    label: str = Field("", max_length=40)
    x: float = Field(ge=0, le=205)
    y: float = Field(ge=0, le=290)
    w: float = Field(ge=10, le=200)
    h: float = Field(ge=10, le=275)
    answer_box: bool = True
    grid: Literal["none", "grid5", "lines"] = "none"


class DraftConfigIn(BaseModel):
    title: str = Field("", max_length=160)
    subtitle: str = Field("", max_length=120)
    back_title: str = Field("", max_length=160)
    instructions: str = Field("", max_length=2000)
    footer_left: str = Field("", max_length=160)
    footer_right: str = Field("", max_length=160)
    duplex: bool = False
    show_class: bool = True
    show_variant: bool = False
    show_credentials: bool = True
    reserve_count: int = Field(0, ge=0, le=20)
    blocks: list[DraftBlockIn] = Field(default_factory=list, max_length=60)


class DraftExportIn(BaseModel):
    spec: DraftConfigIn
    print_mode: Literal["single", "duplex", "split"] = "single"
    include_roster: bool = True
    issue_temp_passwords: bool = True
    temp_password_expires_at: datetime | None = None


@router.post("/assignments/{assignment_id}/drafts/export")
async def export_drafts(
    assignment_id: UUID,
    body: DraftExportIn,
    principal: Principal = Depends(teacher),
    session: AsyncSession = Depends(db.session),
) -> Response:
    """Сформировать печатные черновики PDF (и при необходимости ведомость учителя в ZIP).
    При включённой опции выпускает временные пароли через identity (без 2FA, не меняя основной пароль)."""
    a, is_teacher = await _assignment(session, assignment_id, principal, write=True)
    if not is_teacher or a.kind == SELF:
        raise ApiError(404, "assignment_not_found", "Задание не найдено")
    if not a.students:
        raise ApiError(422, "no_students", "В работе нет учеников")

    student_ids = [r.student_id for r in a.students]
    by_id = {r.student_id: r for r in a.students}
    names = await views.names(session, student_ids)

    creds: dict[UUID, dict[str, Any]] = {}
    issued_expires_at: datetime | None = None
    has_temp = bool(body.spec.show_credentials and body.issue_temp_passwords)
    if body.spec.show_credentials:
        if body.issue_temp_passwords:
            issued_expires_at = body.temp_password_expires_at or (datetime.now(UTC) + timedelta(hours=24))
            issued = await identity.post(
                "/internal/users/temp-passwords",
                json={
                    "user_ids": [str(sid) for sid in student_ids],
                    "issued_by": str(principal.user_id),
                    "assignment_id": str(a.id),
                    "expires_at": issued_expires_at.isoformat(),
                    "revoke_previous": True,
                },
            )
            creds = {UUID(item["user_id"]): item for item in issued}
        else:
            logins = await identity.post(
                "/internal/users/logins",
                json={"user_ids": [str(sid) for sid in student_ids]},
            )
            creds = {UUID(item["user_id"]): item for item in logins}

    class_title = a.target_title if a.target_type == "group" else ""
    sorted_sids = sorted(student_ids, key=lambda sid: names.get(sid, "Ученик"))
    students = [
        DraftStudent(
            full_name=names.get(sid, "Ученик"),
            class_title=class_title,
            variant=by_id[sid].variant,
            login=(creds.get(sid, {}).get("login") or creds.get(sid, {}).get("email") or ""),
            password=creds.get(sid, {}).get("password") or "",
        )
        for sid in sorted_sids
    ]
    roster_rows = [
        {
            "student_id": str(sid),
            "full_name": names.get(sid, "Ученик"),
            "class_title": class_title,
            "variant": by_id[sid].variant,
            "login": (creds.get(sid, {}).get("login") or creds.get(sid, {}).get("email") or ""),
            "password": creds.get(sid, {}).get("password") or "",
        }
        for sid in sorted_sids
    ]

    host = urlsplit(settings.web_base_url).netloc or "testmatica.ru"
    default_sub = f"{a.subject_name} · {host}" if a.subject_name else host
    spec = DraftSheetSpec(
        title=body.spec.title.strip() or a.title,
        subtitle=body.spec.subtitle.strip() or default_sub,
        back_title=body.spec.back_title.strip() or f"{body.spec.title.strip() or a.title} · оборот",
        instructions=body.spec.instructions,
        footer_left=body.spec.footer_left,
        footer_right=body.spec.footer_right,
        duplex=body.spec.duplex,
        show_class=body.spec.show_class,
        show_variant=body.spec.show_variant and bool(a.variants),
        show_credentials=body.spec.show_credentials,
        reserve_count=body.spec.reserve_count,
        blocks=[
            DraftBlockSpec(
                page=b.page,
                kind=b.kind,
                label=b.label,
                x=b.x,
                y=b.y,
                w=b.w,
                h=b.h,
                answer_box=b.answer_box,
                grid=b.grid,
            )
            for b in body.spec.blocks
        ],
    )

    want_split = spec.duplex and body.print_mode == "split"
    want_roster = body.include_roster and spec.show_credentials

    # Один PDF — отдаём сразу файлом; несколько файлов (ведомость или раздельные лицо/оборот) — архивом ZIP.
    if not want_split and not want_roster:
        pdf_mode = "duplex" if spec.duplex else "single"
        file_bytes = build_drafts_pdf(spec, students, mode=pdf_mode)
        filename = "chernoviki.pdf"
        media_type = "application/pdf"
    else:
        zbuf = io.BytesIO()
        with zipfile.ZipFile(zbuf, "w", compression=zipfile.ZIP_DEFLATED) as zf:
            if want_split:
                zf.writestr("chernoviki-litso.pdf", build_drafts_pdf(spec, students, mode="front"))
                zf.writestr("chernoviki-oborot.pdf", build_drafts_pdf(spec, students, mode="back"))
            else:
                pdf_mode = "duplex" if spec.duplex else "single"
                zf.writestr("chernoviki.pdf", build_drafts_pdf(spec, students, mode=pdf_mode))
            if want_roster:
                zf.writestr(
                    "vedomost-paroli.pdf",
                    build_roster_pdf(
                        spec.title,
                        spec.subtitle,
                        students,
                        show_class=spec.show_class,
                        show_variant=spec.show_variant,
                    ),
                )
        file_bytes = zbuf.getvalue()
        filename = "chernoviki.zip"
        media_type = "application/zip"

    # Если выпущены новые временные пароли, прежние уже отозваны в identity — отразим это в истории.
    now = datetime.now(UTC)
    if has_temp:
        prev_batches = (
            await session.execute(
                select(DraftBatch)
                .options(defer(DraftBatch.file_bytes))
                .where(
                    DraftBatch.assignment_id == a.id,
                    DraftBatch.has_temp_passwords.is_(True),
                    DraftBatch.temp_passwords_revoked_at.is_(None),
                )
            )
        ).scalars().all()
        for prev in prev_batches:
            prev.temp_passwords_revoked_at = now
            prev.roster = [{**row, "password": ""} for row in (prev.roster or [])]

    batch = DraftBatch(
        assignment_id=a.id,
        teacher_id=principal.user_id,
        title=spec.title,
        print_mode=body.print_mode if spec.duplex else "single",
        spec=body.spec.model_dump(mode="json"),
        include_roster=want_roster,
        has_temp_passwords=has_temp,
        temp_password_expires_at=issued_expires_at,
        students_count=len(students),
        reserve_count=spec.reserve_count,
        filename=filename,
        media_type=media_type,
        file_bytes=file_bytes,
        roster=roster_rows,
    )
    session.add(batch)
    await session.commit()

    return Response(
        content=file_bytes,
        media_type=media_type,
        headers={
            "Content-Disposition": f'attachment; filename="{filename}"',
            "X-Draft-Batch-Id": str(batch.id),
        },
    )


def _batch_out(b: DraftBatch, now: datetime) -> dict[str, Any]:
    active = bool(
        b.has_temp_passwords
        and b.temp_passwords_revoked_at is None
        and b.temp_password_expires_at is not None
        and b.temp_password_expires_at > now
    )
    return {
        "id": str(b.id),
        "assignment_id": str(b.assignment_id),
        "title": b.title,
        "print_mode": b.print_mode,
        "spec": b.spec,
        "include_roster": b.include_roster,
        "has_temp_passwords": b.has_temp_passwords,
        "temp_password_expires_at": b.temp_password_expires_at.isoformat() if b.temp_password_expires_at else None,
        "temp_passwords_revoked_at": b.temp_passwords_revoked_at.isoformat() if b.temp_passwords_revoked_at else None,
        "temp_passwords_active": active,
        "students_count": b.students_count,
        "reserve_count": b.reserve_count,
        "filename": b.filename,
        "roster": b.roster or [],
        "created_at": b.created_at.isoformat(),
    }


@router.get("/assignments/{assignment_id}/drafts/batches")
async def list_draft_batches(
    assignment_id: UUID,
    principal: Principal = Depends(teacher),
    session: AsyncSession = Depends(db.session),
) -> list[dict[str, Any]]:
    """Список уже созданных черновиков и ведомостей паролей по этой работе."""
    a, is_teacher = await _assignment(session, assignment_id, principal, write=True)
    if not is_teacher or a.kind == SELF:
        raise ApiError(404, "assignment_not_found", "Задание не найдено")
    rows = (
        await session.execute(
            select(DraftBatch)
            .options(defer(DraftBatch.file_bytes))
            .where(DraftBatch.assignment_id == a.id)
            .order_by(DraftBatch.created_at.desc())
            .limit(30)
        )
    ).scalars().all()
    now = datetime.now(UTC)
    return [_batch_out(b, now) for b in rows]


@router.get("/assignments/{assignment_id}/drafts/batches/{batch_id}/download")
async def download_draft_batch(
    assignment_id: UUID,
    batch_id: UUID,
    principal: Principal = Depends(teacher),
    session: AsyncSession = Depends(db.session),
) -> Response:
    """Скачать ранее сформированный комплект черновиков PDF/ZIP без перевыпуска паролей."""
    a, is_teacher = await _assignment(session, assignment_id, principal, write=True)
    if not is_teacher or a.kind == SELF:
        raise ApiError(404, "assignment_not_found", "Задание не найдено")
    b = await session.scalar(
        select(DraftBatch).where(DraftBatch.id == batch_id, DraftBatch.assignment_id == a.id)
    )
    if b is None:
        raise ApiError(404, "batch_not_found", "Комплект черновиков не найден")
    return Response(
        content=b.file_bytes,
        media_type=b.media_type,
        headers={"Content-Disposition": f'attachment; filename="{b.filename}"'},
    )


@router.post("/assignments/{assignment_id}/drafts/batches/{batch_id}/revoke-passwords")
async def revoke_draft_batch_passwords(
    assignment_id: UUID,
    batch_id: UUID,
    principal: Principal = Depends(teacher),
    session: AsyncSession = Depends(db.session),
) -> dict[str, Any]:
    """Досрочно отменить действие временных паролей, выданных для этой работы."""
    a, is_teacher = await _assignment(session, assignment_id, principal, write=True)
    if not is_teacher or a.kind == SELF:
        raise ApiError(404, "assignment_not_found", "Задание не найдено")
    b = await session.scalar(
        select(DraftBatch)
        .options(defer(DraftBatch.file_bytes))
        .where(DraftBatch.id == batch_id, DraftBatch.assignment_id == a.id)
    )
    if b is None:
        raise ApiError(404, "batch_not_found", "Комплект черновиков не найден")

    res = await identity.post(
        "/internal/users/temp-passwords/revoke",
        json={"assignment_id": str(a.id), "actor_id": str(principal.user_id)},
    )
    now = datetime.now(UTC)
    active_batches = (
        await session.execute(
            select(DraftBatch)
            .options(defer(DraftBatch.file_bytes))
            .where(
                DraftBatch.assignment_id == a.id,
                DraftBatch.has_temp_passwords.is_(True),
                DraftBatch.temp_passwords_revoked_at.is_(None),
            )
        )
    ).scalars().all()
    for row in active_batches:
        row.temp_passwords_revoked_at = now
        row.roster = [{**r, "password": ""} for r in (row.roster or [])]
    await session.commit()
    return {"revoked": res.get("revoked", 0), "batch": _batch_out(b, now)}


@router.delete("/assignments/{assignment_id}/drafts/batches/{batch_id}", status_code=204)
async def delete_draft_batch(
    assignment_id: UUID,
    batch_id: UUID,
    principal: Principal = Depends(teacher),
    session: AsyncSession = Depends(db.session),
) -> Response:
    """Удалить сформированный комплект черновиков. Если его временные пароли ещё действуют — они тоже отменяются."""
    a, is_teacher = await _assignment(session, assignment_id, principal, write=True)
    if not is_teacher or a.kind == SELF:
        raise ApiError(404, "assignment_not_found", "Задание не найдено")
    b = await session.scalar(
        select(DraftBatch)
        .options(defer(DraftBatch.file_bytes))
        .where(DraftBatch.id == batch_id, DraftBatch.assignment_id == a.id)
    )
    if b is None:
        raise ApiError(404, "batch_not_found", "Комплект черновиков не найден")

    now = datetime.now(UTC)
    was_active = bool(
        b.has_temp_passwords
        and b.temp_passwords_revoked_at is None
        and b.temp_password_expires_at is not None
        and b.temp_password_expires_at > now
    )
    if was_active:
        await identity.post(
            "/internal/users/temp-passwords/revoke",
            json={"assignment_id": str(a.id), "actor_id": str(principal.user_id)},
        )
    await session.delete(b)
    await session.commit()
    return Response(status_code=204)
