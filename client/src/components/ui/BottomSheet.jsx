import { useId, useRef } from "react";
import { createPortal } from "react-dom";
import { useFocusTrap } from "../../hooks/useFocusTrap.js";
import { useLockBodyScroll } from "../../hooks/useLockBodyScroll.js";

/**
 * Touch-friendly action sheet anchored to the bottom of the screen.
 * items: [{ label, icon, onSelect, tone, hidden, disabled }]
 */
export default function BottomSheet({ open, onClose, title, header, items = [], children }) {
  const ref = useRef(null);
  const titleId = useId();
  useFocusTrap(ref, open, onClose);
  useLockBodyScroll(open);
  if (!open) return null;
  const visible = items.filter((i) => !i.hidden);

  return createPortal(
    <div className="fixed inset-0 z-[65] flex items-end justify-center">
      <div className="absolute inset-0 animate-fade-in bg-black/60" onClick={onClose} aria-hidden="true" />
      <div
        ref={ref}
        role="dialog"
        aria-modal="true"
        aria-labelledby={title ? titleId : undefined}
        tabIndex={-1}
        className="relative w-full max-w-lg animate-sheet-up rounded-t-3xl border border-line bg-surface px-2 pt-2 pb-safe shadow-pop"
      >
        <div className="mx-auto mb-2 h-1 w-10 rounded-full bg-line-strong" aria-hidden="true" />
        {title && (
          <h2 id={titleId} className="px-3 pb-2 text-sm font-semibold text-muted">
            {title}
          </h2>
        )}
        {header}
        {visible.length > 0 && (
          <ul className="py-1">
            {visible.map((item) => (
              <li key={item.label}>
                <button
                  type="button"
                  disabled={item.disabled}
                  onClick={() => {
                    onClose();
                    item.onSelect();
                  }}
                  className={`flex min-h-12 w-full items-center gap-3 rounded-xl px-3 text-left text-[15px] transition-colors active:bg-surface-3 disabled:opacity-40 ${
                    item.tone === "danger" ? "text-danger" : "text-fg"
                  }`}
                >
                  {item.icon && <span className="text-muted">{item.icon}</span>}
                  {item.label}
                </button>
              </li>
            ))}
          </ul>
        )}
        {children}
      </div>
    </div>,
    document.body,
  );
}
