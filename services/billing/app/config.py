from pydantic import SecretStr
from testmatica_common.config import CommonSettings


class Settings(CommonSettings):
    service_name: str = "billing"

    web_base_url: str = "http://localhost:8080"

    payment_provider: str = "disabled"
    yookassa_shop_id: str = ""
    yookassa_secret_key: SecretStr = SecretStr("")
    yookassa_live: bool = False

    # Автопродление пробуем за сутки до конца периода; напоминание без автопродления — за 3 дня.
    renew_before_hours: int = 24
    remind_before_days: int = 3


settings = Settings()
