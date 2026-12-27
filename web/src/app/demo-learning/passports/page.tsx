import { notFound } from "next/navigation";
import { ExamplePassports } from "./sample";
export default function Page() {
  if (process.env.NODE_ENV !== "development") notFound();
  return (
    <div className="p-3 md:p-6">
      <ExamplePassports />
    </div>
  );
}
