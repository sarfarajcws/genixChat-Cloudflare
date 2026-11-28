import { memo } from "react";
import { useLongPress } from "../../hooks/useLongPress.js";
import { QUICK_REACTIONS } from "../../lib/constants.js";
import { formatFull, formatTime } from "../../utils/format.js";
import { extractLinks, linkPreview } from "../../utils/links.js";
import { linkify } from "../../utils/linkify.jsx";
import { LinkIcon, MoreIcon, ReplyIcon, SmileIcon, TimerIcon } from "../icons/Icons.jsx";
import Avatar from "../ui/Avatar.jsx";

function ReplyQuote({ replyTo, own, nameOf, onJump }) {
  if (replyTo.unavailable) {
    return (
      <div className={`mb-1.5 rounded-lg border-l-2 px-2.5 py-1.5 text-xs italic ${own ? "border-white/40 bg-white/10 text-white/75" : "border-line-strong bg-surface-3/60 text-subtle"}`}>
        {replyTo.reason === "deleted" ? "Original message deleted" : "Original message expired"}
      </div>
    );
  }
  return (
    <button
      type="button"
      onClick={(e) => {
        e.stopPropagation();
        onJump(replyTo.id);
      }}
      className={`mb-1.5 block w-full rounded-lg border-l-2 px-2.5 py-1.5 text-left text-xs transition-colors ${
        own ? "border-white/60 bg-white/10 hover:bg-white/15" : "border-accent/70 bg-surface-3/60 hover:bg-surface-3"
      }`}
    >
      <span className={`block font-medium ${own ? "text-white" : "text-accent"}`}>{nameOf(replyTo.userId, replyTo)}</span>
      <span className={`line-clamp-2 break-words ${own ? "text-white/80" : "text-muted"}`}>{replyTo.excerpt}</span>
    </button>
  );
}

function LinkChips({ text, own }) {
  const links = extractLinks(text);
  if (!links.length) return null;
  return (
    <div className="mt-1.5 flex flex-col gap-1">
      {links.map((href) => {
        const p = linkPreview(href);
        if (!p) return null;
        return (
          <a
            key={href}
            href={href}
            target="_blank"
            rel="noopener noreferrer nofollow"
            className={`flex min-w-0 items-center gap-2 rounded-lg border px-2.5 py-1.5 text-xs transition-colors ${
              own ? "border-white/20 bg-white/10 text-white hover:bg-white/15" : "border-line bg-surface-3/50 text-fg hover:bg-surface-3"
            }`}
            title={href}
          >
            <LinkIcon size={14} className="shrink-0 opacity-70" />
            <span className="min-w-0 truncate">
              <span className="font-medium">{p.host}</span>
              {p.path && <span className="opacity-70">{p.path}</span>}
            </span>
            {!p.secure && <span className="shrink-0 rounded bg-warn/20 px-1 text-[10px] text-warn">http</span>}
          </a>
        );
      })}
    </div>
  );
}

function Reactions({ reactions, meId, own, nameOf, onToggle }) {
  if (!reactions?.length) return null;
  return (
    <div className={`mt-1 flex flex-wrap gap-1 ${own ? "justify-end" : ""}`}>
      {reactions.map(({ emoji, userIds }) => {
        const mine = userIds.includes(meId);
        const names = userIds.slice(0, 8).map((id) => nameOf(id)).join(", ") + (userIds.length > 8 ? ` and ${userIds.length - 8} more` : "");
        return (
          <button
            key={emoji}
            type="button"
            onClick={() => onToggle(emoji)}
            aria-pressed={mine}
            aria-label={`${emoji} ${userIds.length}, ${mine ? "remove your reaction" : "react"}`}
            title={names}
            className={`inline-flex h-7 items-center gap-1 rounded-full border px-2 text-sm transition-colors ${
              mine ? "border-accent/60 bg-accent/15 text-fg" : "border-line bg-surface-2 text-muted hover:border-line-strong"
            }`}
          >
            <span>{emoji}</span>
            <span className="text-xs tabular">{userIds.length}</span>
          </button>
        );
      })}
    </div>
  );
}

/**
 * One chat message. Actions: hover toolbar (desktop), right-click / context-menu key,
 * long-press (touch), and keyboard shortcuts while focused (R reply, E edit, Del delete).
 */
function MessageBubble({
  message,
  own,
  showAuthor,
  showMeta = true,
  authorName,
  member,
  meId,
  canModerate,
  selected,
  selectionMode,
  highlighted,
  nameOf,
  onAction,
  onRetry,
  onDiscard,
}) {
  const time = formatTime(message.createdAt);
  const interactive = !message.pending && !message.failed;
  const longPress = useLongPress((e) => interactive && onAction("sheet", message, e));

  const onContextMenu = (e) => {
    if (!interactive || selectionMode) return;
    e.preventDefault();
    onAction("menu", message, { x: e.clientX, y: e.clientY });
  };

  const onKeyDown = (e) => {
    if (!interactive || e.target !== e.currentTarget) return;
    const key = e.key.toLowerCase();
    if (key === "r") onAction("reply", message);
    else if (key === "e" && own) onAction("edit", message);
    else if ((key === "delete" || key === "backspace") && (own || canModerate)) onAction("delete", message);
    else if (key === "c" && !e.metaKey && !e.ctrlKey) onAction("copy", message);
    else if (key === "enter" && selectionMode) onAction("select", message);
    else if (key === "contextmenu" || (e.shiftKey && key === "f10")) {
      const r = e.currentTarget.getBoundingClientRect();
      onAction("menu", message, { x: r.left + 40, y: r.top + 20 });
    } else return;
    e.preventDefault();
  };

  return (
    <li
      data-message-id={message.id}
      tabIndex={interactive ? 0 : -1}
      aria-label={`${authorName}, ${time}${message.editedAt ? ", edited" : ""}: ${message.text}`}
      aria-selected={selectionMode ? Boolean(selected) : undefined}
      onContextMenu={onContextMenu}
      onKeyDown={onKeyDown}
      onClick={selectionMode && interactive ? () => onAction("select", message) : undefined}
      {...longPress}
      className={`msg-item group relative flex gap-2.5 rounded-xl px-1 focus:outline-none focus-visible:bg-surface-2/60 ${own ? "justify-end" : "justify-start"} ${
        showAuthor ? "mt-3" : "mt-0.5"
      } ${selected ? "bg-accent/10" : ""} ${highlighted ? "msg-flash" : ""} ${selectionMode ? "cursor-pointer" : ""}`}
    >
      {!own && (
        <div className="w-8 shrink-0 pt-0.5">
          {showAuthor && <Avatar name={authorName} userId={message.userId} avatar={member?.avatar} size={32} />}
        </div>
      )}
      <div className={`relative flex max-w-[82%] min-w-0 flex-col sm:max-w-[66%] ${own ? "items-end" : "items-start"}`}>
        {showAuthor && !own && (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onAction("profile", message);
            }}
            className="mb-1 ml-1 text-xs font-medium text-muted hover:text-fg"
          >
            {authorName}
          </button>
        )}
        <div
          title={showMeta ? undefined : formatFull(message.createdAt)}
          className={`min-w-0 max-w-full rounded-2xl px-3.5 py-2 text-[15px] leading-relaxed break-words whitespace-pre-wrap [overflow-wrap:anywhere] ${
            own
              ? `bg-primary text-white ${showAuthor ? "rounded-tr-md" : ""} ${message.pending ? "opacity-70" : ""} ${message.failed ? "bg-danger/80" : ""}`
              : `border border-line bg-surface-2 text-fg ${showAuthor ? "rounded-tl-md" : ""}`
          }`}
        >
          {message.replyTo && <ReplyQuote replyTo={message.replyTo} own={own} nameOf={nameOf} onJump={(id) => onAction("jump", { id })} />}
          {linkify(message.text, own ? "underline decoration-white/50 underline-offset-2 hover:decoration-white" : "text-accent underline decoration-accent/40 underline-offset-2 hover:decoration-accent")}
          <LinkChips text={message.text} own={own} />
        </div>

        <Reactions reactions={message.reactions} meId={meId} own={own} nameOf={nameOf} onToggle={(emoji) => onAction("react", message, emoji)} />

        {(showMeta || message.pending || message.failed || message.editedAt) && (
          <div className="mt-1 flex items-center gap-1.5 px-1 text-[11px] text-subtle tabular">
            {message.failed ? (
              <span className="flex items-center gap-2 text-danger">
                Not sent{message.error ? `: ${message.error}` : ""}
                <button type="button" onClick={() => onRetry(message)} className="font-medium text-fg underline underline-offset-2">
                  Retry
                </button>
                <button type="button" onClick={() => onDiscard(message.id)} className="text-subtle underline underline-offset-2 hover:text-fg">
                  Discard
                </button>
              </span>
            ) : (
              <>
                <time dateTime={message.createdAt} title={formatFull(message.createdAt)}>
                  {message.pending ? "Sending…" : time}
                </time>
                {message.editedAt && <span title={`Edited ${formatFull(message.editedAt)}`}>· edited</span>}
                {message.expiresAt && (
                  <span className="inline-flex items-center" title={`Disappears by ${formatFull(message.expiresAt)} (sooner if everyone leaves or the server restarts)`}>
                    <TimerIcon size={12} />
                    <span className="sr-only">Disappears by {formatTime(message.expiresAt)}</span>
                  </span>
                )}
              </>
            )}
          </div>
        )}
        {interactive && !selectionMode && (
          <div
            className={`pointer-events-none absolute top-0 z-10 hidden items-center gap-0.5 rounded-xl border border-line-strong bg-surface-2 p-0.5 opacity-0 shadow-pop transition-opacity group-hover:pointer-events-auto group-hover:opacity-100 group-focus-within:pointer-events-auto group-focus-within:opacity-100 [@media(hover:hover)]:flex ${
              own ? "right-full mr-1.5" : "left-full ml-1.5"
            } ${showAuthor && !own ? "mt-5" : ""}`}
          >
            {QUICK_REACTIONS.slice(0, 3).map((emoji) => (
              <button
                key={emoji}
                type="button"
                onClick={() => onAction("react", message, emoji)}
                className="inline-flex h-7 w-7 items-center justify-center rounded-lg text-[15px] hover:bg-surface-3"
                aria-label={`React ${emoji}`}
              >
                {emoji}
              </button>
            ))}
            <button type="button" onClick={(e) => onAction("picker", message, e)} className="inline-flex h-7 w-7 items-center justify-center rounded-lg text-muted hover:bg-surface-3 hover:text-fg" aria-label="More reactions">
              <SmileIcon size={16} />
            </button>
            <button type="button" onClick={() => onAction("reply", message)} className="inline-flex h-7 w-7 items-center justify-center rounded-lg text-muted hover:bg-surface-3 hover:text-fg" aria-label="Reply">
              <ReplyIcon size={16} />
            </button>
            <button
              type="button"
              onClick={(e) => {
                const r = e.currentTarget.getBoundingClientRect();
                onAction("menu", message, { x: r.left, y: r.bottom + 4 });
              }}
              className="inline-flex h-7 w-7 items-center justify-center rounded-lg text-muted hover:bg-surface-3 hover:text-fg"
              aria-label="More actions"
            >
              <MoreIcon size={16} />
            </button>
          </div>
        )}
      </div>
    </li>
  );
}

export default memo(MessageBubble);
