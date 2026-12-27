import { notFound } from "next/navigation";
import { ExamFrame } from "@/components/learning/exam-space";
import { StudentTrainings } from "@/components/learning/practice-history";

export default function Sample() {
  if (process.env.NODE_ENV !== "development") notFound();
  const base = { teacher_name: "Елена Игоревна", kind: "homework" as const, deadline: null };
  return (
    <div className="p-3 md:p-6">
      <ExamFrame demo teacher={false} view="training">
        <h2 className="text-base font-semibold">Мои тренировки</h2>
        <StudentTrainings
          demo
          items={[
            {
              ...base,
              id: "tables",
              title: "ЕГЭ · Электронные таблицы и формулы",
              tasks_count: 3,
              deadline: "2027-01-21T15:00:00Z",
              status: { text: "Не начато", tone: "neutral" },
            },
            {
              ...base,
              id: "bits",
              title: "ЕГЭ · Алгоритмы и двоичная запись",
              tasks_count: 5,
              deadline: "2027-01-20T15:00:00Z",
              status: { text: "В процессе · 2 из 5", tone: "brand" },
            },
            {
              ...base,
              id: "graph",
              title: "ЕГЭ · Графы и таблицы расстояний",
              tasks_count: 4,
              kind: "test",
              status: { text: "Сдано, проверяется", tone: "neutral" },
            },
            {
              ...base,
              id: "start",
              title: "ЕГЭ · Входная диагностика",
              tasks_count: 10,
              kind: "test",
              status: { text: "Оценка 5 · 90%", tone: "ok" },
            },
          ]}
        />
        <p className="text-fg-soft">В демонстрации открытие вариантов отключено.</p>
      </ExamFrame>
    </div>
  );
}
