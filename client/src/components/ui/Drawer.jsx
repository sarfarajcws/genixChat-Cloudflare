import { useId, useRef } from "react";
import { createPortal } from "react-dom";
import { useFocusTrap } from "../../hooks/useFocusTrap.js";
import { useLockBodyScroll } from "../../hooks/useLockBodyScroll.js";
import { XIcon } from "../icons/Icons.jsx";
import IconButton from "./IconButton.jsx";

/** Right-side panel used for room members on mobile and tablet. */
export default function Drawer({ open, onClose, title, children, bare = false }) {
  const ref = useRef(null);
  const titleId = useId();
  useFocusTrap(ref, open, onClose);
  useLockBodyScroll(open);
  if (!open) return null;

  return createPortal(
    <div className="fixed inset-0 z-40 lg:hidden">
      <div className="absolute inset-0 animate-fade-in bg-black/60" onClick={onClose} aria-hidden="true" />
      <aside
        ref={ref}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        className={`absolute inset-y-0 right-0 flex w-[88%] max-w-sm animate-slide-in-right flex-col border-l border-line bg-surface shadow-pop ${bare ? "pt-[env(safe-area-inset-top)]" : ""}`}
      >
        {bare ? (
          <h2 id={titleId} className="sr-only">
            {title}
          </h2>
        ) : (
          <div className="flex h-14 shrink-0 items-center justify-between border-b border-line px-4 pt-[env(safe-area-inset-top)]">
            <h2 id={titleId} className="font-semibold">
              {title}
            </h2>
            <IconButton label="Close" onClick={onClose} className="-mr-2">
              <XIcon size={18} />
            </IconButton>
          </div>
        )}
        <div className="min-h-0 flex-1 overflow-y-auto pb-safe scrollbar-thin">{children}</div>
      </aside>
    </div>,
    document.body,
  );
}
