import assert from "node:assert/strict";
import test from "node:test";
import { answeredTask, examSteps, monitoringFlags } from "../src/lib/exam-work.ts";

test("Навигация по номерам только для вариантов, целиком состоящих из экзаменационных задач", () => {
  const ordinary = {task:{exam_items:[]}};
  const position = {task:{exam_items:[{label:"ЕГЭ №9"}]}};
  assert.ok(examSteps({tasks:[position,position]}));
  assert.ok(!examSteps({tasks:[]}));
  assert.ok(!examSteps({tasks:[position,ordinary]}));
  assert.ok(!examSteps({module_session:{layout:"steps"},tasks:[position]}));
});

test("Пустые поля и заготовка не учитываются в счётчике ответов", () => {
  const task = {starter_code:"x = 0"};
  for(const answer of [null,{}, {text:"   "},{option_ids:[]},{code:"x = 0\n"}])
    assert.equal(answeredTask({task,answer,files:[]}),false);
  for(const answer of [{text:"0"},{option_ids:["1"]},{code:"print(0)"}])
    assert.equal(answeredTask({task,answer,files:[]}),true);
  assert.ok(answeredTask({task,answer:null,files:[{id:"1"}]}));
});

test("Режимы назначения передают согласованный набор признаков", () => {
  for(const [mode,screen,ai,required] of [
    ["off",false,false,false],["screen",true,false,false],
    ["optional",true,true,false],["required",true,true,true],
  ]) assert.deepEqual(monitoringFlags(mode),{proctoring:screen,ai_proctoring:ai,ai_proctoring_required:required});
});
