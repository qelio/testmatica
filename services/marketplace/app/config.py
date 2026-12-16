from testmatica_common.config import CommonSettings


class Settings(CommonSettings):
    service_name: str = "marketplace"

    identity_url: str = "http://identity:8000"
    media_url: str = "http://media:8000"
    content_url: str = "http://content:8000"
    classroom_url: str = "http://classroom:8000"
    web_base_url: str = "http://localhost:8080"

    # Онлайн-статус: активная вкладка сообщает о себе раз в 25 секунд.
    online_window_minutes: int = 1


settings = Settings()
