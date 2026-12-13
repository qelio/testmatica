"""Тесты экспорта черновиков PDF/ZIP, истории партий и временных паролей (решение №90)."""

import io
import zipfile
from uuid import uuid4

from .conftest import bearer
from .test_assignments import assign, group_of, make_tasks, make_test


async def test_export_drafts_pdf_and_zip(client, fakes):
    maria, s1, s2 = uuid4(), uuid4(), uuid4()
    gid = await group_of(fakes, maria, s1, s2)
    tasks = await make_tasks(client, maria)
    t1 = await make_test(client, maria, tasks[:2])
    t2 = await make_test(client, maria, tasks[2:])
    a = await assign(client, maria, t1, target_type="group", target_id=gid, variant_test_ids=[t2["id"]])

    spec = {
        "title": "Стартовый контроль 2026/2027",
        "subtitle": "Информатика · testmatica.ru",
        "back_title": "Стартовый контроль · задания 2",
        "instructions": "1. Войдите по логину и паролю.\n2. Черновик сдаётся учителю.",
        "footer_left": "Оборотную сторону можно использовать как черновик.",
        "footer_right": "Сдаётся вместе с работой",
        "duplex": True,
        "show_class": True,
        "show_variant": True,
        "show_credentials": True,
        "reserve_count": 2,
        "blocks": [
            {"page": 1, "kind": "task", "label": "1", "x": 12, "y": 55, "w": 186, "h": 60, "answer_box": True, "grid": "grid5"},
            {"page": 2, "kind": "task", "label": "2", "x": 12, "y": 24, "w": 186, "h": 60, "answer_box": True, "grid": "lines"},
        ],
    }

    # 1) Односторонний/дуплекс PDF без ведомости → сразу application/pdf.
    pdf_resp = await client.post(
        f"/assignments/{a['id']}/drafts/export",
        json={"spec": spec, "print_mode": "duplex", "include_roster": False, "issue_temp_passwords": True},
        headers=bearer(maria),
    )
    assert pdf_resp.status_code == 200
    assert pdf_resp.headers["content-type"] == "application/pdf"
    assert pdf_resp.content.startswith(b"%PDF")
    assert len(fakes.temp_password_calls) == 1
    assert set(fakes.temp_password_calls[0]["user_ids"]) == {str(s1), str(s2)}

    # 2) Раздельные лицо/оборот + ведомость учителя → ZIP с тремя PDF.
    zip_resp = await client.post(
        f"/assignments/{a['id']}/drafts/export",
        json={"spec": spec, "print_mode": "split", "include_roster": True, "issue_temp_passwords": True},
        headers=bearer(maria),
    )
    assert zip_resp.status_code == 200
    assert zip_resp.headers["content-type"] == "application/zip"
    with zipfile.ZipFile(io.BytesIO(zip_resp.content)) as zf:
        names = set(zf.namelist())
        assert names == {"chernoviki-litso.pdf", "chernoviki-oborot.pdf", "vedomost-paroli.pdf"}
        for name in names:
            assert zf.read(name).startswith(b"%PDF")

    # 3) История созданных черновиков: две партии, у первой пароли уже отозваны перевыпуском, у второй — активны.
    batches_resp = await client.get(f"/assignments/{a['id']}/drafts/batches", headers=bearer(maria))
    assert batches_resp.status_code == 200
    batches = batches_resp.json()
    assert len(batches) == 2
    newest, oldest = batches[0], batches[1]
    assert newest["temp_passwords_active"] is True and len(newest["roster"]) == 2
    assert newest["roster"][0]["password"]
    assert oldest["temp_passwords_active"] is False and oldest["temp_passwords_revoked_at"] is not None

    # Повторное скачивание сохранённой партии без перевыпуска паролей.
    dl = await client.get(f"/assignments/{a['id']}/drafts/batches/{newest['id']}/download", headers=bearer(maria))
    assert dl.status_code == 200 and dl.headers["content-type"] == "application/zip"

    # Отмена действия временных паролей.
    rev = await client.post(
        f"/assignments/{a['id']}/drafts/batches/{newest['id']}/revoke-passwords",
        headers=bearer(maria),
    )
    assert rev.status_code == 200 and rev.json()["batch"]["temp_passwords_active"] is False
    assert len(fakes.revoke_password_calls) == 1

    # Удаление комплекта черновиков.
    del_resp = await client.delete(f"/assignments/{a['id']}/drafts/batches/{newest['id']}", headers=bearer(maria))
    assert del_resp.status_code == 204
    after = (await client.get(f"/assignments/{a['id']}/drafts/batches", headers=bearer(maria))).json()
    assert len(after) == 1


async def test_export_test_tasks_and_assignment_results_pdf(client, fakes):
    """Экспорт заданий теста (для учеников и с ответами) и ведомости результатов класса в PDF."""
    maria, petr, s1, s2 = uuid4(), uuid4(), uuid4(), uuid4()
    gid = await group_of(fakes, maria, s1, s2)
    tasks = await make_tasks(client, maria)
    t1 = await make_test(client, maria, tasks[:2])
    t2 = await make_test(client, maria, tasks[2:])
    a = await assign(client, maria, t1, target_type="group", target_id=gid, variant_test_ids=[t2["id"]])

    # 1) Экспорт заданий теста (ученикам и с ответами).
    r_stud = await client.get(f"/tests/{t1['id']}/export.pdf", headers=bearer(maria))
    assert r_stud.status_code == 200 and r_stud.headers["content-type"] == "application/pdf"
    assert r_stud.content.startswith(b"%PDF")

    r_ans = await client.get(f"/tests/{t1['id']}/export.pdf?with_answers=true", headers=bearer(maria))
    assert r_ans.status_code == 200 and r_ans.content.startswith(b"%PDF")

    # Чужой педагог не может экспортировать приватный тест.
    assert (await client.get(f"/tests/{t1['id']}/export.pdf", headers=bearer(petr))).status_code == 404

    # 2) Экспорт заданий назначенной работы по варианту.
    r_var = await client.get(f"/assignments/{a['id']}/tasks.pdf?variant=2&with_answers=true", headers=bearer(maria))
    assert r_var.status_code == 200 and r_var.content.startswith(b"%PDF")

    # 3) Экспорт ведомости результатов класса (после сдачи хотя бы одним учеником).
    att = await client.post(f"/assignments/{a['id']}/start", headers=bearer(s1, "student"))
    assert att.status_code == 200
    att_id = att.json()["id"]
    sub = await client.post(f"/attempts/{att_id}/submit", headers=bearer(s1, "student"))
    assert sub.status_code == 200

    r_res = await client.get(f"/assignments/{a['id']}/results.pdf", headers=bearer(maria))
    assert r_res.status_code == 200 and r_res.headers["content-type"] == "application/pdf"
    assert r_res.content.startswith(b"%PDF")
    assert (await client.get(f"/assignments/{a['id']}/results.pdf", headers=bearer(s1, "student"))).status_code == 403
