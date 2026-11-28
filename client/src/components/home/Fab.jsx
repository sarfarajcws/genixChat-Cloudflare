import { useEffect, useRef, useState } from "react";
import { DoorIcon, PlusIcon } from "../icons/Icons.jsx";

/** Floating action button that fans out into Create room / Join room. */
export default function Fab({ onCreate, onJoin }) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef(null);

  useEffect(() => {
    if (!open) return undefined;
    const onKey = (e) => e.key === "Escape" && setOpen(false);
    const onPointer = (e) => !rootRef.current?.contains(e.target) && setOpen(false);
    document.addEventListener("keydown", onKey);
    document.addEventListener("pointerdown", onPointer);
    return () => {
      document.removeEventListener("keydown", onKey);
      document.removeEventListener("pointerdown", onPointer);
    };
  }, [open]);

  const pick = (fn) => () => {
    setOpen(false);
    fn();
  };

  const actions = [
    { label: "Join room", icon: <DoorIcon size={18} />, onClick: pick(onJoin) },
    { label: "Create room", icon: <PlusIcon size={18} />, onClick: pick(onCreate) },
  ];

  return (
    <>
      {open && <div className="fixed inset-0 z-30 animate-fade-in bg-bg/70 backdrop-blur-[1px]" aria-hidden="true" />}
      <div
        ref={rootRef}
        className="fixed right-5 bottom-5 z-40 mb-16 flex flex-col items-end gap-3 sm:right-8 sm:mb-0"
        style={{ bottom: "max(1.25rem, calc(env(safe-area-inset-bottom) + 0.75rem))" }}
        data-fab
      >
        <ul id="fab-actions" className={`flex flex-col items-end gap-2.5 ${open ? "" : "pointer-events-none"}`} aria-hidden={!open}>
          {actions.map((a, i) => (
            <li
              key={a.label}
              className="transition-all duration-200 ease-out"
              style={{
                opacity: open ? 1 : 0,
                transform: open ? "translateY(0) scale(1)" : `translateY(${(actions.length - i) * 10}px) scale(0.96)`,
                transitionDelay: open ? `${(actions.length - 1 - i) * 40}ms` : "0ms",
              }}
            >
              <button
                type="button"
                tabIndex={open ? 0 : -1}
                onClick={a.onClick}
                className="flex h-12 items-center gap-2.5 rounded-full border border-line-strong bg-surface-2 pr-5 pl-4 text-sm font-medium text-fg shadow-pop transition-colors hover:bg-surface-3"
              >
                <span className="text-accent">{a.icon}</span>
                {a.label}
              </button>
            </li>
          ))}
        </ul>
        <button
          type="button"
          onClick={() => setOpen((o) => !o)}
          aria-expanded={open}
          aria-controls="fab-actions"
          aria-label={open ? "Close room actions" : "Create or join a room"}
          className="flex h-14 w-14 items-center justify-center rounded-full bg-primary text-white shadow-[0_10px_30px_-8px_rgb(37_99_235/0.7)] transition-colors hover:bg-primary-hover"
        >
          <PlusIcon size={24} strokeWidth={2.2} className={`transition-transform duration-200 ${open ? "rotate-45" : ""}`} />
        </button>
      </div>
    </>
  );
}
