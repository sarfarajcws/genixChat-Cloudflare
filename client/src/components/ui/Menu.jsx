import { useCallback, useEffect, useId, useRef, useState } from "react";

/**
 * Dropdown menu. `items`: [{ label, icon, onSelect, tone: "danger", hidden, disabled }]
 * Keyboard: Enter/Space/ArrowDown opens; arrows move; Escape closes and returns focus.
 */
export default function Menu({ trigger, items, align = "right", side = "bottom", label }) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef(null);
  const buttonRef = useRef(null);
  const listRef = useRef(null);
  const menuId = useId();
  const visible = items.filter((i) => !i.hidden);

  const close = useCallback((refocus = true) => {
    setOpen(false);
    if (refocus) buttonRef.current?.focus();
  }, []);

  useEffect(() => {
    if (!open) return undefined;
    const onPointer = (e) => {
      if (!rootRef.current?.contains(e.target)) close(false);
    };
    document.addEventListener("pointerdown", onPointer);
    requestAnimationFrame(() => listRef.current?.querySelector("[role=menuitem]:not([disabled])")?.focus());
    return () => document.removeEventListener("pointerdown", onPointer);
  }, [open, close]);

  const onListKeyDown = (e) => {
    const nodes = [...listRef.current.querySelectorAll("[role=menuitem]:not([disabled])")];
    const idx = nodes.indexOf(document.activeElement);
    if (e.key === "ArrowDown") {
      e.preventDefault();
      nodes[(idx + 1) % nodes.length]?.focus();
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      nodes[(idx - 1 + nodes.length) % nodes.length]?.focus();
    } else if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      close();
    } else if (e.key === "Tab") {
      close(false);
    }
  };

  if (visible.length === 0) return null;

  return (
    <div ref={rootRef} className="relative">
      {trigger({
        ref: buttonRef,
        onClick: () => setOpen((o) => !o),
        onKeyDown: (e) => {
          if (e.key === "ArrowDown") {
            e.preventDefault();
            setOpen(true);
          }
        },
        "aria-haspopup": "menu",
        "aria-expanded": open,
        "aria-controls": open ? menuId : undefined,
      })}
      {open && (
        <div
          ref={listRef}
          id={menuId}
          role="menu"
          aria-label={label}
          onKeyDown={onListKeyDown}
          className={`absolute z-30 min-w-52 ${side === "top" ? "bottom-full mb-1.5" : "top-full mt-1.5"} animate-pop-in rounded-xl border border-line-strong bg-surface-2 p-1 shadow-pop ${
            align === "right" ? "right-0 origin-top-right" : "left-0 origin-top-left"
          }`}
        >
          {visible.map((item) => (
            <button
              key={item.label}
              type="button"
              role="menuitem"
              disabled={item.disabled}
              onClick={() => {
                close(false);
                item.onSelect();
              }}
              className={`flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-left text-sm transition-colors focus:outline-none disabled:opacity-40 ${
                item.tone === "danger"
                  ? "text-danger hover:bg-danger/10 focus:bg-danger/10"
                  : "text-fg hover:bg-surface-3 focus:bg-surface-3"
              }`}
            >
              {item.icon && <span className="opacity-80">{item.icon}</span>}
              {item.label}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
