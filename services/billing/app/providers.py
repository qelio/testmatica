"""Тестовые платежи и выбор режима оплаты."""

from dataclasses import dataclass


from .config import settings
from .models import Payment


@dataclass
class Created:
    provider_payment_id: str
    confirmation_url: str


@dataclass
class Charged:
    provider_payment_id: str
    succeeded: bool
    error: str | None = None


class FakeProvider:
    """Поддельный провайдер для разработки: деньги не списываются.
    Страница оплаты — /dashboard/pay/<id> на нашем сайте; результат она сообщает в POST /fake-provider/payments/<id>."""

    name = "fake"
    DECLINED_SUFFIX = "0002"  # карта «…0002» — отказ банка, как у тестовых карт настоящих провайдеров

    async def create(self, payment: Payment) -> Created:
        return Created(provider_payment_id=f"fake_{payment.id}", confirmation_url=f"{settings.web_base_url}/dashboard/pay/{payment.id}")

    async def charge(self, payment: Payment, method_id: str) -> Charged:
        declined = method_id.endswith(self.DECLINED_SUFFIX)
        return Charged(provider_payment_id=f"fake_{payment.id}", succeeded=not declined,
                       error="Банк отклонил списание" if declined else None)


def mode() -> str:
    local = settings.environment != "prod" and settings.web_base_url == "http://localhost:8080"
    if settings.payment_provider == "fake" and local:
        return "fake"
    if settings.payment_provider == "yookassa" and settings.yookassa_shop_id.isdigit():
        key = settings.yookassa_secret_key.get_secret_value()
        if local and not settings.yookassa_live and key.startswith("test_"):
            return "test"
        if settings.environment == "prod" and settings.yookassa_live and settings.web_base_url.startswith("https://") and key.startswith("live_"):
            return "live"
    return "disabled"
