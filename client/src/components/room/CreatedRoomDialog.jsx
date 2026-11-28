import { useState } from "react";
import { CheckIcon, CopyIcon, LockIcon } from "../icons/Icons.jsx";
import Button from "../ui/Button.jsx";
import CodeTiles from "../ui/CodeTiles.jsx";
import Modal from "../ui/Modal.jsx";

function CopyButton({ value, label }) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
      setTimeout(() => setCopied(false), 1600);
    } catch {
      /* clipboard unavailable: user can still read the digits */
    }
  };
  return (
    <button
      type="button"
      onClick={copy}
      aria-label={copied ? `${label} copied` : `Copy ${label}`}
      className="inline-flex h-9 items-center gap-1.5 rounded-lg px-2.5 text-sm text-muted transition-colors hover:bg-surface-3 hover:text-fg"
    >
      {copied ? <CheckIcon size={16} className="text-online" /> : <CopyIcon size={16} />}
      <span className="hidden sm:inline">{copied ? "Copied" : "Copy"}</span>
    </button>
  );
}

/** Shown once, right after creating a room. The password can't be viewed again later. */
export default function CreatedRoomDialog({ created, onClose, onInvite }) {
  const [revealed, setRevealed] = useState(false);
  if (!created) return null;
  if (!created.password) {
    return (
      <Modal open onClose={onClose} title="Your room is ready" description="This room is invite-only. Create an invite link to bring people in.">
        <p className="flex items-start gap-2 text-sm leading-relaxed text-muted">
          <LockIcon size={16} className="mt-0.5 shrink-0 text-accent" />
          Invite links can be one-time or reusable, can expire, and can be revoked at any time.
        </p>
        <div className="mt-5 grid gap-2 sm:grid-cols-2">
          <Button variant="secondary" size="lg" onClick={onClose}>
            Enter room
          </Button>
          <Button size="lg" onClick={() => { onClose(); onInvite?.(); }} data-autofocus>
            Create invite link
          </Button>
        </div>
      </Modal>
    );
  }
  return (
    <Modal open onClose={onClose} title="Your room is ready" description="Share these with the people you want to invite — or create an invite link from the room.">
      <div className="space-y-3">
        <div className="flex items-center justify-between gap-3 rounded-2xl border border-line bg-surface-2/50 p-4">
          <div>
            <p className="mb-2 text-xs text-subtle">Room ID</p>
            <CodeTiles code={created.code} size="md" label={`Room ID ${created.code}`} />
          </div>
          <CopyButton value={created.code} label="Room ID" />
        </div>
        <div className="flex items-center justify-between gap-3 rounded-2xl border border-line bg-surface-2/50 p-4">
          <div>
            <p className="mb-2 flex items-center gap-2 text-xs text-subtle">
              Password
              <button type="button" onClick={() => setRevealed((v) => !v)} className="text-accent hover:underline">
                {revealed ? "Hide" : "Show"}
              </button>
            </p>
            <CodeTiles code={created.password} size="md" masked={!revealed} label={revealed ? `Password ${created.password}` : "Password hidden"} />
          </div>
          <CopyButton value={created.password} label="password" />
        </div>
        <p className="flex items-start gap-2 pt-1 text-xs leading-relaxed text-muted">
          <LockIcon size={14} className="mt-0.5 shrink-0 text-accent" />
          The password is stored encrypted and can't be shown again. Save it somewhere safe before closing.
        </p>
      </div>
      <Button size="lg" className="mt-5 w-full" onClick={onClose} data-autofocus>
        Enter room
      </Button>
    </Modal>
  );
}
