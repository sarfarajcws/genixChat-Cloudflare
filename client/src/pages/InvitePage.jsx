import { useEffect, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { invitesApi } from "../api/invites.js";
import { AlertIcon, BanIcon, LinkIcon, TimerIcon, UsersIcon } from "../components/icons/Icons.jsx";
import AppHeader from "../components/layout/AppHeader.jsx";
import Button from "../components/ui/Button.jsx";
import EmptyState from "../components/ui/EmptyState.jsx";
import Spinner from "../components/ui/Spinner.jsx";
import { errorMessage } from "../utils/errors.js";
import { formatFull, ttlLabel } from "../utils/format.js";

const TOKEN_RE = /^[A-Za-z0-9_-]{43}$/;

/**
 * /invite#<token>. The token lives in the URL fragment, which browsers never send to servers,
 * and is removed from the address bar as soon as it's read. It's sent to the API only in a
 * JSON body.
 */
export default function InvitePage() {
  const location = useLocation();
  const navigate = useNavigate();
  const [token] = useState(() => location.hash.replace(/^#/, ""));
  const [state, setState] = useState({ status: "loading" });
  const [joining, setJoining] = useState(false);

  useEffect(() => {
    // Strip the token from the visible URL / history entry.
    if (window.location.hash) window.history.replaceState(null, "", window.location.pathname);
    if (!TOKEN_RE.test(token)) {
      setState({ status: "error", error: { code: "INVITE_INVALID" } });
      return;
    }
    invitesApi
      .preview(token)
      .then((preview) => setState({ status: "ready", preview }))
      .catch((error) => setState({ status: "error", error }));
  }, [token]);

  const accept = async () => {
    setJoining(true);
    try {
      const { room } = await invitesApi.accept(token);
      navigate(`/r/${room.code}`, { replace: true });
    } catch (error) {
      setState({ status: "error", error });
      setJoining(false);
    }
  };

  let body;
  if (state.status === "loading") {
    body = (
      <div className="flex justify-center py-24 text-subtle">
        <Spinner />
      </div>
    );
  } else if (state.status === "error") {
    const code = state.error?.code;
    body = (
      <EmptyState
        className="py-20"
        icon={code === "BANNED" ? <BanIcon size={22} /> : code === "ROOM_FULL" ? <UsersIcon size={22} /> : <AlertIcon size={22} />}
        title={code === "ROOM_FULL" ? "This room is full" : code === "BANNED" ? "You can't join this room" : "This invite can't be used"}
        action={<Button onClick={() => navigate("/", { replace: true })}>Go to your rooms</Button>}
      >
        {errorMessage(state.error)}
      </EmptyState>
    );
  } else {
    const { room, alreadyMember, banned, invite } = state.preview;
    body = (
      <div className="mx-auto max-w-md rounded-3xl border border-line bg-surface p-6 text-center">
        <span className="mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-2xl border border-line-strong bg-surface-2 text-accent">
          <LinkIcon size={22} />
        </span>
        <p className="text-sm text-muted">You're invited to</p>
        <h1 className="mt-1 text-2xl font-semibold tracking-tight break-words">{room.name}</h1>
        <div className="mt-4 flex flex-wrap justify-center gap-2 text-xs text-muted">
          <span className="inline-flex items-center gap-1 rounded-full bg-surface-2 px-2.5 py-1">
            <UsersIcon size={13} />
            {room.memberCount} / {room.maxUsers} members
          </span>
          <span className="inline-flex items-center gap-1 rounded-full bg-surface-2 px-2.5 py-1">
            <TimerIcon size={13} />
            Messages: {ttlLabel(room.messageTtlSeconds)}
          </span>
        </div>
        {invite.expiresAt && <p className="mt-3 text-xs text-subtle">Invite expires {formatFull(invite.expiresAt)}</p>}
        {banned ? (
          <p className="mt-6 rounded-xl border border-danger/30 bg-danger/10 px-3 py-2.5 text-sm text-danger">You're banned from this room. Only its admin can lift the ban.</p>
        ) : alreadyMember ? (
          <Button size="lg" className="mt-6 w-full" onClick={() => navigate(`/r/${room.code}`, { replace: true })}>
            You're already a member — open room
          </Button>
        ) : (
          <Button size="lg" className="mt-6 w-full" onClick={accept} loading={joining}>
            Join room
          </Button>
        )}
        <p className="mt-4 text-xs leading-relaxed text-subtle">Messages in Genix live only in server memory and disappear — nothing is kept.</p>
      </div>
    );
  }

  return (
    <div className="min-h-dvh">
      <AppHeader />
      <main className="px-4 pt-10 pb-16">{body}</main>
    </div>
  );
}
