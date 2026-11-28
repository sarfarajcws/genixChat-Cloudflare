import { useCallback, useEffect, useRef } from "react";

const IDLE_MS = 2500;
const KEEPALIVE_MS = 4000;

/** Converts keystrokes into start/stop typing signals with debounce and keepalive. */
export function useTypingEmitter(setTyping) {
  const typingRef = useRef(false);
  const idleTimer = useRef(null);
  const lastSent = useRef(0);

  const stop = useCallback(() => {
    clearTimeout(idleTimer.current);
    if (typingRef.current) {
      typingRef.current = false;
      setTyping(false);
    }
  }, [setTyping]);

  const onKeystroke = useCallback(() => {
    const now = Date.now();
    if (!typingRef.current || now - lastSent.current > KEEPALIVE_MS) {
      typingRef.current = true;
      lastSent.current = now;
      setTyping(true);
    }
    clearTimeout(idleTimer.current);
    idleTimer.current = setTimeout(stop, IDLE_MS);
  }, [setTyping, stop]);

  useEffect(() => stop, [stop]);
  return { onKeystroke, stop };
}
