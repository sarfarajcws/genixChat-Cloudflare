import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { roomsApi } from "../../api/rooms.js";
import { LIMITS } from "../../lib/constants.js";
import { errorMessage } from "../../utils/errors.js";
import { randomSixDigits } from "../../utils/format.js";
import { RefreshIcon } from "../icons/Icons.jsx";
import TtlPicker from "../room/TtlPicker.jsx";
import Button from "../ui/Button.jsx";
import Modal from "../ui/Modal.jsx";
import PinInput from "../ui/PinInput.jsx";
import { Switch } from "../ui/Segmented.jsx";
import TextField from "../ui/TextField.jsx";

const emptyForm = () => ({ name: "", maxUsers: "10", password: randomSixDigits(), inviteOnly: false, messageTtlSeconds: null });

export default function CreateRoomDialog({ open, onClose }) {
  const navigate = useNavigate();
  const [form, setForm] = useState(emptyForm);
  const [errors, setErrors] = useState({});
  const [ttlError, setTtlError] = useState(null);
  const [formError, setFormError] = useState("");
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (open) {
      setForm(emptyForm());
      setErrors({});
      setFormError("");
      setTtlError(null);
    }
  }, [open]);

  const set = (key) => (value) => {
    setForm((f) => ({ ...f, [key]: value }));
    setErrors((e) => ({ ...e, [key]: undefined }));
  };

  const validate = () => {
    const next = {};
    const max = Number(form.maxUsers);
    if (!form.name.trim()) next.name = "Give the room a name";
    else if (form.name.trim().length > LIMITS.ROOM_NAME_MAX) next.name = `Keep it under ${LIMITS.ROOM_NAME_MAX} characters`;
    if (!form.maxUsers || !Number.isInteger(max)) next.maxUsers = "Enter a whole number";
    else if (max < LIMITS.ROOM_MIN_USERS) next.maxUsers = `A room needs space for at least ${LIMITS.ROOM_MIN_USERS} people`;
    else if (max > LIMITS.ROOM_CAPACITY_TECHNICAL_MAX) next.maxUsers = "That number is too large";
    if (!form.inviteOnly && !/^\d{6}$/.test(form.password)) next.password = "Password must be exactly 6 digits";
    setErrors(next);
    return Object.keys(next).length === 0 && !ttlError;
  };

  const onSubmit = async (e) => {
    e.preventDefault();
    setFormError("");
    if (!validate()) return;
    setSubmitting(true);
    try {
      const body = {
        name: form.name.trim(),
        maxUsers: Number(form.maxUsers),
        messageTtlSeconds: form.messageTtlSeconds,
        ...(form.inviteOnly ? { inviteOnly: true } : { password: form.password }),
      };
      const { room } = await roomsApi.create(body);
      onClose();
      // The password is shown once, right after creation. It is never retrievable later.
      navigate(`/r/${room.code}`, {
        state: { created: { code: room.code, password: form.inviteOnly ? null : form.password, name: room.name } },
      });
    } catch (err) {
      if (err.fields && Object.keys(err.fields).length) setErrors(err.fields);
      else setFormError(errorMessage(err));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Modal open={open} onClose={submitting ? () => {} : onClose} title="Create a room" description="You'll be the room's admin. A Room ID is generated when you create it.">
      <form onSubmit={onSubmit} noValidate className="space-y-5">
        <TextField
          label="Room name"
          value={form.name}
          onChange={(e) => set("name")(e.target.value)}
          error={errors.name}
          maxLength={LIMITS.ROOM_NAME_MAX}
          placeholder="Design review"
          autoComplete="off"
          data-autofocus
        />

        <TextField
          label="Maximum people"
          type="number"
          inputMode="numeric"
          min={LIMITS.ROOM_MIN_USERS}
          value={form.maxUsers}
          onChange={(e) => set("maxUsers")(e.target.value.replace(/[^\d]/g, "").slice(0, 10))}
          error={errors.maxUsers}
          hint="Including you. The room stops accepting people once it's full."
        />

        <TtlPicker
          value={form.messageTtlSeconds}
          onChange={(v, err) => {
            setTtlError(err);
            if (!err) set("messageTtlSeconds")(v);
          }}
        />

        <Switch
          checked={form.inviteOnly}
          onChange={set("inviteOnly")}
          label="Invite-only"
          description="People join only through invite links you create. No room password needed."
        />

        {!form.inviteOnly && (
          <PinInput
            label="Room password"
            value={form.password}
            onChange={set("password")}
            error={errors.password}
            hint="6 digits. Share it only with people you want in the room."
            trailing={
              <button
                type="button"
                onClick={() => set("password")(randomSixDigits())}
                className="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-xs font-medium text-accent hover:bg-accent/10"
              >
                <RefreshIcon size={13} />
                Generate
              </button>
            }
          />
        )}

        {formError && (
          <p role="alert" className="rounded-xl border border-danger/30 bg-danger/10 px-3 py-2 text-sm text-danger">
            {formError}
          </p>
        )}

        <Button type="submit" size="lg" className="w-full" loading={submitting}>
          Create room
        </Button>
      </form>
    </Modal>
  );
}
