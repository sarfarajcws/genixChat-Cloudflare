import { useEffect, useState } from "react";
import { roomsApi } from "../../api/rooms.js";
import { useToast } from "../../context/ToastContext.jsx";
import { LIMITS } from "../../lib/constants.js";
import { errorMessage } from "../../utils/errors.js";
import { randomSixDigits } from "../../utils/format.js";
import { RefreshIcon } from "../icons/Icons.jsx";
import Button from "../ui/Button.jsx";
import Modal from "../ui/Modal.jsx";
import PinInput from "../ui/PinInput.jsx";
import { Switch } from "../ui/Segmented.jsx";
import TextField from "../ui/TextField.jsx";
import TtlPicker from "./TtlPicker.jsx";

/** Admin-only room settings. The Room ID and ownership can't change. */
export default function RoomSettingsDialog({ open, room, memberCount, onClose, onSaved }) {
  const toast = useToast();
  const [form, setForm] = useState(null);
  const [ttlError, setTtlError] = useState(null);
  const [errors, setErrors] = useState({});
  const [formError, setFormError] = useState("");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (open && room) {
      setForm({
        name: room.name,
        maxUsers: String(room.maxUsers),
        messageTtlSeconds: room.messageTtlSeconds ?? null,
        inviteOnly: Boolean(room.inviteOnly),
        changePassword: false,
        password: "",
      });
      setErrors({});
      setFormError("");
      setTtlError(null);
    }
  }, [open, room]);

  if (!open || !form) return null;
  const set = (key, value) => {
    setForm((f) => ({ ...f, [key]: value }));
    setErrors((e) => ({ ...e, [key]: undefined }));
  };
  const needsPassword = !form.inviteOnly && !room.hasPassword;

  const onSubmit = async (e) => {
    e.preventDefault();
    const next = {};
    const max = Number(form.maxUsers);
    if (!form.name.trim()) next.name = "Give the room a name";
    if (!Number.isInteger(max) || max < LIMITS.ROOM_MIN_USERS) next.maxUsers = `At least ${LIMITS.ROOM_MIN_USERS}`;
    else if (max < memberCount) next.maxUsers = `The room already has ${memberCount} members`;
    if ((form.changePassword || needsPassword) && !/^\d{6}$/.test(form.password)) next.password = "Enter 6 digits";
    setErrors(next);
    if (Object.keys(next).length || ttlError) return;

    const body = {};
    if (form.name.trim() !== room.name) body.name = form.name.trim();
    if (max !== room.maxUsers) body.maxUsers = max;
    if (form.messageTtlSeconds !== (room.messageTtlSeconds ?? null)) body.messageTtlSeconds = form.messageTtlSeconds;
    if (form.inviteOnly !== Boolean(room.inviteOnly)) body.inviteOnly = form.inviteOnly;
    if (form.changePassword || needsPassword) body.password = form.password;
    if (!Object.keys(body).length) return onClose();

    setSaving(true);
    setFormError("");
    try {
      const { room: updated } = await roomsApi.updateSettings(room.code, body);
      onSaved(updated);
      toast.success("Room settings saved.");
      onClose();
    } catch (err) {
      if (err.fields && Object.keys(err.fields).length) setErrors(err.fields);
      else setFormError(errorMessage(err));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal open onClose={saving ? () => {} : onClose} title="Room settings" description="Changes apply to everyone in the room right away.">
      <form onSubmit={onSubmit} noValidate className="space-y-5">
        <TextField label="Room name" value={form.name} onChange={(e) => set("name", e.target.value)} error={errors.name} maxLength={LIMITS.ROOM_NAME_MAX} />
        <TextField
          label="Maximum people"
          inputMode="numeric"
          value={form.maxUsers}
          onChange={(e) => set("maxUsers", e.target.value.replace(/\D/g, "").slice(0, 10))}
          error={errors.maxUsers}
          hint={`Including you. Currently ${memberCount} member${memberCount === 1 ? "" : "s"}.`}
        />
        <TtlPicker
          value={form.messageTtlSeconds}
          onChange={(v, err) => {
            setTtlError(err);
            if (!err) set("messageTtlSeconds", v);
          }}
        />
        {form.messageTtlSeconds !== (room.messageTtlSeconds ?? null) && form.messageTtlSeconds && (
          <p className="-mt-2 text-xs text-muted">A shorter lifetime also applies to messages already in the room.</p>
        )}
        <Switch
          checked={form.inviteOnly}
          onChange={(v) => set("inviteOnly", v)}
          label="Invite-only"
          description="People can join only with an invite link. The room password stops working while this is on."
        />
        {!form.inviteOnly && (
          <div className="space-y-3 rounded-2xl border border-line p-4">
            {!needsPassword && (
              <Switch checked={form.changePassword} onChange={(v) => set("changePassword", v)} label="Change room password" description="Current members stay in the room." />
            )}
            {(form.changePassword || needsPassword) && (
              <PinInput
                label={needsPassword ? "Set a room password" : "New room password"}
                value={form.password}
                onChange={(v) => set("password", v)}
                error={errors.password}
                trailing={
                  <button
                    type="button"
                    onClick={() => set("password", randomSixDigits())}
                    className="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-xs font-medium text-accent hover:bg-accent/10"
                  >
                    <RefreshIcon size={13} />
                    Generate
                  </button>
                }
                hint="Share the new password only with people you want in the room. It can't be shown again."
              />
            )}
          </div>
        )}
        {formError && (
          <p role="alert" className="rounded-xl border border-danger/30 bg-danger/10 px-3 py-2 text-sm text-danger">
            {formError}
          </p>
        )}
        <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <Button variant="secondary" onClick={onClose} disabled={saving}>
            Cancel
          </Button>
          <Button type="submit" loading={saving}>
            Save changes
          </Button>
        </div>
      </form>
    </Modal>
  );
}
