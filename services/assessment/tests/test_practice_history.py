from uuid import uuid4

from .conftest import bearer, student
from .test_assignments import make_test, assign
from .test_practice import setup


async def test_separate_practice_batch(client, fakes):
    path, body, owner, pupils, tasks = await setup(client, fakes)
    auth = bearer(owner)
    plain = await make_test(client, owner, tasks[3:], title=body["title"])
    ordinary = await assign(client, owner, plain, kind="test", target_type="group", target_id=body["group"])
    created = await client.post(path, headers=auth, json=body)
    assert created.status_code == 201, created.text
    parts = created.json()["assignments"]
    assert len(parts) == 2
    assert [t["id"] for t in (await client.get("/tests", headers=auth)).json()] == [plain["id"]]
    history = "/practice-history"
    result = await client.get(history, headers=auth, params={"limit": 1})
    assert result.status_code == 200, result.text
    batch, = result.json()
    assert batch["exam_id"] == path.split("/")[2] and batch["group_id"] == body["group"]
    assert [row["id"] for row in batch["parts"]] == parts
    assert [row["number"] for row in batch["parts"]] == [1, 2]
    endpoint = "/assignments/" + parts[0]
    detail = (await client.get(endpoint, headers=auth)).json()
    mine = (await client.get(endpoint, headers=student(pupils[1]))).json()
    assert mine["variants"] is None and len(mine["students"]) == 1
    assert mine["test_id"] == detail["variants"][1]["test_id"]
    assert mine["test_title"] == detail["variants"][1]["test_title"]
    assert sum(len(row["students"]) for row in batch["parts"]) == 11
    assert (await client.get(history, headers=auth, params={"offset": 1})).json() == []
    for key in ["exam", "group"]:
        assert (await client.get(history, headers=auth, params={key: str(uuid4())})).json() == []
    assert (await client.get(history, headers=bearer(uuid4()))).json() == []
    assert (await client.get(history, headers=student(pupils[0]))).status_code == 403
    for role, headers in (("teacher", auth), ("student", student(pupils[0]))):
        response = await client.get("/assignments", headers=headers, params={"role": role, "practice": False})
        assert [x["id"] for x in response.json()] == [ordinary["id"]]
        response = await client.get("/assignments", headers=headers, params={"role": role, "practice": True})
        assert {x["id"] for x in response.json()} == set(parts if role == "teacher" else parts[:1])
        for item in response.json():
            assert item["practice_exam_id"] == batch["exam_id"]
            assert item["practice_batch_id"] == (batch["id"] if role == "teacher" else None)
    other = await client.get("/assignments?practice=true", headers=student(pupils[-1]))
    assert other.json() == []


async def test_batch_results_use_owned_graded_first_attempts_and_actual_numbers(client, fakes):
    from .test_assignments import answer

    path, body, owner, pupils, tasks = await setup(client, fakes)
    auth = bearer(owner)
    body["selections"][0]["tasks"] = [tasks[1]["id"]]
    result = await client.post(path, headers=auth, json=body)
    first, second = result.json()["assignments"]
    batch, = (await client.get("/practice-history", headers=auth)).json()
    url = "/practice-history/" + batch["id"]
    assert (await client.get(url, headers=auth)).json() == []
    assert (await client.get(url, headers=bearer(uuid4()))).status_code == 404
    assert (await client.get(url, headers=student(pupils[0]))).status_code == 403
    for i, aid in [(0, first), (10, second), (2, first)]:
        pupil = pupils[i]
        st = student(pupil)
        attempt = (await client.post(f"/assignments/{aid}/start", headers=st)).json()
        await answer(client, attempt, tasks[1], pupil, text="3.5")
        if i != 2:
            await client.post(f"/attempts/{attempt['id']}/submit", headers=st)
    report = (await client.get(url, headers=auth)).json()
    assert len(report) == 3
    assert {r["student"] for r in report} == {str(pupils[0]), str(pupils[10])}
    assert sorted((r["number"], r["answered"], r["credit"]) for r in report) == [
        (1, False, 0), (2, True, 1), (2, True, 1)]
    assert "3.5" not in str(report)


async def test_header_counts_all_parts_not_just_first_variant(client, fakes):
    path, body, owner, pupils, tasks = await setup(client, fakes)
    auth = bearer(owner)
    body["selections"][1]["tasks"] = [tasks[1]["id"]]
    body["selections"][-1]["tasks"] = [t["id"] for t in tasks[:3]]
    assert (await client.post(path, headers=auth, json=body)).status_code == 201
    batch, = (await client.get("/practice-history", headers=auth)).json()
    assert batch["counts"] == [1, 2, 3] and batch["minutes"] is None
