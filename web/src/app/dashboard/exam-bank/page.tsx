"use client";
import { Suspense } from "react";
import { Spinner } from "@/components/ui";
import { ExamBank } from "@/components/learning/exam-bank";

export default function ExamBankPage() {
  return (
    <Suspense fallback={<Spinner />}>
      <ExamBank />
    </Suspense>
  );
}
