import { notFound } from "next/navigation";
import { Examples } from "./examples";

export default function Page() {
  if (process.env.NODE_ENV !== "development") notFound();
  return <Examples />;
}
