from typing import Literal

from pydantic import SecretStr
from testmatica_common.config import CommonSettings


class Settings(CommonSettings):
    service_name: str = "proctoring"
    ai_pilot_teacher_id: str = ""
    proctoring_mode: Literal["off", "demo", "vllm", "immers", "mac", "compute"] = "off"
    def personal_enabled(self, teacher_id):
        return self.proctoring_mode == "compute" and str(teacher_id) == self.ai_pilot_teacher_id

    proctoring_vllm_url: str = ""
    proctoring_vllm_model: str = "Qwen/Qwen2.5-VL-7B-Instruct-AWQ"
    proctoring_vllm_key: SecretStr = SecretStr("")


settings = Settings()

MAC_MODEL = "ollama:qwen2.5vl:7b"
