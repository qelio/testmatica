"""Нормализация источника и наблюдений без сохранения произвольного текста экрана."""

import re
from urllib.parse import urlsplit

# Только точное название или домен. Например, упоминание «Telegram» в имени файла не является чатом.
SOURCES = {
    "ai_chat": {
        "ChatGPT": ("chatgpt.com", "chat.openai.com", "чатгпт"),
        "ГигаЧат": ("gigachat", "giga.chat", "gigachat.devices.sberbank.ru"),
        "Алиса AI": ("алиса", "алиса аи", "alice ai", "alice.yandex.ru", "alice.yandex.com", "алиса яндекса", "яндекс аи"),
        "DeepSeek": ("deepseek.com",), "Claude": ("claude.ai",), "Gemini": ("gemini.google.com",),
        "Qwen": ("chat.qwen.ai",), "Perplexity": ("perplexity.ai",),
    },
    "solutions": {
        "Решу ЕГЭ": ("решуегэ", "решу егэ информатика", "sdamgia.ru", "решуегэ.рф"),
        "КЕГЭ": ("kompege.ru", "kege", "k-ege.ru"),
    },
    "messenger": {
        "Telegram": ("telegram desktop", "telegram web", "telegram.org", "t.me", "телеграм"),
        "Discord": ("discord.com",), "VK": ("вконтакте", "vk.com", "vk.ru"),
        "WhatsApp": ("whatsapp.com",),
    },
    "engine": {
        "Google": ("google.ru", "google.com", "google.com.al", "google search", "поиск в google"),
        "Яндекс": ("yandex", "яндекс поиск", "yandex.ru", "ya.ru", "yandex.com"),
    },
    "tool": {
        "VS Code": ("visual studio code", "vscode", "vscode.dev"), "PyCharm": ("jetbrains pycharm",),
        "IDLE": ("python idle", "idle shell"), "КуМир": ("kumir",), "Excel": ("microsoft excel",),
        "LibreOffice Calc": ("calc",), "Google Sheets": ("google таблицы", "гугл таблицы", "sheets.google.com"),
        "LibreOffice Writer": ("writer",), "Paint": ("microsoft paint",), "Терминал": ("terminal",),
        "Среда программирования": ("ide", "редактор кода", "code editor"),
        "Python": (), "Блокнот": ("notepad",), "Notepad++": (), "Sublime Text": (),
    },
    "task": {"ТестМатика": ("testmatica", "testmatica.ru")},
}
ALIASES = {alias: (kind, name) for kind, apps in SOURCES.items()
           for name, aliases in apps.items() for alias in (name.casefold(), *aliases)}
DOMAINS = {key: value for key, value in ALIASES.items() if "." in key}
HELP = {"request", "solution", "copied"}
TEXT = {
    "workspace": "Видна работа во внешней программе.",
    "reference": "Открыта справочная информация.",
    "idle": "Окно открыто без видимого запроса.",
    "request": "Виден запрос по условию задания.",
    "solution": "Видно возможное готовое решение задания.",
    "copied": "Видно подтверждение копирования решения.",
    "other": "Действие с ответом не установлено.",
    "notification": "Всплывающее уведомление.",
    "unreadable": "Изображение не удалось прочитать.",
}


def identify(raw):
    key = " ".join(raw.casefold().split())
    if key in ALIASES:
        return ALIASES[key]
    if re.fullmatch(r"idle (shell )?[0-9.]+", key):
        return "tool", "IDLE"
    try:
        url = urlsplit(key if "://" in key else "//" + key)
        host = (url.hostname or "").rstrip(".")
    except ValueError:
        return "", ""
    if host in ("yandex.ru", "www.yandex.ru", "ya.ru") and url.path.startswith("/alice/chat/"):
        return "ai_chat", "Алиса AI"
    if host == "docs.google.com" and url.path.startswith("/spreadsheets/"):
        return "tool", "Google Sheets"
    # Сначала проверяем наиболее конкретный домен, например alice.yandex.ru.
    labels = host.rstrip(".").split(".")
    for start in range(len(labels) - 1):
        domain = ".".join(labels[start:])
        if domain in DOMAINS:
            # Диск, почта и произвольные поддомены не являются поисковой выдачей.
            if DOMAINS[domain][0] == "engine" and host not in (domain, "www." + domain):
                return "", ""
            return DOMAINS[domain]
    return "", ""


def normalize(o):
    kind, app = identify(o.application)
    category, activity, action = o.category, o.activity, o.action
    if category == "unreadable":
        app, activity, action = "", "other", "none"
        description = TEXT["unreadable"]
    elif action == "notification":
        category, activity = "normal", "other"
        description = TEXT["notification"]
        if kind != "tool":
            app = ""
    else:
        if kind == "task" and activity in HELP:
            # Ответ в собственном поле теста не является внешним источником.
            category, activity = "normal", "other"
        elif kind in ("ai_chat", "solutions", "messenger"):
            category = kind
        elif kind == "engine" and category != "uncertain":
            category = "search" if activity in HELP else "normal"
        elif kind in ("tool", "task") and activity not in HELP:
            category = "normal"
        elif category == "search" and activity in ("workspace", "reference", "idle"):
            category = "normal"
        if activity == "request" and category == "normal":
            # Совпадение условия на странице задания без признаков запроса.
            activity = "workspace" if kind == "tool" else "other"
            if kind not in ("task", "tool"):
                category = "uncertain"
        if activity == "workspace" and not app:
            app = "Внешняя программа"
        description = TEXT[activity]
    secondary, tool = identify(o.alongside)
    if secondary != "tool" or category == "unreadable" or action == "notification" or tool == app:
        tool = ""
    return o.model_copy(update=dict(application=app, alongside=tool, category=category, activity=activity,
                                    action=action, description=description))
