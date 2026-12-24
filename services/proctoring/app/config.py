from typing import Literal

from pydantic import SecretStr
from testmatica_common.config import CommonSettings


class Settings(CommonSettings):
    service_name: str = "proctoring"
    ai_pilot_teacher_id: str = ""
    proctoring_mode: Literal["off", "demo", "vllm", "immers"] = "off"
    proctoring_vllm_url: str = ""
    proctoring_vllm_model: str = "Qwen/Qwen2.5-VL-7B-Instruct-AWQ"
    proctoring_vllm_key: SecretStr = SecretStr("")


settings = Settings()
