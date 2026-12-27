"""Полная репетиция публикации пакета в assessment_test. До запуска положить пакет в /tmp/edition.zip."""
from collections import Counter
import json
from time import perf_counter
from uuid import uuid4
from zipfile import ZipFile

from sqlalchemy import select,func
from testmatica_common.auth import Principal

from app.deps import db
from app.models import BankEntry, Exam, ExamItem, Task, TaskProfile
from app.skill_suggestion import SKILLS
from bank16.install import identifier, install
from bank16.package import LIMITS
from .conftest import bearer,student
from .test_assignments import group_of


async def test_import_edition(client,fakes):
    with ZipFile("/tmp/edition.zip") as z:
        rows=json.loads(z.read("manifest.json"))["rows"]
    who=uuid4()
    teacher=uuid4()
    pupils=[uuid4() for _ in range(25)]
    group=await group_of(fakes,teacher,*pupils)
    admin=Principal(user_id=who,roles=frozenset({"admin"}))
    subject=uuid4()
    files={f["sha256"]:str(uuid4()) for r in rows for f in r["files"]}
    unknown=Counter()
    for r in rows:
        kind,n,_=r["key"].split("-")
        for skill in r["skills"]:
            if skill not in SKILLS.get((kind,int(n)),[]):
                unknown[kind,n,skill]+=1
    print("Вне словаря",unknown)
    async with db.sessionmaker() as s,s.begin():
        exams={}
        for kind,last in LIMITS.items():
            exam=Exam(kind=kind,subject_id=subject,subject_name="Информатика",title=kind,
                items=[ExamItem(number=n,title=str(n)) for n in range(1,last+1)])
            s.add(exam)
            await s.flush()
            exams[kind]=exam.id
    start=perf_counter()
    async with db.sessionmaker() as s,s.begin():
        assert (await install(s,admin,rows,files,True))["new"]==4300
    print("Импорт",perf_counter()-start)
    async with db.sessionmaker() as s,s.begin():
        assert (await install(s,admin,rows,files,True))["new"]==0
        for model in (Task,TaskProfile,BankEntry):
            assert await s.scalar(select(func.count()).select_from(model))==4300
    lab=await client.get("/admin/bank-quality",headers=bearer(who,("admin",)))
    assert lab.is_success,lab.text[:100]
    assert not [r["code"] for r in lab.json()["rows"] if r["flags"]]
    for kind,last in LIMITS.items():
        path=f"/exams/{exams[kind]}/practice"
        result=await client.get(path,params={"group":group},headers=bearer(teacher))
        assert result.is_success,result.text[:100]
        bank=result.json()["tasks"]
        tally=Counter(t["number"] for t in bank)
        assert tally == {n: 100 for n in range(1, last+1)}
        expected_families = Counter((int(r["key"].split("-")[1]), r["family"].strip().lower())
                                    for r in rows if r["key"].startswith(kind+"-"))
        assert Counter((t["number"], t["subtype"]) for t in bank) == expected_families
        print(kind,len(bank),len(result.content),min(tally.values()))
        selections=[]
        for i,uid in enumerate(pupils):
            ids=[str(identifier(f"{kind}-{n:02}-{i+1:03}")) for n in range(1,last+1)]
            selections.append(dict(student=str(uid),tasks=ids))
        data=dict(request_id=str(uuid4()),group=group,title="Диагностика",grade=9 if kind=="oge" else 10,
                  kind="test",selections=selections)
        issued=await client.post(path,headers=bearer(teacher),json=data)
        assert issued.is_success,issued.text[:250]
        assert len(issued.json()["assignments"])==3
        data["request_id"]=str(uuid4())
        assert (await client.post(path,headers=bearer(teacher),json=data)).status_code==409
        for n in range(1,last+1):
            url="/tasks/"+selections[0]["tasks"][n-1]
            t=(await client.get(url,headers=student(pupils[0]))).json()
            assert not t["answers"] and not t["explanation"] and not t["tags"] and not t["tests"]
            expected = None
            if kind == "ege":
                if n in (17,18,20,26,27):
                    expected = "pair"
                if n == 25:
                    expected = "pairs"
            assert t.get("answer_layout") == expected, (kind, n)
            related=await client.get(url+"/similar",headers=bearer(teacher))
            assert related.is_success and related.json(),(kind,n,related.text[:150])
