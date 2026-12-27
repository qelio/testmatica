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
        "Решу ОГЭ": ("решуогэ", "inf-oge.sdamgia.ru"),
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


def legacy_identify(raw):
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


# Названия проверяются целиком. Подстрока в заголовке файла не является источником.
EXTRA = {
    "ai_chat": {
        "ГигаЧат": ("giga chat", "гигaчат", "gigachat.sber.ru", "giga.chat"),
        "Алиса AI": ("алиса ai", "алиса яндекс", "яндекс нейро", "yandex ai", "alice ai", "алиса.рф"),
        "ChatGPT": ("chat gpt", "чат гпт"), "DeepSeek": ("deep seek", "дипсик"),
        "Copilot": ("copilot.microsoft.com", "microsoft copilot"), "Grok": ("grok.com",),
    },
    "solutions": {"Решу ОГЭ": ("решуогэ", "inf-oge.sdamgia.ru", "решу огэ информатика")},
    "messenger": {"MAX": ("web.max.ru", "max.ru"), "Telegram": ("телеграмм", "telegram messenger")},
    "engine": {"Bing": ("bing.com", "www.bing.com")},
    "tool": {
        "Thonny": ("thonny ide",), "PascalABC.NET": ("pascalabc",), "Geany": (), "Wing": ("wing ide",),
        "PyCharm": ("pycharm community edition",), "VS Code": ("code - oss", "vscodium"),
        "Калькулятор": ("calculator", "kcalc", "gnome calculator"), "GIMP": (), "Krita": (),
        "KolourPaint": (), "Dolphin": (), "Finder": (), "Проводник": ("file explorer",),
        "Р7-Офис": ("р7-офис. редактор таблиц",), "МойОфис Таблица": ("мойофис таблица",),
        "Word": ("microsoft word",), "Kate": (), "gedit": (),
        "LibreOffice Calc": ("libreoffice таблицы",), "Excel": ("excel online",),
        "Google Sheets": ("google spreadsheets", "google таблицы", "гугл таблицы"),
    },
}
EXACT = {key: (category, name) for category, names in EXTRA.items() for name, forms in names.items()
         for key in (name.casefold(), *forms)}


def identify(raw):
    key = " ".join(raw.casefold().split())
    if key == "libreoffice":
        return "shell", "LibreOffice"
    if key in EXACT:
        return EXACT[key]
    try:
        url = urlsplit(key if "://" in key else "//" + key)
        if url.scheme not in ("", "http", "https") or url.username is not None:
            return "", ""
        host = (url.hostname or "").rstrip(".")
    except ValueError:
        return "", ""
    if host in EXACT and "." in host:
        return EXACT[host]
    if host in ("yandex.ru", "www.yandex.ru", "ya.ru") and url.path.rstrip("/") == "/alice/chat":
        return "ai_chat", "Алиса AI"
    if host == "docs.google.com" and url.path.startswith("/document/"):
        return "tool", "Google Документы"
    if key == "google документы":
        return "tool", "Google Документы"
    return legacy_identify(raw)


def fragment(value, method):
    # Принимаем только короткие строки формулы или кода без литералов, ссылок и комментариев.
    line = value.strip()
    if not line or len(line) > 120 or re.search(r"[^a-zA-Zа-яА-ЯёЁ0-9_ +*/.,;:()=<>%!$^\[\]-]", line):
        return ""
    if re.search(r"(?i)password|secret|token|пароль|ключ|[0-9]{7}|[a-z0-9_]{24}", line):
        return ""
    if method == "formula" and re.match(r"^=[a-zA-Zа-яА-Я$0-9]", line):
        return line
    if method in ("loop", "sets", "recursion", "itertools", "dictionary", "dynamic", "regex", "code") and re.match(
            r"^(for |while |if |def |return |print[(]|[a-zA-Z_]\w* *[=])", line):
        return line
    return ""


def normalize(o, resolver=identify):
    kind, app = resolver(o.application)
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
    secondary, tool = resolver(o.alongside)
    if secondary != "tool" or category == "unreadable" or action == "notification" or tool == app:
        tool = ""
    if kind == "solutions" and action == "open" and activity == "request":
        activity = "other"
        description = TEXT[activity]
    if kind == "task" and activity == "workspace" and not tool:
        activity = "other"
        description = TEXT[activity]
    method = o.method if kind == "tool" and activity == "workspace" and category == "normal" else ""
    snippet = fragment(o.snippet, method)
    # Открытая таблица с данными не подтверждает использование формулы.
    if method == "formula" and not snippet and not o.formula_visible:
        method = ""
    return o.model_copy(update=dict(method=method, snippet=snippet, application=app, alongside=tool, category=category, activity=activity,
                                    action=action, description=description))


def study_tools(data, archive=False):
    """Для длительной истории — только названия из словаря и время первого наблюдения."""
    samples, seen = [], set()
    for f in data.get("reel", []):
        o = f.get("observation") or {}
        if o.get("category") != "normal" or o.get("action") == "notification":
            continue
        for field in ("application", "alongside"):
            kind, tool = identify(o.get(field, ""))
            if kind != "tool":
                continue
            method = o.get("method", "") if field == "application" else ""
            snippet = fragment(o.get("snippet", ""), method) if method and not archive else ""
            key = (tool, method, snippet)
            if key in seen or len(samples) >= 30:
                continue
            entry = dict(tool=tool, method=method, at=f["at_ms"])
            if not archive:
                entry["snippet"] = snippet
                entry["frame"] = f["media_id"]
            samples.append(entry)
            seen.add(key)
    return samples
