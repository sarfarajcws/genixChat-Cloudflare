import { useEffect, useRef, useState } from "react";
import { LIMITS } from "../../lib/constants.js";
import { errorMessage } from "../../utils/errors.js";
import { formatFull, formatTime } from "../../utils/format.js";
import { SearchIcon, XIcon } from "../icons/Icons.jsx";
import IconButton from "../ui/IconButton.jsx";
import Spinner from "../ui/Spinner.jsx";

function Highlight({ text, query }) {
  const idx = text.toLocaleLowerCase().indexOf(query.toLocaleLowerCase());
  if (!query || idx === -1) return text;
  const start = Math.max(0, idx - 40);
  const pre = (start > 0 ? "…" : "") + text.slice(start, idx);
  return (
    <>
      {pre}
      <mark className="rounded bg-accent/25 px-0.5 text-fg">{text.slice(idx, idx + query.length)}</mark>
      {text.slice(idx + query.length)}
    </>
  );
}

/**
 * Searches ONLY messages currently held in server memory. Expired, deleted or destroyed
 * messages are gone and can't be found. Results live only in this component's state.
 */
export default function SearchPanel({ search, onJump, onClose, nameOf }) {
  const [query, setQuery] = useState("");
  const [state, setState] = useState({ status: "idle", results: [], error: null });
  const inputRef = useRef(null);
  const seq = useRef(0);

  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  useEffect(() => {
    const q = query.trim();
    if (!q) {
      setState({ status: "idle", results: [], error: null });
      return undefined;
    }
    const id = ++seq.current;
    setState((s) => ({ ...s, status: "loading" }));
    const t = setTimeout(async () => {
      const reply = await search(q);
      if (id !== seq.current) return;
      setState(reply.ok ? { status: "ready", results: reply.results, error: null } : { status: "error", results: [], error: errorMessage(reply.error) });
    }, 250);
    return () => clearTimeout(t);
  }, [query, search]);

  return (
    <div className="flex h-full flex-col">
      <div className="flex items-center gap-2 border-b border-line px-3 py-3">
        <label className="flex min-w-0 flex-1 items-center gap-2 rounded-xl border border-line-strong bg-surface px-3 focus-within:border-accent">
          <SearchIcon size={16} className="shrink-0 text-subtle" />
          <span className="sr-only">Search messages</span>
          <input
            ref={inputRef}
            value={query}
            onChange={(e) => setQuery(e.target.value.slice(0, LIMITS.SEARCH_QUERY_MAX))}
            onKeyDown={(e) => e.key === "Escape" && onClose()}
            placeholder="Search this conversation"
            className="h-10 min-w-0 flex-1 bg-transparent text-[15px] text-fg placeholder:text-subtle focus:outline-none"
            type="search"
            enterKeyHint="search"
            autoComplete="off"
          />
        </label>
        <IconButton label="Close search" onClick={onClose}>
          <XIcon size={18} />
        </IconButton>
      </div>
      <p className="border-b border-line px-4 py-2 text-xs leading-relaxed text-subtle">
        Only messages still in memory can be found. Expired or deleted messages are gone for good.
      </p>
      <div className="min-h-0 flex-1 overflow-y-auto scrollbar-thin" aria-live="polite">
        {state.status === "loading" && (
          <div className="flex justify-center py-8 text-subtle">
            <Spinner size={18} />
          </div>
        )}
        {state.status === "error" && <p className="px-4 py-6 text-center text-sm text-danger">{state.error}</p>}
        {state.status === "ready" && state.results.length === 0 && (
          <p className="px-4 py-8 text-center text-sm text-muted">No messages match “{query.trim()}”.</p>
        )}
        {state.status === "ready" && state.results.length > 0 && (
          <ul className="p-2">
            <li className="px-2 pb-1 text-xs text-subtle">
              {state.results.length} result{state.results.length === 1 ? "" : "s"}
            </li>
            {state.results.map((m) => (
              <li key={m.id}>
                <button
                  type="button"
                  onClick={() => onJump(m.id)}
                  className="w-full rounded-xl px-3 py-2.5 text-left transition-colors hover:bg-surface-2 focus:bg-surface-2 focus:outline-none"
                >
                  <span className="flex items-center justify-between gap-2 text-xs">
                    <span className="truncate font-medium text-fg">{nameOf(m.userId, m)}</span>
                    <time dateTime={m.createdAt} title={formatFull(m.createdAt)} className="shrink-0 text-subtle tabular">
                      {formatTime(m.createdAt)}
                    </time>
                  </span>
                  <span className="mt-0.5 line-clamp-2 text-sm break-words text-muted">
                    <Highlight text={m.text} query={query.trim()} />
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
