"use client";

import { autoUpdate, computePosition, flip, offset, shift } from "@floating-ui/dom";
import { Ellipsis } from "lucide-react";
import { useId, useLayoutEffect, useRef, type ReactNode } from "react";

export const iconButton = "inline-flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-lg text-fg-soft hover:bg-muted hover:text-fg disabled:cursor-default disabled:opacity-40";
export const menuRow = "flex h-8 w-full cursor-pointer items-center gap-2 rounded-md px-2 text-left text-[13px] font-medium text-fg hover:bg-muted focus-visible:bg-muted";
export const tableStyle = "w-full text-left text-[13px] [&_th]:whitespace-nowrap [&_th]:bg-muted [&_th]:font-medium [&_th]:text-xs [&_th]:text-fg-soft [&_th]:px-2.5 [&_th]:py-2 [&_td]:px-2.5 [&_td]:py-1.5 [&_tr+tr]:border-t [&_tr+tr]:border-line [&_tbody_tr:hover]:bg-muted/40";

export function ModuleMenu({label, children}: {label: string; children: ReactNode}) {
  const id = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  const popup = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const button = trigger.current!;
    const panel = popup.current!;
    let stop: (() => void) | undefined;
    function toggle() {
      stop?.();
      if (!panel.matches(":popover-open")) return;
      stop = autoUpdate(button, panel, () => {
        void computePosition(button, panel, {
          strategy: "fixed", placement: "bottom-end",
          middleware: [offset(4), flip(), shift({padding: 8})],
        }).then(({x,y}) => Object.assign(panel.style, {left:x+"px", top:y+"px", visibility:"visible"}));
      });
    }
    panel.addEventListener("toggle", toggle);
    return () => {stop?.(); panel.removeEventListener("toggle",toggle);};
  }, []);
  return <>
    <button ref={trigger} popoverTarget={id} type="button" className={iconButton + " border border-line bg-surface"} title={label} aria-label={label}>
      <Ellipsis size={17}/>
    </button>
    <div id={id} ref={popup} popover="auto" className="invisible fixed inset-auto m-0 min-w-48 rounded-xl border border-line bg-surface p-1 text-fg shadow-lg"
      onClick={e => { if ((e.target as Element).closest("a,button")) popup.current?.hidePopover(); }}>
      {children}
    </div>
  </>;
}
