import { notFound } from "next/navigation";
import { Sample } from "./sample";

export default async function Page({ searchParams }: { searchParams: Promise<{ volume?: string }> }) {
  if (process.env.NODE_ENV !== "development") notFound();
  const large = (await searchParams).volume === "large";
  return (
    <div className="p-3 md:p-6">
      <Sample key={String(large)} large={large} />
    </div>
  );
}
