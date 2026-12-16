"""Тесты интерпретатора Кумир (Исполнитель Робот)."""

from app.kumir import evaluate_robot


def test_kumir_basic_move_to_target():
    cfg = {
        "fields": [
            {"name": "Поле 1", "width": 6, "height": 6, "start": [1, 4], "target": [5, 4], "walls": [], "paint_targets": []}
        ],
        "max_steps": 100,
    }
    code = """
    алг робот
    нач
      | идём 4 шага вправо
      вправо
      вправо
      вправо
      вправо
    кон
    """
    ok, log = evaluate_robot(code, cfg)
    assert ok is True
    assert log[0]["status"] == "ok" and log[0]["steps"] == 4

    ok2, log2 = evaluate_robot("алг робот\nнач\n  вправо\nкон", cfg)
    assert ok2 is False
    assert log2[0]["status"] == "wrong_answer"


def test_kumir_while_and_paint_multiple_fields():
    cfg = {
        "fields": [
            {
                "name": "Узкий коридор",
                "width": 5,
                "height": 3,
                "start": [0, 1],
                "target": None,
                "walls": ["h:0,1", "h:1,1", "h:2,1"],
                "paint_targets": [[0, 1], [1, 1], [2, 1]],
            },
            {
                "name": "Длинный коридор",
                "width": 6,
                "height": 3,
                "start": [0, 1],
                "target": None,
                "walls": ["h:0,1", "h:1,1", "h:2,1", "h:3,1", "h:4,1"],
                "paint_targets": [[0, 1], [1, 1], [2, 1], [3, 1], [4, 1]],
            },
        ],
        "max_steps": 200,
    }
    code = """
    использовать Робот
    алг коридор
    нач
      нц пока сверху стена
        закрасить
        вправо
      кц
    кон
    """
    ok, log = evaluate_robot(code, cfg)
    assert ok is True
    assert len(log) == 2 and all(r["status"] == "ok" for r in log)


def test_kumir_wall_crash_and_syntax_error():
    cfg = {
        "fields": [{"name": "Поле 1", "width": 3, "height": 3, "start": [0, 0], "target": [2, 0], "walls": ["v:1,0"], "paint_targets": []}],
        "max_steps": 50,
    }
    ok, log = evaluate_robot("алг\nнач\n  вправо\nкон", cfg)
    assert ok is False
    assert log[0]["status"] == "runtime_error"
    assert "стену" in log[0]["stderr"]

    ok_syn, log_syn = evaluate_robot("алг\nнач\n  направо\nкон", cfg)
    assert ok_syn is False
    assert "Неизвестная команда" in log_syn[0]["stderr"]
