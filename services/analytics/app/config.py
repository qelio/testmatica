from testmatica_common.config import CommonSettings


class Settings(CommonSettings):
    service_name: str = "analytics"


settings = Settings()
