import { useEffect, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import CreateRoomDialog from "../components/home/CreateRoomDialog.jsx";
import Fab from "../components/home/Fab.jsx";
import JoinRoomDialog from "../components/home/JoinRoomDialog.jsx";
import RoomCard, { RoomCardSkeleton } from "../components/home/RoomCard.jsx";
import { AlertIcon, ChatIcon, DoorIcon, LockIcon, PlusIcon } from "../components/icons/Icons.jsx";
import AppHeader from "../components/layout/AppHeader.jsx";
import MobileNav from "../components/layout/MobileNav.jsx";
import Button from "../components/ui/Button.jsx";
import EmptyState from "../components/ui/EmptyState.jsx";
import { useAuth } from "../context/AuthContext.jsx";
import { useRooms } from "../hooks/useRooms.js";
import { errorMessage } from "../utils/errors.js";
import { plural } from "../utils/format.js";

export default function HomePage() {
  const { user } = useAuth();
  const { rooms, status, error, reload } = useRooms();
  const location = useLocation();
  const navigate = useNavigate();
  const [dialog, setDialog] = useState(null); // "create" | "join"
  const [joinCode, setJoinCode] = useState("");

  // Deep link from a room screen: "Join again" opens the join dialog prefilled.
  useEffect(() => {
    const code = location.state?.openJoin;
    if (code) {
      setJoinCode(code);
      setDialog("join");
      navigate(location.pathname, { replace: true, state: null });
    }
  }, [location.state, location.pathname, navigate]);

  const openCreate = () => setDialog("create");
  const openJoin = () => {
    setJoinCode("");
    setDialog("join");
  };

  const adminCount = rooms.filter((r) => r.isAdmin).length;

  return (
    <div className="min-h-dvh">
      <AppHeader />
      <main className="mx-auto max-w-5xl px-4 pt-8 pb-32 sm:px-6 sm:pt-10">
        <div className="mb-6 flex items-end justify-between gap-4">
          <div>
            <h1 className="text-2xl font-semibold tracking-tight sm:text-[28px]">Your rooms</h1>
            <p className="mt-1 text-sm text-muted">
              {status === "ready" && rooms.length > 0
                ? `${plural(rooms.length, "room")}${adminCount ? ` · admin of ${adminCount}` : ""}`
                : `Signed in as ${user?.displayName || user?.username}`}
            </p>
          </div>
          {status === "ready" && rooms.length > 0 && (
            <div className="hidden gap-2 sm:flex">
              <Button variant="secondary" onClick={openJoin}>
                <DoorIcon size={16} />
                Join room
              </Button>
              <Button onClick={openCreate}>
                <PlusIcon size={16} />
                Create room
              </Button>
            </div>
          )}
        </div>

        {status === "loading" && (
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3" aria-busy="true" aria-label="Loading rooms">
            {[0, 1, 2].map((i) => (
              <RoomCardSkeleton key={i} />
            ))}
          </div>
        )}

        {status === "error" && (
          <EmptyState
            className="py-16"
            icon={<AlertIcon size={22} />}
            title="Couldn't load your rooms"
            action={<Button onClick={() => reload()}>Try again</Button>}
          >
            {errorMessage(error)}
          </EmptyState>
        )}

        {status === "ready" && rooms.length === 0 && (
          <div className="rounded-3xl border border-dashed border-line-strong px-4 py-16 sm:py-20">
            <EmptyState
              icon={<ChatIcon size={22} />}
              title="No rooms yet"
              action={
                <>
                  <Button variant="secondary" onClick={openJoin}>
                    <DoorIcon size={16} />
                    Join a room
                  </Button>
                  <Button onClick={openCreate}>
                    <PlusIcon size={16} />
                    Create a room
                  </Button>
                </>
              }
            >
              Create a private room and share an invite link (or its ID and password), or join one someone shared with you.
            </EmptyState>
          </div>
        )}

        {status === "ready" && rooms.length > 0 && (
          <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {rooms.map((room) => (
              <li key={room.id} className="animate-fade-in">
                <RoomCard room={room} />
              </li>
            ))}
          </ul>
        )}

        <p className="mt-10 flex items-center justify-center gap-2 text-center text-xs text-subtle">
          <LockIcon size={13} className="text-accent" />
          Messages live only in server memory and disappear. Nothing is saved.
        </p>
      </main>

      <Fab onCreate={openCreate} onJoin={openJoin} />
      <MobileNav />
      <CreateRoomDialog open={dialog === "create"} onClose={() => setDialog(null)} />
      <JoinRoomDialog open={dialog === "join"} onClose={() => setDialog(null)} initialCode={joinCode} />
    </div>
  );
}
