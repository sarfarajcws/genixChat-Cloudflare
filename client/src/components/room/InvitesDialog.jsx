import { useCallback, useEffect, useState } from "react";
import { roomsApi } from "../../api/rooms.js";
import { useToast } from "../../context/ToastContext.jsx";
import { useSocketEvent } from "../../hooks/useSocketEvent.js";
import { INVITE_EXPIRY_OPTIONS, INVITE_USE_OPTIONS } from "../../lib/constants.js";
import { S2C } from "../../lib/socketEvents.js";
import { errorMessage } from "../../utils/errors.js";
import { formatFull, relativeTime } from "../../utils/format.js";
import { CheckIcon, CopyIcon, LinkIcon, ShareIcon } from "../icons/Icons.jsx";
import Button from "../ui/Button.jsx";
import Modal from "../ui/Modal.jsx";
import Segmented from "../ui/Segmented.jsx";
import Spinner from "../ui/Spinner.jsx";

const STATUS = {
  active: { label: "Active", tone: "bg-online/10 text-online" },
  expired: { label: "Expired", tone: "bg-surface-3 text-subtle" },
  used_up: { label: "Used up", tone: "bg-surface-3 text-subtle" },
  revoked: { label: "Revoked", tone: "bg-danger/10 text-danger" },
};

/**
 * The invite token goes in the URL fragment (#…), which browsers never send to any server,
 * so it can't end up in hosting access logs. It's shown once; Genix stores only its hash.
 */
const inviteUrl = (token) => `${window.location.origin}/invite#${token}`;

function NewInvite({ link, onDone }) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(link);
      setCopied(true);
      setTimeout(() => setCopied(false), 1600);
    } catch {
      /* select the text manually */
    }
  };
  const share = () => navigator.share?.({ title: "Join my Genix room", url: link }).catch(() => {});
  return (
    <div className="space-y-3">
      <div className="rounded-2xl border border-accent/30 bg-accent/5 p-4">
        <p className="mb-2 text-xs font-medium text-accent">Your invite link</p>
        <input
          readOnly
          value={link}
          onFocus={(e) => e.target.select()}
          className="w-full truncate rounded-lg border border-line-strong bg-surface px-3 py-2 font-mono text-xs text-fg focus:outline-none"
          aria-label="Invite link"
        />
        <div className="mt-3 flex gap-2">
          <Button size="sm" onClick={copy}>
            {copied ? <CheckIcon size={15} /> : <CopyIcon size={15} />}
            {copied ? "Copied" : "Copy link"}
          </Button>
          {typeof navigator.share === "function" && (
            <Button size="sm" variant="secondary" onClick={share}>
              <ShareIcon size={15} />
              Share
            </Button>
          )}
        </div>
      </div>
      <p className="text-xs leading-relaxed text-muted">
        Copy it now — for your security this link can't be shown again. Anyone with it can join (unless banned or the room is full) until it expires, runs out of uses or you revoke it.
      </p>
      <Button variant="secondary" className="w-full" onClick={onDone}>
        Done
      </Button>
    </div>
  );
}

export default function InvitesDialog({ open, room, onClose }) {
  const toast = useToast();
  const [invites, setInvites] = useState([]);
  const [status, setStatus] = useState("loading");
  const [maxUses, setMaxUses] = useState(null);
  const [expiresIn, setExpiresIn] = useState(86_400);
  const [creating, setCreating] = useState(false);
  const [created, setCreated] = useState(null);
  const [revoking, setRevoking] = useState(null);

  const load = useCallback(async () => {
    if (!room) return;
    try {
      const { invites } = await roomsApi.invites(room.code);
      setInvites(invites);
      setStatus("ready");
    } catch {
      setStatus("error");
    }
  }, [room]);

  useEffect(() => {
    if (open) {
      setCreated(null);
      setStatus("loading");
      load();
    }
  }, [open, load]);

  useSocketEvent(S2C.INVITES_CHANGED, (p) => open && p.code === room?.code && load());

  const create = async () => {
    setCreating(true);
    try {
      const { token } = await roomsApi.createInvite(room.code, { maxUses, expiresInSeconds: expiresIn });
      setCreated(inviteUrl(token));
      load();
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setCreating(false);
    }
  };

  const revoke = async (invite) => {
    setRevoking(invite.id);
    try {
      await roomsApi.revokeInvite(room.code, invite.id);
      setInvites((list) => list.map((i) => (i.id === invite.id ? { ...i, status: "revoked", revokedAt: new Date().toISOString() } : i)));
      toast.success("Invite revoked. The link no longer works.");
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setRevoking(null);
    }
  };

  if (!open || !room) return null;
  const active = invites.filter((i) => i.status === "active");
  const inactive = invites.filter((i) => i.status !== "active").slice(0, 10);

  return (
    <Modal open onClose={onClose} title="Invite people" description={room.inviteOnly ? "This room is invite-only: links are the only way in." : "Invite links work alongside the Room ID and password."} size="lg">
      {created ? (
        <NewInvite link={created} onDone={() => setCreated(null)} />
      ) : (
        <div className="space-y-5">
          <Segmented label="Uses" value={maxUses} onChange={setMaxUses} options={INVITE_USE_OPTIONS} />
          <Segmented label="Expires after" value={expiresIn} onChange={setExpiresIn} options={INVITE_EXPIRY_OPTIONS} />
          <Button className="w-full" size="lg" onClick={create} loading={creating}>
            <LinkIcon size={17} />
            Create invite link
          </Button>

          <section aria-label="Invite links">
            <h3 className="mb-2 text-sm font-medium">Active links</h3>
            {status === "loading" && (
              <div className="flex justify-center py-6 text-subtle">
                <Spinner size={18} />
              </div>
            )}
            {status === "error" && <p className="text-sm text-danger">Couldn't load invites.</p>}
            {status === "ready" && active.length === 0 && <p className="rounded-xl border border-dashed border-line-strong px-4 py-5 text-center text-sm text-muted">No active invite links.</p>}
            <ul className="space-y-2">
              {[...active, ...inactive].map((invite) => (
                <li key={invite.id} className="flex items-center gap-3 rounded-xl border border-line bg-surface-2/40 px-3 py-2.5">
                  <LinkIcon size={16} className="shrink-0 text-subtle" />
                  <div className="min-w-0 flex-1 text-xs">
                    <p className="flex items-center gap-2">
                      <span className={`rounded-full px-2 py-0.5 text-[11px] font-medium ${STATUS[invite.status].tone}`}>{STATUS[invite.status].label}</span>
                      <span className="text-muted tabular">
                        {invite.maxUses === null ? `${invite.useCount} used` : `${invite.useCount}/${invite.maxUses} used`}
                      </span>
                    </p>
                    <p className="mt-1 text-subtle" title={invite.expiresAt ? formatFull(invite.expiresAt) : undefined}>
                      Created {relativeTime(invite.createdAt)}
                      {invite.expiresAt ? ` · expires ${formatFull(invite.expiresAt)}` : " · never expires"}
                    </p>
                  </div>
                  {invite.status === "active" && (
                    <Button size="sm" variant="danger-ghost" loading={revoking === invite.id} onClick={() => revoke(invite)}>
                      Revoke
                    </Button>
                  )}
                </li>
              ))}
            </ul>
          </section>
        </div>
      )}
    </Modal>
  );
}
