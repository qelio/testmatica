"""Внутренние эндпоинты для других сервисов (classroom и др.). Наружу не публикуются."""

import re
import secrets
from datetime import UTC, datetime, timedelta
from uuid import UUID

from fastapi import APIRouter, Depends, Query
from pydantic import BaseModel, Field, field_validator
from sqlalchemy import select, update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession
from testmatica_common.errors import ApiError
from testmatica_common.internal import internal_guard
from testmatica_common.names import PersonName

from .. import api_keys, avatars, legal_consents, sessions
from ..config import settings
from ..deps import media, db, issuer, outbox
from ..models import STATUS_ACTIVE, STATUS_DELETED, ApiKey, TempPassword, User
from ..security import hash_password, hash_temp_password
from ..users import create_user, find_by_identifier, normalize, person_data

router = APIRouter(prefix="/internal", tags=["internal"], dependencies=[Depends(internal_guard(settings.internal_token))])

LOGIN_RE = re.compile(r"^[a-z0-9][a-z0-9._-]{2,31}$")

_TRANSLIT = dict(
    zip(
        "абвгдеёжзийклмнопрстуфхцчшщъыьэюя",
        "a b v g d e e zh z i y k l m n o p r s t u f h ts ch sh sch - y - e yu ya".split(),
    )
)


class PersonOut(BaseModel):
    id: UUID
    full_name: str
    first_name: str = ""
    login: str | None
    roles: list[str]
    managed_by_teacher_id: UUID | None

    @classmethod
    def of(cls, user: User) -> "PersonOut":
        return cls(
            id=user.id,
            full_name=user.full_name,
            first_name=user.first_name,
            login=user.login,
            roles=user.role_names,
            managed_by_teacher_id=user.managed_by_teacher_id,
        )


class ManagedStudentCreate(PersonName):
    teacher_id: UUID
    login: str | None = None
    password: str | None = Field(None, min_length=6, max_length=128)

    @field_validator("login")
    @classmethod
    def _login(cls, value: str | None) -> str | None:
        if value is None or not value.strip():
            return None
        value = normalize(value)
        if not LOGIN_RE.match(value):
            raise ValueError("Логин: 3–32 символа, латинские буквы, цифры, точка, дефис, подчёркивание")
        return value


class ManagedStudentUpdate(BaseModel):
    teacher_id: UUID
    name: PersonName | None = None
    reset_password: bool = False
    password: str | None = Field(None, min_length=6, max_length=128)


class Credentials(BaseModel):
    user: PersonOut
    login: str | None
    password: str | None


def _generate_login(first_name: str) -> str:
    """Логин из имени (не фамилии) транслитом: «Оля» → olya4821."""
    base = "".join(_TRANSLIT.get(ch, ch) for ch in first_name.lower().split()[0] if ch.isalnum() or ch in _TRANSLIT)
    base = re.sub(r"[^a-z0-9]", "", base.replace("-", ""))[:20] or "student"
    return f"{base}{secrets.randbelow(9000) + 1000}"


def _generate_password() -> str:
    # Без похожих символов (0/O, 1/l), чтобы педагог мог продиктовать пароль ребёнку.
    alphabet = "abcdefghjkmnpqrstuvwxyz23456789"
    return "".join(secrets.choice(alphabet) for _ in range(8)) + str(secrets.randbelow(10))


@router.get("/users/lookup", response_model=PersonOut)
async def lookup(identifier: str = Query(min_length=1), session: AsyncSession = Depends(db.session)) -> PersonOut:
    user = await find_by_identifier(session, identifier)
    if user is None or user.status != STATUS_ACTIVE:
        raise ApiError(404, "user_not_found", "Пользователь с таким логином или email не найден")
    return PersonOut.of(user)


@router.post("/managed-students", response_model=Credentials, status_code=201)
async def create_managed_student(
    body: ManagedStudentCreate, session: AsyncSession = Depends(db.session)
) -> Credentials:
    """Педагог создаёт аккаунт ученика: имя, логин и пароль (авто или вручную), email не нужен."""
    password = body.password or _generate_password()
    login = body.login or _generate_login(body.first_name)
    if body.login and await find_by_identifier(session, login):
        raise ApiError(409, "login_taken", "Такой логин уже занят")
    for attempt in range(5):
        try:
            async with session.begin_nested():
                user = await create_user(
                    session,
                    email=None,
                    password_hash=hash_password(password),
                    name=body,
                    roles=["student"],
                    status=STATUS_ACTIVE,
                    actor_id=body.teacher_id,
                    login=login,
                    managed_by_teacher_id=body.teacher_id,
                )
            break
        except IntegrityError:
            if body.login or attempt == 4:
                raise ApiError(409, "login_taken", "Такой логин уже занят") from None
            login = _generate_login(body.first_name)
    await session.commit()
    return Credentials(user=PersonOut.of(user), login=login, password=password)


@router.patch("/managed-students/{user_id}", response_model=Credentials)
async def update_managed_student(
    user_id: UUID, body: ManagedStudentUpdate, session: AsyncSession = Depends(db.session)
) -> Credentials:
    user = await session.get(User, user_id)
    if user is None or user.managed_by_teacher_id != body.teacher_id:
        raise ApiError(404, "user_not_found", "Ученик не найден или управляется другим педагогом")
    password = None
    if body.name:
        user.set_name(body.name)
    if body.reset_password:
        password = body.password or _generate_password()
        user.password_hash = hash_password(password)
        await sessions.revoke_all(session, user.id, sessions.REASON_PASSWORD_RESET)
    await outbox.event(
        session,
        "identity.user.updated",
        person_data(user) | {"password_reset": body.reset_password},
        actor_id=body.teacher_id,
    )
    await session.commit()
    return Credentials(user=PersonOut.of(user), login=user.login, password=password)


class SignOutIn(BaseModel):
    teacher_id: UUID
    user_ids: list[UUID] = Field(min_length=1, max_length=200)


@router.post("/sessions/sign-out", status_code=204)
async def sign_out_students(body: SignOutIn, session: AsyncSession = Depends(db.session)) -> None:
    """Выйти из аккаунтов учеников на всех устройствах (ученик оставил вход на школьном компьютере).
    Права проверяет classroom: это ученики педагога. Открытые вкладки закрываются сразу — по событию через WebSocket,
    остальные устройства выйдут при следующем продлении сессии."""
    for user_id in body.user_ids:
        await sessions.revoke_all(session, user_id, sessions.REASON_TEACHER)
        await outbox.event(session, "identity.user.signed_out", {"user_id": str(user_id), "by": "teacher"}, actor_id=body.teacher_id)
    await session.commit()


class PresenceIn(BaseModel):
    user_ids: list[UUID] = Field(max_length=200)


@router.post("/users/presence", response_model=dict[str, str | None])
async def presence(body: PresenceIn, session: AsyncSession = Depends(db.session)) -> dict[str, str | None]:
    """Когда пользователь был в сети (вход или активность на видимой вкладке).
    Для онлайн-статуса в профиле репетитора."""
    if not body.user_ids:
        return {}
    rows = await session.execute(select(User.id, User.last_seen_at).where(User.id.in_(body.user_ids)))
    return {str(uid): seen.isoformat() if seen else None for uid, seen in rows}


class AvatarIn(BaseModel):
    file_id: UUID | None


@router.post("/users/{user_id}/avatar", status_code=204)
async def set_avatar(user_id: UUID, body: AvatarIn, session: AsyncSession = Depends(db.session)) -> None:
    """Фото профиля из анкеты репетитора (marketplace): оно же — фото в кабинете."""
    user = await session.get(User, user_id, with_for_update=True)
    if user is None or user.status != STATUS_ACTIVE:
        raise ApiError(404, "user_not_found", "Пользователь не найден")
    await avatars.set_avatar(session, user, body.file_id)
    await session.commit()


class KeyExchangeIn(BaseModel):
    key: str = Field(min_length=10, max_length=100)


class KeyExchangeOut(BaseModel):
    access_token: str
    expires_in: int
    user_id: UUID
    full_name: str


@router.post("/api-keys/exchange", response_model=KeyExchangeOut)
async def exchange_api_key(body: KeyExchangeIn, session: AsyncSession = Depends(db.session)) -> KeyExchangeOut:
    """Личный ключ → обычный access-токен пользователя (сервис mcp, решение №41): права — как в интерфейсе."""
    key = await session.scalar(select(ApiKey).where(ApiKey.key_hash == api_keys.digest(body.key), ApiKey.revoked_at.is_(None)))
    user = await session.get(User, key.user_id) if key else None
    if key is None or user is None or user.status != STATUS_ACTIVE or not api_keys.ALLOWED_ROLES & set(user.role_names):
        raise ApiError(401, "invalid_api_key", "Ключ доступа недействителен — выпустите новый в личном кабинете")
    now = datetime.now(UTC)
    if key.last_used_at is None or now - key.last_used_at > timedelta(minutes=5):
        key.last_used_at = now
        await session.commit()
    return KeyExchangeOut(access_token=issuer.access_token(user), expires_in=settings.access_token_ttl_seconds,
                          user_id=user.id, full_name=user.full_name)


class TempPasswordsIn(BaseModel):
    user_ids: list[UUID] = Field(min_length=1, max_length=200)
    issued_by: UUID
    assignment_id: UUID | None = None
    expires_at: datetime
    revoke_previous: bool = True


class TempPasswordOut(BaseModel):
    user_id: UUID
    full_name: str
    login: str | None
    email: str | None
    password: str
    expires_at: datetime


@router.post("/users/temp-passwords", response_model=list[TempPasswordOut])
async def issue_temp_passwords(body: TempPasswordsIn, session: AsyncSession = Depends(db.session)) -> list[TempPasswordOut]:
    """Выпустить временные пароли на день работы (решение №90): основной пароль не меняется, вход без 2FA."""
    now = datetime.now(UTC)
    exp = body.expires_at
    if exp.tzinfo is None:
        raise ApiError(422, "invalid_expires_at", "Срок действия должен включать часовой пояс")
    if exp <= now or exp > now + timedelta(days=31):
        raise ApiError(422, "invalid_expires_at", "Срок действия временного пароля — от текущего момента до 31 дня")

    users = (
        await session.execute(select(User).where(User.id.in_(body.user_ids), User.status != STATUS_DELETED))
    ).scalars().all()
    found_ids = [u.id for u in users]
    if body.revoke_previous and body.assignment_id and found_ids:
        await session.execute(
            update(TempPassword)
            .where(
                TempPassword.user_id.in_(found_ids),
                TempPassword.assignment_id == body.assignment_id,
                TempPassword.revoked_at.is_(None),
            )
            .values(revoked_at=now)
        )

    out: list[TempPasswordOut] = []
    for u in sorted(users, key=lambda x: x.full_name):
        pwd = _generate_password()
        session.add(
            TempPassword(
                user_id=u.id,
                issued_by=body.issued_by,
                assignment_id=body.assignment_id,
                password_hash=hash_temp_password(pwd),
                expires_at=exp,
            )
        )
        out.append(
            TempPasswordOut(
                user_id=u.id,
                full_name=u.full_name,
                login=u.login,
                email=u.email,
                password=pwd,
                expires_at=exp,
            )
        )
    # В аудит-событие сами пароли не попадают (правило: секреты не пишутся в события).
    await outbox.event(
        session,
        "identity.temp_passwords.issued",
        {
            "issued_by": str(body.issued_by),
            "assignment_id": str(body.assignment_id) if body.assignment_id else None,
            "count": len(out),
            "expires_at": exp.isoformat(),
        },
        actor_id=body.issued_by,
    )
    await session.commit()
    return out


class UserLoginsIn(BaseModel):
    user_ids: list[UUID] = Field(min_length=1, max_length=200)


class UserLoginOut(BaseModel):
    user_id: UUID
    full_name: str
    login: str | None
    email: str | None


@router.post("/users/logins", response_model=list[UserLoginOut])
async def user_logins(body: UserLoginsIn, session: AsyncSession = Depends(db.session)) -> list[UserLoginOut]:
    """Логины и email учеников — когда черновики печатаются без временных паролей."""
    users = (
        await session.execute(select(User).where(User.id.in_(body.user_ids), User.status != STATUS_DELETED))
    ).scalars().all()
    return [
        UserLoginOut(user_id=u.id, full_name=u.full_name, login=u.login, email=u.email)
        for u in sorted(users, key=lambda x: x.full_name)
    ]


class RevokeTempPasswordsIn(BaseModel):
    assignment_id: UUID
    actor_id: UUID


class RevokeTempPasswordsOut(BaseModel):
    revoked: int


@router.post("/users/temp-passwords/revoke", response_model=RevokeTempPasswordsOut)
async def revoke_temp_passwords(
    body: RevokeTempPasswordsIn, session: AsyncSession = Depends(db.session)
) -> RevokeTempPasswordsOut:
    """Досрочно отменить все действующие временные пароли, выпущенные для указанной работы."""
    now = datetime.now(UTC)
    res = await session.execute(
        update(TempPassword)
        .where(
            TempPassword.assignment_id == body.assignment_id,
            TempPassword.revoked_at.is_(None),
        )
        .values(revoked_at=now)
    )
    count = int(res.rowcount or 0)
    await outbox.event(
        session,
        "identity.temp_passwords.revoked",
        {"assignment_id": str(body.assignment_id), "revoked": count},
        actor_id=body.actor_id,
    )
    await session.commit()
    return RevokeTempPasswordsOut(revoked=count)


@router.post("/users/portraits")
async def portraits(body: PresenceIn, session: AsyncSession = Depends(db.session)):
    rows = (await session.execute(select(User.id, User.avatar_file_id, User.last_seen_at).where(
        User.id.in_(body.user_ids), User.status == STATUS_ACTIVE))).all()
    ids = [str(row.avatar_file_id) for row in rows if row.avatar_file_id]
    urls = {}
    for start in range(0, len(ids), 50):
        urls.update(await media.post("/internal/files/urls", json={"file_ids": ids[start:start+50]}))
    return {str(uid): dict(url=(urls.get(str(fid)) or {}).get("url"), at=at,
                           online=bool(at and at > datetime.now(UTC)-timedelta(minutes=1))) for uid, fid, at in rows}


@router.post("/users/{user_id}/receipt-email")
async def receipt_email(user_id: UUID, body: dict[str, str | None], session: AsyncSession = Depends(db.session)):
    """Адрес разового чека не меняет почту аккаунта."""
    from email_validator import EmailNotValidError, validate_email

    user = await session.get(User, user_id)
    if not user or user.status == STATUS_DELETED:
        raise ApiError(404, "user_not_found", "Пользователь не найден")
    if user.email:
        return {"email": user.email}
    address = (body.get("email") or "").strip()
    if not address:
        return {"email": None}
    try:
        return {"email": validate_email(address, check_deliverability=False, allow_smtputf8=False).normalized}
    except EmailNotValidError:
        raise ApiError(422, "invalid_email", "Проверьте адрес для чека") from None


@router.get("/users/{user_id}/ai-consent")
async def ai_consent(user_id: UUID, session: AsyncSession = Depends(db.session)):
    return await legal_consents.ai_status(session, user_id)


@router.post("/ai-consents/active")
async def active_ai_consents(consent_ids: list[UUID], session: AsyncSession = Depends(db.session)):
    """Возвращаем только действующие согласия и их владельцев, без сведений о подписанте."""
    from ..models import Consent

    rows = await session.execute(select(Consent.id, Consent.user_id).join(User).where(
        Consent.id.in_(consent_ids), Consent.type == legal_consents.AI_KIND,
        Consent.version == legal_consents.AI_VERSION, Consent.revoked_at.is_(None), User.status == STATUS_ACTIVE))
    return {str(cid): uid for cid, uid in rows}
