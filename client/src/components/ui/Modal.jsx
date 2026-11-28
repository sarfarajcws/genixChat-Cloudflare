import { useId, useRef } from "react";
import { createPortal } from "react-dom";
import { useFocusTrap } from "../../hooks/useFocusTrap.js";
import { useLockBodyScroll } from "../../hooks/useLockBodyScroll.js";
import { XIcon } from "../icons/Icons.jsx";
import IconButton from "./IconButton.jsx";

/**
 * Dialog. Bottom sheet on small screens, centered card from `sm` up.
 */
export default function Modal({ open, onClose, title, description, children, size = "md", dismissible = true }) {
  const ref = useRef(null);
  const titleId = useId();
  const descId = useId();
  useFocusTrap(ref, open, dismissible ? onClose : undefined);
  useLockBodyScroll(open);
  if (!open) return null;

  const widths = { sm: "sm:max-w-sm", md: "sm:max-w-md", lg: "sm:max-w-lg" };

  return createPortal(
    <div className="fixed inset-0 z-50 flex items-end justify-center sm:items-center sm:p-6">
      <div
        className="absolute inset-0 animate-fade-in bg-black/60 backdrop-blur-[2px]"
        onClick={dismissible ? onClose : undefined}
        aria-hidden="true"
      />
      <div
        ref={ref}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={description ? descId : undefined}
        tabIndex={-1}
        className={`relative max-h-[92dvh] w-full animate-sheet-up overflow-y-auto rounded-t-3xl border border-line bg-surface p-5 pb-safe shadow-pop scrollbar-thin sm:animate-pop-in sm:rounded-2xl sm:p-6 ${widths[size]}`}
      >
        <div className="mx-auto mb-4 h-1 w-10 rounded-full bg-line-strong sm:hidden" aria-hidden="true" />
        <div className="mb-5 flex items-start justify-between gap-4">
          <div>
            <h2 id={titleId} className="text-lg font-semibold tracking-tight">
              {title}
            </h2>
            {description && (
              <p id={descId} className="mt-1 text-sm leading-relaxed text-muted">
                {description}
              </p>
            )}
          </div>
          {dismissible && (
            <IconButton label="Close" onClick={onClose} className="-mt-1 -mr-2">
              <XIcon size={18} />
            </IconButton>
          )}
        </div>
        {children}
      </div>
    </div>,
    document.body,
  );
}
