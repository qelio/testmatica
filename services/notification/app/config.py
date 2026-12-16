from pydantic import model_validator
from testmatica_common.config import CommonSettings


class Settings(CommonSettings):
    service_name: str = "notification"

    smtp_host: str = "mailpit"
    smtp_port: int = 1025
    smtp_username: str | None = None
    smtp_password: str | None = None
    smtp_use_tls: bool = False
    # false — почтового сервера пока нет (решение №29): письма не отправляются, только пишется в лог.
    email_enabled: bool = True
    mail_from: str = "ТестМатика <no-reply@testmatica.local>"

    @model_validator(mode="after")
    def check_mailbox(self):
        if self.environment == "prod" and self.email_enabled:
            if not self.smtp_username or not self.smtp_password or not self.smtp_use_tls:
                raise ValueError("Для отправки писем нужны логин, пароль почтового ящика и TLS")
        return self


settings = Settings()
