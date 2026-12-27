import { notFound } from "next/navigation";
import { ExampleClasses } from "./sample";
export default async function Page({ searchParams }: { searchParams: Promise<{ forecast?: string }> }) {
  if (process.env.NODE_ENV !== "development") notFound();
  return (
    <div className="p-3 md:p-6">
      <ExampleClasses forecast={(await searchParams).forecast} />
    </div>
  );
}
