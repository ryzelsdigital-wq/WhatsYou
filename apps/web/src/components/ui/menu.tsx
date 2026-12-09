"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { cn } from "@/lib/utils";

export interface MenuItem {
  label: string;
  onSelect: () => void;
  icon?: React.ComponentType<{ className?: string }>;
  destructive?: boolean;
  disabled?: boolean;
}

/** A button that opens a small list of actions. Closes on outside click, Escape, or choosing. */
export function Menu({
  trigger,
  items,
  align = "end",
  label,
}: {
  trigger: React.ReactNode;
  items: Array<MenuItem | "separator">;
  align?: "start" | "end";
  label: string;
}) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ top: number; left: number } | null>(null);

  // The list is drawn on top of the page (in a portal) so cards below can't cover it
  useLayoutEffect(() => {
    if (!open || !root.current || !panel.current) return;
    const r = root.current.getBoundingClientRect();
    const p = panel.current.getBoundingClientRect();
    const gap = 6;
    const below = r.bottom + gap;
    const top =
      below + p.height > window.innerHeight - 8 && r.top - gap - p.height > 8
        ? r.top - gap - p.height
        : below;
    const rawLeft = align === "end" ? r.right - p.width : r.left;
    const left = Math.min(
      Math.max(8, rawLeft),
      window.innerWidth - p.width - 8,
    );
    setPos({ top, left });
  }, [open, align]);

  useEffect(() => {
    if (!open) {
      setPos(null);
      return;
    }
    const onDown = (e: MouseEvent) => {
      const t = e.target as Node;
      if (root.current?.contains(t) || panel.current?.contains(t)) return;
      setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    const close = () => setOpen(false);
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    window.addEventListener("resize", close);
    window.addEventListener("scroll", close, true);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
      window.removeEventListener("resize", close);
      window.removeEventListener("scroll", close, true);
    };
  }, [open]);

  return (
    <div ref={root} className="relative inline-block">
      <button
        type="button"
        aria-label={label}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={(e) => {
          e.stopPropagation();
          setOpen((o) => !o);
        }}
        className="inline-flex items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-fill/15 hover:text-foreground"
      >
        {trigger}
      </button>
      {open &&
        createPortal(
          <div
            ref={panel}
            role="menu"
            style={{
              top: pos?.top ?? 0,
              left: pos?.left ?? 0,
              visibility: pos ? "visible" : "hidden",
            }}
            className="fixed z-[120] min-w-[11rem] overflow-hidden rounded-2xl bg-background p-1 shadow-[0_16px_40px_-12px_hsl(var(--shadow-tint)/0.45)] ring-1 ring-[hsl(var(--hairline))] animate-sheet-in"
          >
            {items.map((item, i) =>
              item === "separator" ? (
                <div
                  key={`sep-${i}`}
                  className="my-1 h-px bg-[hsl(var(--hairline))]"
                />
              ) : (
                <button
                  key={item.label}
                  type="button"
                  role="menuitem"
                  disabled={item.disabled}
                  onClick={(e) => {
                    e.stopPropagation();
                    setOpen(false);
                    item.onSelect();
                  }}
                  className={cn(
                    "flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-left text-[0.875rem] transition-colors hover:bg-fill/12 disabled:opacity-40",
                    item.destructive && "text-destructive",
                  )}
                >
                  {item.icon && (
                    <item.icon className="h-4 w-4 shrink-0 opacity-80" />
                  )}
                  {item.label}
                </button>
              ),
            )}
          </div>,
          document.body,
        )}
    </div>
  );
}
