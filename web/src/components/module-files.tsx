"use client";

import { Download, Eye, FileText, Paperclip, Trash2 } from "lucide-react";
import { useRef, useState } from "react";
import { content, fmtSize, type Material, uploadFile } from "@/lib/api";
import { Alert, Modal } from "./ui";
import { ModuleMenu, menuRow, iconButton, tableStyle } from "./module-menu";
import { PdfReader, downloadUrl } from "./pdf-reader";
import { errorText } from "@/lib/hooks";

export function Presentation({material}: {material: Material}) {
  const [open, setOpen] = useState(false);
  if (!material.file?.url) return <p className="text-sm text-fg-soft">Презентация недоступна. Обновите страницу.</p>;
  return <div className="flex items-center gap-2 text-xs">
    <button className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-lg border border-line px-2.5 hover:bg-muted" onClick={() => setOpen(true)}><Eye size={15}/>Смотреть PDF</button>
    <a className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-line px-2.5 hover:bg-muted" href={downloadUrl(material.file.url)} download={material.file.filename}><Download size={15}/>Скачать</a>
    {open && <PdfReader material={material} onClose={() => setOpen(false)}/>}
  </div>;
}

export function ModuleFiles({ materials, editId, reload, onClose }: {
  materials: Material[]; editId?: string; reload?: () => Promise<void>; onClose: () => void;
}) {
  const files = materials.filter(m => m.module_wide);
  const input = useRef<HTMLInputElement>(null);
  const [selected, setSelected] = useState<Material>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  async function attach(file: File) {
    if (!editId) return;
    setBusy(true);
    setError(undefined);
    try {
      const uploaded = await uploadFile(file, "material");
      await content.addMaterial(editId, {
        kind: uploaded.mime === "application/pdf" ? "pdf" : "file",
        module_wide: true, file_id: uploaded.id, title: (file.name.replace(/\.[^.]+$/, "").trim() || file.name).slice(0, 200),
      });
      await reload?.();
    } catch (e) { setError(errorText(e)); }
    finally { setBusy(false); }
  }
  const actions = editId && <ModuleMenu label="Действия с файлами">
    <button type="button" disabled={busy} className={menuRow} onClick={() => input.current?.click()}><Paperclip size={15}/>Добавить файл</button>
  </ModuleMenu>;
  return <>
  <Modal open compact wide title="Файлы модуля" actions={actions} onClose={onClose}>
    {editId && <input type="file" ref={input} hidden disabled={busy} onChange={e => {
      const file = e.target.files?.[0];
      if (file) void attach(file);
      e.target.value = "";
    }}/>}
    {error && <Alert>{error}</Alert>}
    {busy && <p role="status" className="mb-2 text-xs text-fg-soft">Обновляем файлы…</p>}
    <div className="max-h-[60dvh] overflow-auto rounded-lg border border-line">
      <table className={tableStyle}>
        <thead><tr><th>Название</th><th>Формат</th><th>Размер</th><th><span className="sr-only">Действия</span></th></tr></thead>
        <tbody>{files.map(m => {
          const file = m.file;
          const url = file?.url;
          return <tr key={m.id}>
            <td className="w-full min-w-36"><div className="flex items-center gap-2">
              <FileText size={16} className="shrink-0 text-brand-text"/>
              <span className="font-medium [overflow-wrap:anywhere]" title={file?.filename}>{m.title}</span>
            </div></td>
            <td className="text-xs text-fg-soft">{file?.filename.split(".").pop()?.toUpperCase() || "—"}</td>
            <td className="whitespace-nowrap text-xs text-fg-soft">{file?.size ? fmtSize(file.size) : "—"}</td>
            <td><div className="flex justify-end">
              {m.kind === "pdf" && url && <button className={iconButton} title="Смотреть PDF" aria-label={`Смотреть «${m.title}»`} onClick={() => setSelected(m)}><Eye size={16}/></button>}
              {url ? <a className={iconButton} title="Скачать" aria-label={`Скачать «${m.title}»`} href={downloadUrl(url)} download={file.filename}><Download size={15}/></a> : <span className="text-xs">Недоступно</span>}
              {editId && <button type="button" title="Удалить" className={iconButton + " hover:text-danger"} aria-label={`Удалить «${m.title}»`} disabled={busy}
                onClick={async () => {
                  if (!window.confirm(`Удалить «${m.title}» из модуля?`)) return;
                  setBusy(true);
                  setError(undefined);
                  try {
                    await content.deleteMaterial(m.id);
                    await reload?.();
                  } catch (e) { setError(errorText(e)); }
                  finally { setBusy(false); }
                }}><Trash2 size={15}/></button>}
            </div></td>
          </tr>;
        })}</tbody>
      </table>
      {!files.length && <p className="p-3 text-fg-soft">Файлов пока нет.{editId && " Добавьте файл через меню вверху."}</p>}
    </div>
  </Modal>
  {selected && <PdfReader material={selected} onClose={() => setSelected(undefined)}/>}
  </>;
}
