"""Воспроизводимый набор для правил интерпретации. Записей учеников здесь нет."""
from .inference import Observation, FORBIDDEN
from .recognition import identify, legacy_identify, normalize

# Идентификаторы не зависят от позиции в контрольном наборе.
CASES = [
    ("gpt", "ChatGPT", "request", "use", "ai_chat"),
    ("giga", "Giga Chat", "solution", "use", "ai_chat"),
    ("alice", "Яндекс Нейро", "request", "use", "ai_chat"),
    ("deep", "chat.deepseek.com", "solution", "use", "ai_chat"),
    ("copilot", "copilot.microsoft.com", "request", "use", "ai_chat"),
    ("gemini", "gemini.google.com", "copied", "use", "ai_chat"),
    ("grok", "grok.com", "solution", "use", "ai_chat"),
    ("telegram", "Telegram Desktop", "solution", "use", "messenger"),
    ("max", "web.max.ru", "request", "use", "messenger"),
    ("vk", "VK", "idle", "open", "messenger"),
    ("notify", "Telegram", "solution", "notification", "normal"),
    ("discord", "Discord", "idle", "notification", "normal"),
    ("search", "Google", "request", "use", "search"),
    ("bing", "bing.com", "request", "use", "search"),
    ("docs", "google.com", "reference", "use", "normal"),
    ("search-ya", "Яндекс", "request", "use", "search"),
    ("guide", "Яндекс", "reference", "use", "normal"),
    ("exam", "inf-ege.sdamgia.ru", "solution", "use", "solutions"),
    ("oge", "Решу ОГЭ", "solution", "use", "solutions"),
    ("kege", "kompege.ru", "copied", "use", "solutions"),
    ("sheet", "docs.google.com/spreadsheets/d/demo", "workspace", "use", "normal"),
    ("vscode", "Visual Studio Code", "workspace", "use", "normal"),
    ("calc", "LibreOffice Calc", "workspace", "use", "normal"),
    ("pascal", "PascalABC.NET", "workspace", "use", "normal"),
    ("thonny", "Thonny", "workspace", "use", "normal"),
    ("fake", "chatgpt.com.example.org", "reference", "open", "normal"),
    ("own", "ТестМатика", "solution", "use", "normal"),
    ("filename", "Telegram.py", "workspace", "use", "normal"),
    ("unreadable", "", "other", "none", "unreadable"),
    ("unknown", "Новый редактор", "workspace", "use", "normal"),
]


def evaluate(raw, activity, action):
    obs = Observation(frame_id="test", at_ms=0, description="Контрольный пример", application=raw,
                      category="normal" if raw else "unreadable", activity=activity, action=action)
    before, after = normalize(obs, legacy_identify), normalize(obs)
    return dict(previous=before.category, predicted=after.category, source=after.application,
                description=after.description, flagged=after.category in FORBIDDEN)


def suite():
    return [dict(id=k, application=a, activity=b, action=c, expected=d, **evaluate(a, b, c))
            for k, a, b, c, d in CASES]


def control_sample(ctx, reel):
    """Фиксируем кадр до разметки. Прогноз, сигналы и наличие вставки не влияют на отбор."""
    from datetime import UTC, datetime
    from hashlib import sha256

    # До фиксации протокола были отладочные записи 10М и 11М1. Повторный заказ их не меняет.
    start = datetime.fromisoformat(ctx["_started_at"])
    if not start.tzinfo or start < datetime(2026, 12, 26, 13, 21, tzinfo=UTC) or not reel:
        return None
    frame = min(reel, key=lambda f: sha256(f["media_id"].encode()).digest())
    return dict(protocol=1, media_id=frame["media_id"], at_ms=frame["at_ms"],
                predicted=frame["observation"]["category"], label=None)
