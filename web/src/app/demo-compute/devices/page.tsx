import { notFound } from "next/navigation";
import { ActivityView } from "@/components/compute/activity";

export default function Demo() {
  if (process.env.NODE_ENV !== "development") notFound();
  const date = (seconds: number) => new Date(Date.UTC(2026, 11, 25, 9, 10, seconds)).toISOString();
  const mac = {
    id: "a",
    name: "MacBook Pro",
    chip: "Apple M4 Pro",
    ram: 24,
    seen: date(-3),
    auto: false,
    network: false,
    paused: false,
    revoked: false,
    version: "0.8.1",
  };
  const order = {
    order_id: "52bdf1",
    assignment_id: "demo",
    prepared: 9,
    checked: 3,
    attempts_count: 9,
    created_at: date(-850),
  };
  return (
    <div className="p-4 sm:p-8">
      <ActivityView
        demo={{
          personal: [
            { ...order, order_id: "718af2", created_at: date(-220), prepared: 4, checked: 0 },
            order,
          ],
          activity: {
            at: date(0),
            devices: [mac, { ...mac, id: "b", name: "Mac mini", chip: "Apple M2", ram: 16, paused: true }],
            work: [
              { device: "a", order: order.order_id, checked: 17, frames: 38, tries: 1, started: date(-2) },
            ],
            orders: [{ order: order.order_id, checked: 930, frames: 2561 }],
            decisions: [],
            history: [
              { device: "a", order: order.order_id, count: 392, ms: 402300, last: date(-2) },
              { device: "a", order: "c211a3", count: 1609, ms: 1817000, last: date(-5800) },
              { device: "b", order: order.order_id, count: 538, ms: 893000, last: date(-180) },
            ],
          },
        }}
      />
    </div>
  );
}
