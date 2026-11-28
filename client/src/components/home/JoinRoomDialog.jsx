import { useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { roomsApi } from "../../api/rooms.js";
import { errorMessage } from "../../utils/errors.js";
import { AlertIcon, BanIcon, LinkIcon, UsersIcon } from "../icons/Icons.jsx";
import Button from "../ui/Button.jsx";
import Modal from "../ui/Modal.jsx";
import PinInput from "../ui/PinInput.jsx";

// Errors that concern the room as a whole, rather than one field.
const BLOCKING = {
  ROOM_FULL: { icon: <UsersIcon size={18} />, tone: "text-warn border-warn/30 bg-warn/10" },
  BANNED: { icon: <BanIcon size={18} />, tone: "text-danger border-danger/30 bg-danger/10" },
  INVITE_REQUIRED: { icon: <LinkIcon size={18} />, tone: "text-accent border-accent/30 bg-accent/10" },
};

export default function JoinRoomDialog({ open, onClose, initialCode = "" }) {
  const navigate = useNavigate();
  const [code, setCode] = useState(initialCode);
  const [password, setPassword] = useState("");
  const [errors, setErrors] = useState({});
  const [blocking, setBlocking] = useState(null);
  const [submitting, setSubmitting] = useState(false);
  const passwordRef = useRef(null);

  useEffect(() => {
    if (open) {
      setCode(initialCode);
      setPassword("");
      setErrors({});
      setBlocking(null);
    }
  }, [open, initialCode]);

  const onCode = (v) => {
    setCode(v);
    setErrors((e) => ({ ...e, code: undefined }));
    setBlocking(null);
    if (v.length === 6) passwordRef.current?.focus();
  };
  const onPassword = (v) => {
    setPassword(v);
    setErrors((e) => ({ ...e, password: undefined }));
    setBlocking(null);
  };

  const onSubmit = async (e) => {
    e.preventDefault();
    const next = {};
    if (!/^\d{6}$/.test(code)) next.code = "Enter the 6-digit Room ID";
    if (!/^\d{6}$/.test(password)) next.password = "Enter the 6-digit room password";
    setErrors(next);
    setBlocking(null);
    if (Object.keys(next).length) return;

    setSubmitting(true);
    try {
      const { room } = await roomsApi.join({ code, password });
      onClose();
      navigate(`/r/${room.code}`);
    } catch (err) {
      if (err.code === "ROOM_NOT_FOUND") setErrors({ code: errorMessage(err) });
      else if (err.code === "INVALID_ROOM_PASSWORD") {
        setErrors({ password: errorMessage(err) });
        setPassword("");
        passwordRef.current?.focus();
      } else if (err.fields && Object.keys(err.fields).length) setErrors(err.fields);
      else setBlocking({ code: err.code, message: errorMessage(err) });
    } finally {
      setSubmitting(false);
    }
  };

  const block = blocking && (BLOCKING[blocking.code] ?? { icon: <AlertIcon size={18} />, tone: "text-danger border-danger/30 bg-danger/10" });

  return (
    <Modal
      open={open}
      onClose={submitting ? () => {} : onClose}
      title="Join a room"
      description="Enter the Room ID and password the room's admin shared with you. Got an invite link? Just open it."
    >
      <form onSubmit={onSubmit} noValidate className="space-y-5">
        <PinInput label="Room ID" value={code} onChange={onCode} error={errors.code} autoFocus={!initialCode} name="room-id" />
        <PinInput
          ref={passwordRef}
          label="Room password"
          value={password}
          onChange={onPassword}
          error={errors.password}
          masked
          autoFocus={Boolean(initialCode)}
          name="room-password"
        />

        {block && (
          <div role="alert" className={`flex items-start gap-2.5 rounded-xl border px-3 py-2.5 text-sm ${block.tone}`}>
            <span className="mt-0.5 shrink-0">{block.icon}</span>
            <span>{blocking.message}</span>
          </div>
        )}

        <Button type="submit" size="lg" className="w-full" loading={submitting}>
          Join room
        </Button>
      </form>
    </Modal>
  );
}
