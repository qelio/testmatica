"use client";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { Button, Modal } from "@/components/ui";
import { IMPORTED_TASKS_KEY, readImportedTasks } from "@/lib/imported-tasks";
import { useLoad } from "@/lib/hooks";

export function ImportSuccess() {
  const pathname = usePathname();
  const router = useRouter();
  const imported = useSearchParams().get("imported") === "1";
  const { data } = useLoad(async () => (imported ? readImportedTasks() : []), [imported]);
  if (!imported || !data?.length) return null;

  function close() {
    sessionStorage.removeItem(IMPORTED_TASKS_KEY);
    router.replace(pathname + "?scope=mine", { scroll: false });
  }

  return (
    <Modal open onClose={close} title="Задачи успешно добавлены">
      <p className="text-sm text-fg-soft">Добавлено задач в банк — {data.length}.</p>
      <div className="mt-5 flex flex-wrap justify-end gap-2">
        <Button type="button" variant="secondary" onClick={close}>
          Закрыть
        </Button>
        <Button type="button" onClick={() => router.replace("/dashboard/tests/new?imported=1")}>
          Составить тест из этих задач
        </Button>
      </div>
    </Modal>
  );
}
