export type ExamParams = {
  view?: string;
  examId?: string;
  groupId?: string;
  number?: string;
  subtype?: string;
  recipients?: string;
  task?: string;
};

export function examUrl(view: string, groupId?: string, examId?: string) {
  const params = new URLSearchParams({ view });
  if (groupId) params.set("groupId", groupId);
  if (examId) params.set("examId", examId);
  return "/dashboard/exams?" + params;
}

export function followUp(group: string, exam: string, number: number, students: string[], subtype?: string) {
  const params = new URLSearchParams({
    number: String(number),
    recipients: [...new Set(students)].join(","),
  });
  if (subtype) params.set("subtype", subtype);
  return examUrl("practice", group, exam) + "&" + params;
}

export function selectionFrom(params: ExamParams) {
  if (!params.number && !params.recipients && !params.subtype) return;
  const n = Number(params.number);
  const students = [...new Set((params.recipients || "").split(",").filter(Boolean))];
  if (!Number.isSafeInteger(n) || n < 1 || n > 100 || !students.length || !params.groupId || !params.examId)
    return null;
  return { numbers: [n], students, subtypes: params.subtype ? { [n]: [params.subtype] } : undefined };
}
