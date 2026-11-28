import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useLocation, useNavigate, useParams } from "react-router-dom";
import { roomsApi } from "../api/rooms.js";
import {
  CheckCircleIcon,
  CopyIcon,
  DoorIcon,
  EditIcon,
  EraserIcon,
  KeyboardIcon,
  LinkIcon,
  ReplyIcon,
  SearchIcon,
  SettingsIcon,
  SmileIcon,
  TrashIcon,
  XIcon,
} from "../components/icons/Icons.jsx";
import RoomsRail from "../components/layout/RoomsRail.jsx";
import Composer from "../components/room/Composer.jsx";
import ConnectionBanner from "../components/room/ConnectionBanner.jsx";
import CreatedRoomDialog from "../components/room/CreatedRoomDialog.jsx";
import InvitesDialog from "../components/room/InvitesDialog.jsx";
import MessageList from "../components/room/MessageList.jsx";
import ProfileCard from "../components/room/ProfileCard.jsx";
import ReactionPicker, { ReactionGrid } from "../components/room/ReactionPicker.jsx";
import RoomHeader from "../components/room/RoomHeader.jsx";
import RoomSettingsDialog from "../components/room/RoomSettingsDialog.jsx";
import RoomSidePanel from "../components/room/RoomSidePanel.jsx";
import RoomStateScreen from "../components/room/RoomStateScreen.jsx";
import SearchPanel from "../components/room/SearchPanel.jsx";
import ShortcutsDialog from "../components/room/ShortcutsDialog.jsx";
import TypingIndicator from "../components/room/TypingIndicator.jsx";
import BottomSheet from "../components/ui/BottomSheet.jsx";
import Button from "../components/ui/Button.jsx";
import ConfirmDialog from "../components/ui/ConfirmDialog.jsx";
import ContextMenu from "../components/ui/ContextMenu.jsx";
import Drawer from "../components/ui/Drawer.jsx";
import { useAuth } from "../context/AuthContext.jsx";
import { useSocket } from "../context/SocketContext.jsx";
import { useToast } from "../context/ToastContext.jsx";
import { useMediaQuery } from "../hooks/useMediaQuery.js";
import { useRoomSession } from "../hooks/useRoomSession.js";
import { useTypingEmitter } from "../hooks/useTypingEmitter.js";
import { QUICK_REACTIONS } from "../lib/constants.js";
import { nameFor } from "../state/roomReducer.js";
import { errorMessage } from "../utils/errors.js";
import { formatTime } from "../utils/format.js";

/** Confirmation copy for every destructive action on this screen. */
function confirmCopy(action, roomName) {
  const who = (m) => m?.displayName || m?.username;
  switch (action?.type) {
    case "leave":
      return action.isAdmin
        ? {
            title: "Leave this room?",
            description: `The room stays open without an admin. You'll get admin tools back if you rejoin ${roomName}.`,
            confirmLabel: "Leave room",
          }
        : { title: "Leave this room?", description: "It'll disappear from your rooms. You can join again later.", confirmLabel: "Leave room" };
    case "delete":
      return { title: "Delete this room?", description: "Everyone is removed, invite links stop working and the room is gone for good. This can't be undone.", confirmLabel: "Delete room" };
    case "clear":
      return { title: "Clear the chat?", description: "All messages are erased from memory for everyone in the room right now.", confirmLabel: "Clear chat" };
    case "deleteMessage":
      return { title: "Delete this message?", description: "It's removed from memory for everyone right away.", confirmLabel: "Delete" };
    case "kick":
      return { title: `Remove ${who(action.member)}?`, description: "They'll be removed from the room right away. They can rejoin later.", confirmLabel: "Kick" };
    case "ban":
      return { title: `Ban ${who(action.member)}?`, description: "They'll be removed and can't rejoin (even with an invite) until you unban them.", confirmLabel: "Ban" };
    default:
      return { title: "", description: "", confirmLabel: "" };
  }
}

const isTypingTarget = (el) => el instanceof HTMLElement && (el.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(el.tagName));

export default function RoomPage() {
  const { code } = useParams();
  const location = useLocation();
  const navigate = useNavigate();
  const toast = useToast();
  const { user } = useAuth();
  const { status: connection } = useSocket();
  const session = useRoomSession(code);
  const { room, members, messages, typing, phase } = session;
  const { onKeystroke, stop: stopTyping } = useTypingEmitter(session.setTyping);
  const touch = useMediaQuery("(pointer: coarse)");
  const desktop = useMediaQuery("(min-width: 1024px)");

  const listRef = useRef(null);
  const composerRef = useRef(null);
  const [created, setCreated] = useState(() => (location.state?.created?.code === code ? location.state.created : null));
  const [panel, setPanel] = useState(null); // null | "members" | "search"   (mobile drawer / desktop aside)
  const [action, setAction] = useState(null);
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState("");
  const [replyTo, setReplyTo] = useState(null);
  const [editing, setEditing] = useState(null);
  const [menu, setMenu] = useState(null); // { message, x, y }
  const [sheet, setSheet] = useState(null); // { message, mode: "actions" | "react" }
  const [picker, setPicker] = useState(null); // { message, x, y }
  const [profile, setProfile] = useState(null); // userId
  const [dialog, setDialog] = useState(null); // "settings" | "invites" | "shortcuts"
  const [selectedIds, setSelectedIds] = useState(() => new Set());
  const selectionMode = selectedIds.size > 0;

  const isAdmin = Boolean(room?.isAdmin);
  const ready = phase === "ready";
  const blocked = phase === "ended" || phase === "error";
  const onlineCount = room?.onlineCount ?? session.onlineIds.length;

  const membersById = useMemo(() => new Map(members.map((m) => [m.userId, m])), [members]);
  const nameOf = useCallback((userId, fallback) => nameFor(membersById, userId, fallback), [membersById]);

  useEffect(() => {
    if (room?.name) document.title = `${room.name} · Genix`;
    return () => {
      document.title = "Genix Chat";
    };
  }, [room?.name]);

  // A message being replied to / edited may expire or be deleted meanwhile.
  useEffect(() => {
    if (replyTo && !messages.some((m) => m.id === replyTo.id)) setReplyTo(null);
    if (editing && !messages.some((m) => m.id === editing.id)) {
      setEditing(null);
      toast.info("That message is no longer available.");
    }
    if (selectedIds.size) {
      const alive = new Set(messages.map((m) => m.id));
      const next = new Set([...selectedIds].filter((id) => alive.has(id)));
      if (next.size !== selectedIds.size) setSelectedIds(next);
    }
  }, [messages]); // eslint-disable-line react-hooks/exhaustive-deps

  const closeCreated = () => {
    setCreated(null);
    // Drop the one-time password from history state so it never comes back.
    navigate(location.pathname, { replace: true, state: null });
  };

  const ask = useCallback((a) => {
    setActionError("");
    setAction(a);
  }, []);

  const copyText = useCallback(
    async (text) => {
      try {
        await navigator.clipboard.writeText(text);
        toast.success("Copied to clipboard.");
      } catch {
        toast.error("Couldn't copy. Select the text instead.");
      }
    },
    [toast],
  );

  const react = useCallback(
    async (message, emoji) => {
      const reply = await session.react(message.id, emoji);
      if (!reply.ok) toast.error(errorMessage(reply.error));
    },
    [session, toast],
  );

  // One stable handler for every message interaction (keeps memoized bubbles from re-rendering).
  const stateRef = useRef({});
  stateRef.current = { touch, isAdmin, userId: user?.id, react, copyText, ask };
  const onMessageAction = useCallback((type, message, extra) => {
    const s = stateRef.current;
    switch (type) {
      case "reply":
        setEditing(null);
        setReplyTo(message);
        break;
      case "edit":
        if (message.userId === s.userId) {
          setReplyTo(null);
          setEditing(message);
        }
        break;
      case "delete":
        s.ask({ type: "deleteMessage", message });
        break;
      case "copy":
        s.copyText(message.text);
        break;
      case "react":
        s.react(message, extra);
        break;
      case "picker": {
        if (s.touch) setSheet({ message, mode: "react" });
        else {
          const r = extra?.currentTarget?.getBoundingClientRect?.();
          setPicker({ message, x: r ? r.left + r.width / 2 : window.innerWidth / 2, y: r ? r.top : window.innerHeight / 2 });
        }
        break;
      }
      case "menu":
        if (s.touch) setSheet({ message, mode: "actions" });
        else setMenu({ message, x: extra.x, y: extra.y });
        break;
      case "sheet":
        setSheet({ message, mode: "actions" });
        break;
      case "profile":
        setProfile(message.userId);
        break;
      case "jump":
        if (!listRef.current?.jumpTo(message.id)) toast.info("That message is no longer in memory.");
        break;
      case "select":
        setSelectedIds((prev) => {
          const next = new Set(prev);
          if (next.has(message.id)) next.delete(message.id);
          else next.add(message.id);
          return next;
        });
        break;
      default:
        break;
    }
  }, [toast]);

  const bubbleProps = useMemo(() => ({ onAction: onMessageAction, canModerate: isAdmin }), [onMessageAction, isAdmin]);

  const messageActions = (message) => {
    const own = message.userId === user?.id;
    return [
      { label: "Reply", icon: <ReplyIcon size={16} />, shortcut: "R", onSelect: () => onMessageAction("reply", message) },
      { label: "Add reaction", icon: <SmileIcon size={16} />, onSelect: () => (touch ? setSheet({ message, mode: "react" }) : setPicker({ message, x: menu?.x ?? 200, y: menu?.y ?? 200 })) },
      { label: "Copy text", icon: <CopyIcon size={16} />, shortcut: "C", onSelect: () => copyText(message.text) },
      { label: "Edit", icon: <EditIcon size={16} />, shortcut: "E", hidden: !own, onSelect: () => onMessageAction("edit", message) },
      { label: "Select", icon: <CheckCircleIcon size={16} />, onSelect: () => onMessageAction("select", message) },
      { type: "separator", label: "sep", hidden: !(own || isAdmin) },
      { label: own ? "Delete" : "Delete (admin)", icon: <TrashIcon size={16} />, tone: "danger", hidden: !(own || isAdmin), onSelect: () => ask({ type: "deleteMessage", message }) },
    ];
  };

  const send = (text) => {
    session.send(text, { replyTo });
    setReplyTo(null);
    session.clearUnread();
  };

  const submitEdit = async (text) => {
    const target = editing;
    setEditing(null);
    if (text === target.text) return;
    const reply = await session.edit(target.id, text);
    if (!reply.ok) toast.error(errorMessage(reply.error));
  };

  const editLast = () => {
    const last = [...messages].reverse().find((m) => m.type === "user" && m.userId === user?.id && !m.pending && !m.failed);
    if (!last) return false;
    setEditing(last);
    return true;
  };

  const copySelected = () => {
    const chosen = messages.filter((m) => selectedIds.has(m.id));
    copyText(chosen.map((m) => `[${formatTime(m.createdAt)}] ${nameOf(m.userId, m)}: ${m.text}`).join("\n"));
    setSelectedIds(new Set());
  };

  // Room-level keyboard shortcuts.
  useEffect(() => {
    const onKey = (e) => {
      const mod = e.metaKey || e.ctrlKey;
      if (mod && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setPanel((p) => (p === "search" ? null : "search"));
      } else if (mod && e.key === "/") {
        e.preventDefault();
        composerRef.current?.focus();
      } else if (e.key === "?" && !isTypingTarget(e.target)) {
        e.preventDefault();
        setDialog("shortcuts");
      } else if (e.key === "Escape" && !isTypingTarget(e.target)) {
        if (selectedIds.size) setSelectedIds(new Set());
        else if (panel === "search") setPanel(null);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [selectedIds, panel]);

  const runAction = async () => {
    setBusy(true);
    setActionError("");
    try {
      switch (action.type) {
        case "leave":
          session.expectRemoval(true);
          await roomsApi.leave(code);
          toast.info(`You left ${room?.name ?? "the room"}.`);
          navigate("/", { replace: true });
          return;
        case "delete":
          session.expectRemoval(true);
          await roomsApi.remove(code);
          toast.info(`${room?.name ?? "The room"} was deleted.`);
          navigate("/", { replace: true });
          return;
        case "clear": {
          const reply = await session.clearChat();
          if (!reply.ok) throw reply.error;
          break;
        }
        case "deleteMessage": {
          const reply = await session.remove(action.message.id);
          if (!reply.ok) throw reply.error;
          break;
        }
        case "kick":
          await roomsApi.kick(code, action.member.userId);
          toast.success(`${action.member.displayName || action.member.username} was removed from the room.`);
          setProfile(null);
          break;
        case "ban":
          await roomsApi.ban(code, action.member.userId);
          toast.success(`${action.member.displayName || action.member.username} was banned.`);
          setProfile(null);
          break;
        default:
          break;
      }
      setAction(null);
    } catch (err) {
      session.expectRemoval(false);
      setActionError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const menuItems = [
    { label: "Search messages", icon: <SearchIcon size={16} />, onSelect: () => setPanel("search"), hidden: !ready },
    { label: "Invite people", icon: <LinkIcon size={16} />, onSelect: () => setDialog("invites"), hidden: !isAdmin || !ready },
    { label: "Room settings", icon: <SettingsIcon size={16} />, onSelect: () => setDialog("settings"), hidden: !isAdmin || !ready },
    { label: "Keyboard shortcuts", icon: <KeyboardIcon size={16} />, onSelect: () => setDialog("shortcuts"), hidden: touch },
    { label: "Clear chat", icon: <EraserIcon size={16} />, onSelect: () => ask({ type: "clear" }), hidden: !isAdmin || !ready },
    { label: "Leave room", icon: <DoorIcon size={16} />, onSelect: () => ask({ type: "leave", isAdmin }), hidden: !ready },
    { label: "Delete room", icon: <TrashIcon size={16} />, tone: "danger", onSelect: () => ask({ type: "delete" }), hidden: !isAdmin || !ready },
  ];

  const sidePanel = (
    <RoomSidePanel
      room={room}
      members={members}
      meId={user?.id}
      onKick={(member) => ask({ type: "kick", member })}
      onBan={(member) => ask({ type: "ban", member })}
      onOpenProfile={(member) => setProfile(member.userId)}
      onOpenInvites={() => {
        if (!desktop) setPanel(null);
        setDialog("invites");
      }}
      onOpenSettings={() => {
        if (!desktop) setPanel(null);
        setDialog("settings");
      }}
    />
  );
  const searchPanel = (
    <SearchPanel
      search={session.search}
      nameOf={nameOf}
      onClose={() => setPanel(null)}
      onJump={(id) => {
        if (!desktop) setPanel(null);
        setTimeout(() => {
          if (!listRef.current?.jumpTo(id)) toast.info("That message is no longer in memory.");
        }, desktop ? 0 : 250);
      }}
    />
  );

  const copy = confirmCopy(action, room?.name);
  const profileMember = profile ? membersById.get(profile) : null;

  return (
    <div className="flex h-dvh overflow-hidden">
      <RoomsRail activeCode={code} />

      <div className="flex min-w-0 flex-1 flex-col">
        <RoomHeader
          room={blocked ? null : room}
          onlineCount={blocked ? 0 : onlineCount}
          memberCount={members.length}
          onOpenMembers={() => setPanel("members")}
          onOpenSearch={() => setPanel((p) => (p === "search" ? null : "search"))}
          menuItems={blocked ? [] : menuItems}
          hideControls={blocked}
          title={blocked ? session.ended?.roomName ?? "Room" : undefined}
        />
        <ConnectionBanner status={connection} />

        {selectionMode && (
          <div className="flex shrink-0 items-center gap-2 border-b border-line bg-surface px-3 py-2 text-sm" role="toolbar" aria-label="Selected messages">
            <button type="button" onClick={() => setSelectedIds(new Set())} className="inline-flex h-9 w-9 items-center justify-center rounded-lg text-muted hover:bg-surface-2" aria-label="Cancel selection">
              <XIcon size={18} />
            </button>
            <span className="flex-1 font-medium">{selectedIds.size} selected</span>
            <Button size="sm" onClick={copySelected}>
              <CopyIcon size={15} />
              Copy
            </Button>
          </div>
        )}

        {blocked ? (
          <RoomStateScreen code={code} ended={session.ended} error={session.error} onRetry={() => window.location.reload()} />
        ) : (
          <>
            <MessageList
              ref={listRef}
              messages={messages}
              meId={user?.id}
              loading={phase === "entering"}
              hasMore={session.hasMore}
              onLoadOlder={session.loadOlder}
              unreadFromId={session.unreadFromId}
              onMarkUnread={session.markUnread}
              ttlSeconds={room?.messageTtlSeconds}
              bubbleProps={bubbleProps}
              selectedIds={selectedIds}
              selectionMode={selectionMode}
              onRetry={(msg) => session.send(msg.text, { retryOf: msg.id })}
              onDiscard={session.discardMessage}
              membersById={membersById}
              nameOf={nameOf}
            />
            <TypingIndicator typing={typing} />
            <Composer
              ref={composerRef}
              disabled={!ready || connection !== "connected"}
              onSend={send}
              onKeystroke={onKeystroke}
              onStopTyping={stopTyping}
              replyTo={replyTo}
              replyName={replyTo ? nameOf(replyTo.userId, replyTo) : ""}
              onCancelReply={() => setReplyTo(null)}
              editing={editing}
              onSubmitEdit={submitEdit}
              onCancelEdit={() => setEditing(null)}
              onEditLast={editLast}
            />
          </>
        )}
      </div>

      {!blocked && (
        <aside aria-label={panel === "search" ? "Search" : "Room members"} className="hidden w-80 shrink-0 border-l border-line bg-surface lg:block">
          {panel === "search" ? searchPanel : sidePanel}
        </aside>
      )}

      <Drawer open={!desktop && panel === "members" && !blocked} onClose={() => setPanel(null)} title="Room">
        {sidePanel}
      </Drawer>
      <Drawer open={!desktop && panel === "search" && !blocked} onClose={() => setPanel(null)} title="Search" bare>
        {searchPanel}
      </Drawer>

      <ContextMenu open={Boolean(menu)} x={menu?.x ?? 0} y={menu?.y ?? 0} items={menu ? messageActions(menu.message) : []} onClose={() => setMenu(null)} label="Message actions" />

      <ReactionPicker open={Boolean(picker)} x={picker?.x ?? 0} y={picker?.y ?? 0} onPick={(emoji) => picker && react(picker.message, emoji)} onClose={() => setPicker(null)} />

      <BottomSheet
        open={Boolean(sheet)}
        onClose={() => setSheet(null)}
        title={sheet?.mode === "react" ? "Add a reaction" : undefined}
        items={sheet?.mode === "actions" ? messageActions(sheet.message).filter((i) => i.type !== "separator") : []}
        header={
          sheet?.mode === "actions" ? (
            <div className="flex justify-between gap-1 border-b border-line px-2 pb-2">
              {QUICK_REACTIONS.map((emoji) => (
                <button
                  key={emoji}
                  type="button"
                  onClick={() => {
                    react(sheet.message, emoji);
                    setSheet(null);
                  }}
                  className="inline-flex h-12 w-12 items-center justify-center rounded-full bg-surface-2 text-2xl active:bg-surface-3"
                  aria-label={`React ${emoji}`}
                >
                  {emoji}
                </button>
              ))}
            </div>
          ) : null
        }
      >
        {sheet?.mode === "react" && (
          <div className="flex justify-center pb-2">
            <ReactionGrid
              onPick={(emoji) => {
                react(sheet.message, emoji);
                setSheet(null);
              }}
            />
          </div>
        )}
      </BottomSheet>

      {profileMember && (
        <ProfileCard
          member={profileMember}
          isMe={profileMember.userId === user?.id}
          canModerate={isAdmin}
          onClose={() => setProfile(null)}
          onKick={(member) => ask({ type: "kick", member })}
          onBan={(member) => ask({ type: "ban", member })}
        />
      )}

      <RoomSettingsDialog open={dialog === "settings"} room={room} memberCount={members.length} onClose={() => setDialog(null)} onSaved={(r) => session.applySettings(r)} />
      <InvitesDialog open={dialog === "invites"} room={room} onClose={() => setDialog(null)} />
      <ShortcutsDialog open={dialog === "shortcuts"} onClose={() => setDialog(null)} />

      <ConfirmDialog
        open={Boolean(action)}
        title={copy.title}
        description={copy.description}
        confirmLabel={copy.confirmLabel}
        tone={action?.type === "clear" ? "primary" : "danger"}
        loading={busy}
        error={actionError}
        onConfirm={runAction}
        onCancel={() => setAction(null)}
      />

      {!blocked && <CreatedRoomDialog created={created} onClose={closeCreated} onInvite={() => setDialog("invites")} />}
    </div>
  );
}
