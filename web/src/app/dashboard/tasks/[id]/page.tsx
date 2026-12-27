"use client";
import { useParams } from "next/navigation";
import { TaskDetail } from "@/components/task-detail";

export default function TaskPage() {
  const { id } = useParams<{ id: string }>();
  return <TaskDetail key={id} id={id} />;
}
