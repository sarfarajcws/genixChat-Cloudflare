import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { MORE_REACTIONS, QUICK_REACTIONS } from "../../lib/constants.js";

/** Emoji grid. Rendered inline (inside a bottom sheet) or as a floating popover at (x, y). */
export function ReactionGrid({ onPick, autoFocus }) {
  const ref = useRef(null);
  useEffect(() => {
    if (autoFocus) ref.current?.querySelector("button")?.focus();
  }, [autoFocus]);
  const onKeyDown = (e) => {
    const nodes = [...ref.current.querySelectorAll("button")];
    const idx = nodes.indexOf(document.activeElement);
    const cols = 6;
    const moves = { ArrowRight: 1, ArrowLeft: -1, ArrowDown: cols, ArrowUp: -cols };
    if (moves[e.key] !== undefined) {
      e.preventDefault();
      nodes[Math.min(nodes.length - 1, Math.max(0, idx + moves[e.key]))]?.focus();
    }
  };
  return (
    <div ref={ref} onKeyDown={onKeyDown} className="grid grid-cols-6 gap-1 p-1" role="group" aria-label="Reactions">
      {[...QUICK_REACTIONS, ...MORE_REACTIONS].map((emoji) => (
        <button
          key={emoji}
          type="button"
          onClick={() => onPick(emoji)}
          className="inline-flex h-10 w-10 items-center justify-center rounded-xl text-xl transition-colors hover:bg-surface-3 focus:bg-surface-3 focus:outline-none"
          aria-label={`React ${emoji}`}
        >
          {emoji}
        </button>
      ))}
    </div>
  );
}

export default function ReactionPicker({ open, x, y, onPick, onClose }) {
  const ref = useRef(null);
  const [pos, setPos] = useState({ left: x, top: y });

  useLayoutEffect(() => {
    if (!open || !ref.current) return;
    const { width, height } = ref.current.getBoundingClientRect();
    setPos({
      left: Math.min(Math.max(8, x - width / 2), window.innerWidth - width - 8),
      top: y - height - 8 < 8 ? y + 16 : y - height - 8,
    });
  }, [open, x, y]);

  useEffect(() => {
    if (!open) return undefined;
    const onPointer = (e) => !ref.current?.contains(e.target) && onClose();
    const onKey = (e) => e.key === "Escape" && onClose();
    document.addEventListener("pointerdown", onPointer, true);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onPointer, true);
      document.removeEventListener("keydown", onKey);
    };
  }, [open, onClose]);

  if (!open) return null;
  return createPortal(
    <div ref={ref} style={pos} className="fixed z-[70] animate-pop-in rounded-2xl border border-line-strong bg-surface-2 p-1 shadow-pop">
      <ReactionGrid
        autoFocus
        onPick={(emoji) => {
          onPick(emoji);
          onClose();
        }}
      />
    </div>,
    document.body,
  );
}
