"""Изолированная проверка паузы без Docker, модели и пользовательских файлов."""
import contextlib
import os
from pathlib import Path
import sys
import tempfile
import time
import unittest
from unittest.mock import patch

# runner при импорте меняет рабочий каталог и создаёт хранилище.
with tempfile.TemporaryDirectory() as home:
    cwd = Path.cwd()
    mask = os.umask(0o077)
    with patch.dict(os.environ, HOME=home):
        import runner
        import archive
    os.chdir(cwd)
    os.umask(mask)


class PauseTests(unittest.TestCase):
    def setUp(self):
        stack = contextlib.ExitStack()
        self.addCleanup(stack.close)
        root = Path(stack.enter_context(tempfile.TemporaryDirectory()))
        stack.enter_context(patch.multiple(archive, STORE=root, FILE=root/"archive.json", REPORT=root/"report"))
        self.model = stack.enter_context(patch.object(archive, "ollama"))
        self.query = stack.enter_context(patch.object(archive, "query"))
        self.items = [dict(tasks={"t": {"frames": 1}}, cache={"k": {}}, total=2)]
        runner.write(archive.FILE, dict(state="ready", expires=time.time()+300, attempts=self.items))
        archive.REPORT.write_text("Отчёт")

    def verify_pause(self, reason):
        archive.archive_action("run")
        job = runner.read(archive.FILE)
        self.assertEqual(job["state"], "paused")
        self.assertIn(reason, job["step"])
        self.assertEqual(job["attempts"], self.items)
        self.assertEqual(archive.REPORT.read_text(), "Отчёт")
        with self.assertRaises(ValueError):
            archive.archive_action("run")
        self.query.assert_not_called()

    def test_offline(self):
        with patch.object(runner, "ENGINE", ["/nonexistent/docker"]):
            self.verify_pause("Docker Desktop")
        self.model.assert_not_called()

    def test_container_stopped(self):
        with patch("subprocess.check_output", return_value=b"exited"):
            self.verify_pause("Контейнер")
        self.model.assert_not_called()

    def test_disconnect(self):
        # Первый опрос успешен, затем процесс завершается и движок недоступен.
        with patch.object(runner, "DOCKER", [sys.executable, "-c", "raise SystemExit(137)"]), \
             patch.object(runner, "ENGINE", ["/nonexistent/docker"]), \
             patch("subprocess.check_output", side_effect=[b"running", FileNotFoundError()]):
            self.verify_pause("Docker Desktop")
        self.model.assert_called_once()

    def test_worker_failure_is_not_pause(self):
        with patch.object(runner, "DOCKER", [sys.executable, "-c", "raise SystemExit(7)"]), \
             patch("subprocess.check_output", return_value=b"running"):
            with self.assertRaisesRegex(RuntimeError, "кодом 7"):
                archive.archive_action("run")
        self.assertEqual(runner.read(archive.FILE)["state"], "error")


if __name__ == "__main__":
    unittest.main()
