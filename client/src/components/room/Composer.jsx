import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from "react";
import { LIMITS } from "../../lib/constants.js";
import { useMediaQuery } from "../../hooks/useMediaQuery.js";
import { CheckIcon, EditIcon, ReplyIcon, SendIcon, XIcon } from "../icons/Icons.jsx";

const MAX_HEIGHT = 160;

/**
 * Message composer with reply and edit modes.
 * Keyboard: Enter sends (hardware keyboards), Shift+Enter newline, Esc cancels reply/edit,
 * ArrowUp in an empty composer edits your last message.
 * Drafts are kept only in component state — never saved to browser storage.
 */
const Composer = forwardRef(function Composer(
  { disabled, onSend, onKeystroke, onStopTyping, replyTo, replyName, onCancelReply, editing, onSubmitEdit, onCancelEdit, onEditLast, placeholder },
  ref,
) {
  const [text, setText] = useState("");
  const inputRef = useRef(null);
  const draftRef = useRef(""); // the unsent draft while editing another message
  // Touch keyboards: Enter inserts a newline, the button sends. Hardware keyboards: Enter sends.
  const coarsePointer = useMediaQuery("(pointer: coarse)");

  useImperativeHandle(ref, () => ({ focus: () => inputRef.current?.focus() }), []);

  useEffect(() => {
    const el = inputRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, MAX_HEIGHT)}px`;
  }, [text]);

  // Entering edit mode loads the message text; leaving restores the draft.
  const editingId = editing?.id;
  useEffect(() => {
    if (editingId) {
      draftRef.current = text;
      setText(editing.text);
      requestAnimationFrame(() => {
        const el = inputRef.current;
        el?.focus();
        el?.setSelectionRange(el.value.length, el.value.length);
      });
    } else {
      setText(draftRef.current);
      draftRef.current = "";
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editingId]);

  useEffect(() => {
    if (replyTo) inputRef.current?.focus();
  }, [replyTo]);

  const trimmed = text.trim();
  const tooLong = text.length > LIMITS.MESSAGE_MAX_LENGTH;
  const canSend = !disabled && trimmed.length > 0 && !tooLong;

  const submit = () => {
    if (!canSend) return;
    if (editing) {
      onSubmitEdit(trimmed);
    } else {
      onSend(trimmed);
      onStopTyping();
      setText("");
    }
    inputRef.current?.focus();
  };

  const onKeyDown = (e) => {
    if (e.nativeEvent.isComposing) return;
    if (e.key === "Enter" && !e.shiftKey && !coarsePointer) {
      e.preventDefault();
      submit();
    } else if (e.key === "Escape") {
      if (editing) {
        e.preventDefault();
        onCancelEdit();
      } else if (replyTo) {
        e.preventDefault();
        onCancelReply();
      }
    } else if (e.key === "ArrowUp" && !text && !editing) {
      if (onEditLast?.()) e.preventDefault();
    }
  };

  const remaining = LIMITS.MESSAGE_MAX_LENGTH - text.length;

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        submit();
      }}
      className="shrink-0 border-t border-line bg-bg px-2 pt-2 pb-safe sm:px-5 sm:pt-3"
    >
      {(replyTo || editing) && (
        <div className="mx-auto mb-2 flex max-w-3xl items-center gap-2 rounded-xl border border-line bg-surface px-3 py-2 text-sm">
          <span className="text-accent">{editing ? <EditIcon size={16} /> : <ReplyIcon size={16} />}</span>
          <div className="min-w-0 flex-1">
            <p className="text-xs font-medium text-accent">{editing ? "Editing message" : `Replying to ${replyName}`}</p>
            {!editing && <p className="truncate text-xs text-muted">{replyTo.text}</p>}
          </div>
          <button
            type="button"
            onClick={editing ? onCancelEdit : onCancelReply}
            className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-muted hover:bg-surface-2 hover:text-fg"
            aria-label={editing ? "Cancel editing" : "Cancel reply"}
          >
            <XIcon size={16} />
          </button>
        </div>
      )}
      <div className="mx-auto flex max-w-3xl items-end gap-2">
        <div
          className={`flex min-h-12 flex-1 items-center rounded-2xl border bg-surface px-4 py-2 transition-colors focus-within:border-accent ${
            tooLong ? "border-danger/70" : "border-line-strong"
          }`}
        >
          <label htmlFor="composer" className="sr-only">
            {editing ? "Edit message" : "Message"}
          </label>
          <textarea
            id="composer"
            ref={inputRef}
            rows={1}
            value={text}
            disabled={disabled}
            onChange={(e) => {
              setText(e.target.value);
              if (editing) return;
              if (e.target.value.trim()) onKeystroke();
              else onStopTyping();
            }}
            onKeyDown={onKeyDown}
            onBlur={onStopTyping}
            placeholder={disabled ? "Waiting for connection…" : placeholder ?? "Write a message"}
            enterKeyHint={coarsePointer ? "enter" : "send"}
            autoComplete="off"
            className="max-h-40 w-full resize-none bg-transparent text-[16px] leading-6 text-fg placeholder:text-subtle focus:outline-none disabled:cursor-not-allowed sm:text-[15px]"
          />
        </div>
        <button
          type="submit"
          disabled={!canSend}
          aria-label={editing ? "Save edit" : "Send message"}
          className="inline-flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-primary text-white transition-colors hover:bg-primary-hover disabled:bg-surface-2 disabled:text-subtle"
        >
          {editing ? <CheckIcon size={20} strokeWidth={2} /> : <SendIcon size={20} strokeWidth={2} />}
        </button>
      </div>
      <div className="mx-auto flex h-5 max-w-3xl items-center justify-between px-1 text-[11px] text-subtle">
        <span className="hidden truncate sm:inline">
          {coarsePointer ? "" : editing ? "Enter to save · Esc to cancel" : "Enter to send · Shift + Enter for a new line · ↑ to edit your last message"}
        </span>
        {remaining < 200 && <span className={`tabular ${remaining < 0 ? "text-danger" : ""}`}>{remaining}</span>}
      </div>
    </form>
  );
});

export default Composer;
