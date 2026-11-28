import { forwardRef, useCallback, useEffect, useImperativeHandle, useLayoutEffect, useRef, useState } from "react";
import { dayLabel, sameDay } from "../../utils/format.js";
import { ArrowDownIcon, DissolveIcon } from "../icons/Icons.jsx";
import Spinner from "../ui/Spinner.jsx";
import MessageBubble from "./MessageBubble.jsx";
import SystemMessage from "./SystemMessage.jsx";

const GROUP_WINDOW_MS = 5 * 60_000;
const NEAR_BOTTOM_PX = 140;
const NEAR_TOP_PX = 240;
const WINDOW_INITIAL = 120;
const WINDOW_STEP = 100;

function startsGroup(prev, msg) {
  if (!prev || prev.type !== "user") return true;
  if (prev.userId !== msg.userId) return true;
  if (!sameDay(prev.createdAt, msg.createdAt)) return true;
  return new Date(msg.createdAt) - new Date(prev.createdAt) > GROUP_WINDOW_MS;
}

/**
 * Efficient rendering for long chats without a virtualization dependency:
 *  - only the newest `windowSize` messages are mounted; scrolling up mounts more (or loads older
 *    runtime messages from the server), preserving the scroll position;
 *  - each row uses `content-visibility: auto` so off-screen rows skip layout and paint;
 *  - MessageBubble is memoized, so a new message re-renders only what changed.
 */
const MessageList = forwardRef(function MessageList(
  {
    messages,
    meId,
    loading,
    hasMore,
    onLoadOlder,
    unreadFromId,
    onMarkUnread,
    ttlSeconds,
    bubbleProps,
    selectedIds,
    selectionMode,
    onRetry,
    onDiscard,
    membersById,
    nameOf,
  },
  ref,
) {
  const scrollRef = useRef(null);
  const atBottomRef = useRef(true);
  const lastCountRef = useRef(0);
  const lastIdRef = useRef(null);
  const anchorRef = useRef(null); // preserves scroll position when content is prepended
  const [windowSize, setWindowSize] = useState(WINDOW_INITIAL);
  const [atBottom, setAtBottom] = useState(true);
  const [unseen, setUnseen] = useState(0);
  const [highlightId, setHighlightId] = useState(null);
  const [loadingOlder, setLoadingOlder] = useState(false);

  const start = Math.max(0, messages.length - windowSize);
  const visible = start > 0 ? messages.slice(start) : messages;

  const scrollToBottom = useCallback((behavior = "auto") => {
    const el = scrollRef.current;
    if (el) el.scrollTo({ top: el.scrollHeight, behavior });
  }, []);

  const preserveAnchor = () => {
    const el = scrollRef.current;
    if (el) anchorRef.current = { height: el.scrollHeight, top: el.scrollTop };
  };

  /** Scrolls to a message (mounting it first if it is outside the window) and flashes it. */
  const jumpTo = useCallback(
    (id) => {
      const idx = messages.findIndex((m) => m.id === id);
      if (idx === -1) return false;
      if (idx < start) setWindowSize(messages.length - idx + 20);
      requestAnimationFrame(() =>
        requestAnimationFrame(() => {
          const node = scrollRef.current?.querySelector(`[data-message-id="${CSS.escape(id)}"]`);
          if (!node) return;
          node.scrollIntoView({ block: "center", behavior: "smooth" });
          node.focus({ preventScroll: true });
          setHighlightId(id);
          setTimeout(() => setHighlightId((h) => (h === id ? null : h)), 1600);
        }),
      );
      return true;
    },
    [messages, start],
  );

  useImperativeHandle(ref, () => ({ jumpTo, scrollToBottom }), [jumpTo, scrollToBottom]);

  const onScroll = async () => {
    const el = scrollRef.current;
    const bottom = el.scrollHeight - el.scrollTop - el.clientHeight < NEAR_BOTTOM_PX;
    atBottomRef.current = bottom;
    setAtBottom(bottom);
    if (bottom) setUnseen(0);

    if (el.scrollTop < NEAR_TOP_PX) {
      if (start > 0) {
        preserveAnchor();
        setWindowSize((w) => w + WINDOW_STEP);
      } else if (hasMore && !loadingOlder) {
        setLoadingOlder(true);
        preserveAnchor();
        await onLoadOlder();
        setWindowSize((w) => w + WINDOW_STEP);
        setLoadingOlder(false);
      }
    }
  };

  // Keep the viewport steady when older rows are mounted above it.
  useLayoutEffect(() => {
    const el = scrollRef.current;
    const anchor = anchorRef.current;
    if (!el || !anchor) return;
    anchorRef.current = null;
    el.scrollTop = anchor.top + (el.scrollHeight - anchor.height);
  }, [visible.length]);

  // Auto-scroll for new messages; count unseen ones and set the unread divider otherwise.
  useLayoutEffect(() => {
    const newest = messages[messages.length - 1];
    const appended = newest && newest.id !== lastIdRef.current && messages.length >= lastCountRef.current;
    const added = messages.length - lastCountRef.current;
    lastCountRef.current = messages.length;
    lastIdRef.current = newest?.id ?? null;
    if (!appended || added <= 0) return;
    const hidden = document.visibilityState === "hidden";
    if (newest.userId === meId && newest.type === "user") {
      scrollToBottom();
      setUnseen(0);
      return;
    }
    if (atBottomRef.current && !hidden) {
      scrollToBottom();
      return;
    }
    const firstNew = messages[messages.length - added];
    if (newest.type === "user") {
      setUnseen((n) => n + added);
      onMarkUnread?.(firstNew?.id ?? newest.id);
    }
  }, [messages, meId, scrollToBottom, onMarkUnread]);

  // Keep the latest message visible when the mobile keyboard opens or the window resizes.
  useEffect(() => {
    const vv = window.visualViewport;
    const onResize = () => atBottomRef.current && scrollToBottom();
    vv?.addEventListener("resize", onResize);
    window.addEventListener("resize", onResize);
    return () => {
      vv?.removeEventListener("resize", onResize);
      window.removeEventListener("resize", onResize);
    };
  }, [scrollToBottom]);

  // A new room snapshot starts at the bottom.
  useLayoutEffect(() => {
    if (!loading) scrollToBottom();
  }, [loading, scrollToBottom]);

  const userMessages = messages.some((m) => m.type === "user");

  return (
    <div className="relative min-h-0 flex-1">
      <div
        ref={scrollRef}
        onScroll={onScroll}
        className="h-full overflow-y-auto overscroll-contain px-2 pt-4 pb-2 scrollbar-thin sm:px-5"
        role="log"
        aria-label="Messages"
        aria-live="polite"
        aria-relevant="additions"
      >
        {loading ? (
          <div className="flex h-full items-center justify-center text-subtle">
            <Spinner />
          </div>
        ) : (
          <div className="mx-auto flex min-h-full max-w-3xl flex-col justify-end">
            {(start > 0 || hasMore) && (
              <div className="flex justify-center py-3 text-xs text-subtle">
                {loadingOlder ? <Spinner size={16} /> : "Scroll up for earlier messages"}
              </div>
            )}
            {!userMessages && (
              <div className="my-auto flex flex-col items-center px-4 py-10 text-center">
                <div className="mb-4 flex h-12 w-12 items-center justify-center rounded-2xl border border-line-strong bg-surface-2 text-accent">
                  <DissolveIcon size={22} />
                </div>
                <p className="font-medium">No messages yet</p>
                <p className="mt-1.5 max-w-xs text-sm leading-relaxed text-muted">
                  {ttlSeconds
                    ? "Messages here disappear after the room's lifetime, or sooner when everyone leaves or the server restarts."
                    : "Messages exist only while someone is in the room. When everyone leaves, the conversation is erased."}
                </p>
              </div>
            )}
            <ul className="pb-1">
              {visible.map((m, i) => {
                const prev = i === 0 ? messages[start - 1] : visible[i - 1];
                const next = visible[i + 1];
                const newDay = !prev || !sameDay(prev.createdAt, m.createdAt);
                return (
                  <FragmentRow key={m.id} divider={newDay ? dayLabel(m.createdAt) : null} unread={m.id === unreadFromId}>
                    {m.type === "system" ? (
                      <SystemMessage message={m} />
                    ) : (
                      <MessageBubble
                        message={m}
                        own={m.userId === meId}
                        meId={meId}
                        showAuthor={startsGroup(prev, m)}
                        showMeta={!next || startsGroup(m, next)}
                        authorName={nameOf(m.userId, m)}
                        member={membersById.get(m.userId)}
                        selected={selectedIds?.has(m.id)}
                        selectionMode={selectionMode}
                        highlighted={highlightId === m.id}
                        onRetry={onRetry}
                        onDiscard={onDiscard}
                        nameOf={nameOf}
                        {...bubbleProps}
                      />
                    )}
                  </FragmentRow>
                );
              })}
            </ul>
          </div>
        )}
      </div>

      {!atBottom && !loading && (
        <button
          type="button"
          onClick={() => scrollToBottom("smooth")}
          className="absolute right-4 bottom-3 inline-flex animate-pop-in items-center gap-1.5 rounded-full border border-line-strong bg-surface-2 px-3 py-2 text-xs font-medium text-fg shadow-pop hover:bg-surface-3 sm:right-6"
          aria-label={unseen > 0 ? `Jump to latest, ${unseen} new` : "Jump to latest"}
        >
          <ArrowDownIcon size={14} />
          {unseen > 0 ? `${unseen} new` : "Latest"}
        </button>
      )}
    </div>
  );
});

function FragmentRow({ divider, unread, children }) {
  return (
    <>
      {divider && (
        <li className="my-3 flex items-center gap-3 text-[11px] font-medium text-subtle" role="separator" aria-label={divider}>
          <span className="h-px flex-1 bg-line" />
          {divider}
          <span className="h-px flex-1 bg-line" />
        </li>
      )}
      {unread && (
        <li className="my-2 flex items-center gap-3 text-[11px] font-semibold text-accent" role="separator" aria-label="New messages">
          <span className="h-px flex-1 bg-accent/50" />
          New messages
          <span className="h-px flex-1 bg-accent/50" />
        </li>
      )}
      {children}
    </>
  );
}

export default MessageList;
