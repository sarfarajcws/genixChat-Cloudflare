import { useCallback, useRef } from "react";

/** Touch long-press (500 ms) without blocking scrolling; cancels if the finger moves. */
export function useLongPress(onLongPress, { ms = 500, tolerance = 10 } = {}) {
  const timer = useRef(null);
  const start = useRef(null);
  const fired = useRef(false);

  const clear = useCallback(() => {
    clearTimeout(timer.current);
    timer.current = null;
  }, []);

  const onTouchStart = useCallback(
    (e) => {
      fired.current = false;
      const t = e.touches[0];
      start.current = { x: t.clientX, y: t.clientY };
      clear();
      timer.current = setTimeout(() => {
        fired.current = true;
        navigator.vibrate?.(10);
        onLongPress(e);
      }, ms);
    },
    [onLongPress, ms, clear],
  );

  const onTouchMove = useCallback(
    (e) => {
      if (!start.current) return;
      const t = e.touches[0];
      if (Math.abs(t.clientX - start.current.x) > tolerance || Math.abs(t.clientY - start.current.y) > tolerance) clear();
    },
    [tolerance, clear],
  );

  /** Swallow the click that follows a long press. */
  const onClickCapture = useCallback((e) => {
    if (fired.current) {
      e.preventDefault();
      e.stopPropagation();
      fired.current = false;
    }
  }, []);

  return { onTouchStart, onTouchMove, onTouchEnd: clear, onTouchCancel: clear, onClickCapture };
}
