from testmatica_common.config import CommonSettings


class Settings(CommonSettings):
    service_name: str = "compute"
    ai_pilot_teacher_id: str = ""
    proctoring_mode: str = "off"
    task_profile_compute: bool = False
    task_profile_device_ids: str = ""

    def allows(self, owner):
        return self.environment != "prod" or (
            self.proctoring_mode == "compute" and str(owner) == self.ai_pilot_teacher_id
        )


settings = Settings()
