import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

/**
 * Menu anchored at a point (right-click / keyboard). Clamped to the viewport.
 * items: [{ label, icon, onSelect, tone, hidden, disabled, shortcut }] or { type: "custom", render }.
 * Keyboard: arrows move, Enter activates, Escape closes and restores focus.
 */
export default function ContextMenu({ open, x, y, items, onClose, label, header }) {
  const ref = useRef(null);
  const [pos, setPos] = useState({ left: x, top: y });
  const visible = items.filter((i) => !i.hidden);

  useLayoutEffect(() => {
    if (!open || !ref.current) return;
    const { width, height } = ref.current.getBoundingClientRect();
    const pad = 8;
    setPos({
      left: Math.min(Math.max(pad, x), window.innerWidth - width - pad),
      top: Math.min(Math.max(pad, y), window.innerHeight - height - pad),
    });
  }, [open, x, y]);

  useEffect(() => {
    if (!open) return undefined;
    const previouslyFocused = document.activeElement;
    const onPointer = (e) => !ref.current?.contains(e.target) && onClose();
    const onScroll = () => onClose();
    document.addEventListener("pointerdown", onPointer, true);
    window.addEventListener("resize", onScroll);
    requestAnimationFrame(() => ref.current?.querySelector("[role=menuitem]:not([disabled])")?.focus());
    return () => {
      document.removeEventListener("pointerdown", onPointer, true);
      window.removeEventListener("resize", onScroll);
      if (previouslyFocused instanceof HTMLElement) previouslyFocused.focus({ preventScroll: true });
    };
  }, [open, onClose]);

  if (!open) return null;

  const onKeyDown = (e) => {
    const nodes = [...ref.current.querySelectorAll("[role=menuitem]:not([disabled])")];
    const idx = nodes.indexOf(document.activeElement);
    if (e.key === "ArrowDown") {
      e.preventDefault();
      nodes[(idx + 1) % nodes.length]?.focus();
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      nodes[(idx - 1 + nodes.length) % nodes.length]?.focus();
    } else if (e.key === "Escape" || e.key === "Tab") {
      e.preventDefault();
      e.stopPropagation();
      onClose();
    }
  };

  return createPortal(
    <div
      ref={ref}
      role="menu"
      aria-label={label}
      onKeyDown={onKeyDown}
      style={{ left: pos.left, top: pos.top }}
      className="fixed z-[70] min-w-56 animate-pop-in rounded-xl border border-line-strong bg-surface-2 p-1 shadow-pop"
    >
      {header}
      {visible.map((item, i) =>
        item.type === "separator" ? (
          <div key={`sep-${i}`} className="my-1 h-px bg-line" role="separator" />
        ) : (
          <button
            key={item.label}
            type="button"
            role="menuitem"
            disabled={item.disabled}
            onClick={() => {
              onClose();
              item.onSelect();
            }}
            className={`flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-left text-sm transition-colors focus:outline-none disabled:opacity-40 ${
              item.tone === "danger" ? "text-danger hover:bg-danger/10 focus:bg-danger/10" : "text-fg hover:bg-surface-3 focus:bg-surface-3"
            }`}
          >
            {item.icon && <span className="opacity-80">{item.icon}</span>}
            <span className="flex-1">{item.label}</span>
            {item.shortcut && <kbd className="text-[11px] text-subtle">{item.shortcut}</kbd>}
          </button>
        ),
      )}
    </div>,
    document.body,
  );
}
