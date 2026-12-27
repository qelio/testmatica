import { notFound } from "next/navigation";
import { Laboratory } from "@/components/learning/lab";
import cases from "./fixtures.json";
export default function Page() {
  if (process.env.NODE_ENV !== "development") notFound();
  return (
    <div className="p-3 md:p-6">
      <Laboratory demo={cases} />
    </div>
  );
}
