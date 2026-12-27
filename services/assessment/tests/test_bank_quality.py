from uuid import UUID,uuid4

import pytest
from sqlalchemy import select
from testmatica_common.auth import Principal

from app.bank_quality import calibrate,format_issue
from app.config import settings
from app.deps import db
from app.models import Exam,ExamItem,Task,TaskProfile,BankEntry
from bank16 import install
from .conftest import bearer,student
from .test_profiles import create


def test_calibration_excludes_repeats_and_requires_independent_history():
    data=[]
    for i in range(10):
        data.append((i,"oge",[(str(n),1,1000) for n in range(5)]))
        data.append((i,"ege",[("x",0,2000)]))
        data.append((i,"oge",[("y",0,6000)]))
        data.append((i,"oge",[("y",1,1000)]))
    out=calibrate(data)
    assert out["y"]==dict(count=10,compared=10,gap=50,seconds=None,percent=0)
    assert out["x"]["gap"] is None and out["4"]["gap"] is None
    assert out["0"]["seconds"]==1
    assert calibrate(data[:1])["0"]["percent"] is None
    assert format_issue("ege",27,"short",["выбор пары"])
    assert not format_issue("ege",27,"short",["кластеризация"])


async def test_quality_permissions_and_recheck(client,fakes,monkeypatch):
    owner=uuid4()
    _,tid,body=await create(client,owner)
    url="/admin/bank-quality"
    admin=bearer(uuid4(),("admin",))
    assert (await client.get(url,headers=bearer(owner))).status_code==403
    answer=await client.get(url,headers=admin)
    assert answer.is_success,answer.text
    assert body["statement"] not in answer.text
    assert "answers" not in answer.text and answer.json()["rows"][0]["id"]==tid
    monkeypatch.setattr(settings,"environment","prod")
    assert (await client.post(url+"/recheck",headers=admin,json={"ids":[tid],"model":True})).status_code==409
    assert (await client.post(url+"/recheck",headers=bearer(owner),json={"ids":[tid]})).status_code==403
    async with db.sessionmaker() as s,s.begin():
        profile=await s.scalar(select(TaskProfile).where(TaskProfile.task_id==UUID(tid)))
        profile.skills=[]
        profile.source="catalog"
    reply=await client.post(url+"/recheck",headers=admin,json={"ids":[tid,tid]})
    assert reply.json()=={"updated":1,"queued":0}


async def test_similar_respects_access_and_skips_identical_text(client,fakes):
    owner=uuid4()
    _,tid,body=await create(client,owner)
    url="/tasks/"+tid+"/similar"
    assert (await client.get(url,headers=student(uuid4()))).status_code==403
    assert (await client.get(url,headers=bearer(uuid4()))).status_code==404
    for suffix in (" "," Новый набор данных."):
        response=await client.post("/tasks",headers=bearer(owner),json=body|{"statement":body["statement"]+suffix})
        assert response.is_success
    result=await client.get(url,headers=bearer(owner))
    assert result.is_success,result.text
    related,=result.json()
    assert related["id"]==response.json()["id"] and related["shared"]
    assert "answers" not in result.text


async def test_portable_edition_is_atomic_and_never_overwrites_changes(client,fakes,monkeypatch):
    admin=Principal(user_id=uuid4(),roles=frozenset({"admin"}))
    rows=[dict(key=f"ege-01-{i:03}",skills=["граф"],family="Схема",files=[],
          task=dict(title="Схема",statement=f"Точка {i}",explanation="Проверка",type="short",
                    answers=[{"value":str(i)}])) for i in range(1,3)]
    monkeypatch.setattr(install,"LIMITS",{"ege":1})
    monkeypatch.setattr(install,"validate",lambda x:None)
    async with db.sessionmaker() as s,s.begin():
        s.add(Exam(kind="ege",subject_id=uuid4(),subject_name="Информатика",title="ЕГЭ",
            items=[ExamItem(number=1,title="Граф")]))
    async with db.sessionmaker() as s,s.begin():
        assert (await install.install(s,admin,rows,{},False))["new"]==2
        assert not await s.scalar(select(Task))
        assert (await install.install(s,admin,rows,{},True))["new"]==2
    async with db.sessionmaker() as s,s.begin():
        assert (await install.install(s,admin,rows,{},True))["new"]==0
        assert len((await s.scalars(select(BankEntry))).all())==2
        assert (await s.scalar(select(TaskProfile))).source=="author"
        task=await s.scalar(select(Task))
        task.title="Изменено вручную"
    async with db.sessionmaker() as s,s.begin():
        with pytest.raises(ValueError,match="не перезаписываем"):
            await install.install(s,admin,rows,{},True)
