from email.message import EmailMessage
from email.utils import formatdate, make_msgid, parseaddr

import aiosmtplib

from .config import settings


async def send_email(to: str, subject: str, text: str, html: str, *, receipt: tuple[str, bytes] | None = None) -> None:
    if not settings.email_enabled:
        raise ConnectionError("Отправка почты отключена")
    message = EmailMessage()
    message["Date"] = formatdate(usegmt=True)
    message["Message-ID"] = make_msgid(domain=parseaddr(settings.mail_from)[1].split("@")[-1])
    message["From"] = settings.mail_from
    message["To"] = to
    message["Subject"] = subject
    message.set_content(text)
    message.add_alternative(html, subtype="html")
    if receipt:
        ext, data = receipt
        message.add_attachment(data, maintype="application" if ext == "pdf" else "image",
                               subtype=ext, filename=f"receipt.{ext}")
    await aiosmtplib.send(
        message,
        hostname=settings.smtp_host,
        port=settings.smtp_port,
        username=settings.smtp_username,
        password=settings.smtp_password,
        use_tls=settings.smtp_port == 465,
        start_tls=settings.smtp_use_tls and settings.smtp_port != 465,
        timeout=15,
    )
