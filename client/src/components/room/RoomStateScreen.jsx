import { useNavigate } from "react-router-dom";
import { AlertIcon, BanIcon, DoorIcon, TrashIcon, UserMinusIcon } from "../icons/Icons.jsx";
import Button from "../ui/Button.jsx";
import EmptyState from "../ui/EmptyState.jsx";

const ENDED = {
  kicked: {
    icon: <UserMinusIcon size={22} />,
    title: "You were removed from this room",
    body: "The admin removed you. You can join again with the Room ID and password (or an invite) if there's space.",
    rejoin: true,
  },
  banned: {
    icon: <BanIcon size={22} />,
    title: "You were banned from this room",
    body: "You can't rejoin unless the admin lifts the ban.",
  },
  left: {
    icon: <DoorIcon size={22} />,
    title: "You left this room",
    body: "You left from another device. Join again with the Room ID and password anytime.",
    rejoin: true,
  },
  deleted: {
    icon: <TrashIcon size={22} />,
    title: "This room was deleted",
    body: "The admin deleted the room. Its members, invites and messages are gone for good.",
  },
};

const ERRORS = {
  ROOM_NOT_FOUND: {
    icon: <AlertIcon size={22} />,
    title: "Room not found",
    body: "No room exists with this Room ID. It may have been deleted.",
  },
  NOT_MEMBER: {
    icon: <DoorIcon size={22} />,
    title: "You're not in this room",
    body: "Join with the Room ID and password to see the conversation.",
    rejoin: true,
  },
  BANNED: {
    icon: <BanIcon size={22} />,
    title: "You're banned from this room",
    body: "Only the room's admin can lift the ban.",
  },
  SERVER_BUSY: {
    icon: <AlertIcon size={22} />,
    title: "Genix is very busy",
    body: "Too many rooms are active right now. Try again in a moment.",
    retry: true,
  },
};

export default function RoomStateScreen({ code, ended, error, onRetry }) {
  const navigate = useNavigate();
  const copy = ended
    ? ENDED[ended.reason] ?? ENDED.left
    : ERRORS[error?.code] ?? {
        icon: <AlertIcon size={22} />,
        title: "Couldn't open this room",
        body: error?.message || "Something went wrong. Try again.",
        retry: true,
      };

  return (
    <div className="flex min-h-0 flex-1 animate-fade-in items-center justify-center py-16">
      <EmptyState
        icon={copy.icon}
        title={copy.title}
        action={
          <>
            <Button variant={copy.rejoin || copy.retry ? "secondary" : "primary"} onClick={() => navigate("/")}>
              Back to rooms
            </Button>
            {copy.rejoin && <Button onClick={() => navigate("/", { state: { openJoin: code } })}>Join again</Button>}
            {copy.retry && onRetry && <Button onClick={onRetry}>Try again</Button>}
          </>
        }
      >
        {ended?.roomName && <p className="mb-1 font-medium text-fg/90">{ended.roomName}</p>}
        {copy.body}
      </EmptyState>
    </div>
  );
}
