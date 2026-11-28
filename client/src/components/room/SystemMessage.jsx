import { memo } from "react";
import { formatFull, formatTime } from "../../utils/format.js";

const DOT = {
  join: "bg-online",
  online: "bg-online",
  offline: "bg-subtle",
  leave: "bg-subtle",
  kick: "bg-warn",
  ban: "bg-danger",
  unban: "bg-accent",
  clear: "bg-accent",
  settings: "bg-accent",
};

function SystemMessage({ message }) {
  return (
    <li className="msg-item flex justify-center py-1.5">
      <span className="inline-flex max-w-full items-center gap-2 rounded-full border border-line bg-surface px-3 py-1 text-xs text-muted">
        <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${DOT[message.event] ?? "bg-subtle"}`} aria-hidden="true" />
        <span className="truncate">{message.text}</span>
        <time dateTime={message.createdAt} title={formatFull(message.createdAt)} className="shrink-0 text-subtle tabular">
          {formatTime(message.createdAt)}
        </time>
      </span>
    </li>
  );
}

export default memo(SystemMessage);
