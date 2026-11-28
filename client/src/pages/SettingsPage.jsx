import { useCallback, useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { profileApi } from "../api/profile.js";
import { sessionsApi } from "../api/sessions.js";
import { CameraIcon, CheckIcon, DevicesIcon, ImageIcon, LockIcon, LogOutIcon, ServerIcon, TrashIcon, UserIcon } from "../components/icons/Icons.jsx";
import AppHeader from "../components/layout/AppHeader.jsx";
import MobileNav from "../components/layout/MobileNav.jsx";
import Avatar, { UserAvatar } from "../components/ui/Avatar.jsx";
import Button from "../components/ui/Button.jsx";
import ConfirmDialog from "../components/ui/ConfirmDialog.jsx";
import Spinner from "../components/ui/Spinner.jsx";
import TextField from "../components/ui/TextField.jsx";
import { useAuth } from "../context/AuthContext.jsx";
import { useToast } from "../context/ToastContext.jsx";
import { AVATAR_PRESETS, LIMITS } from "../lib/constants.js";
import { errorMessage } from "../utils/errors.js";
import { formatDate, formatFull, relativeTime } from "../utils/format.js";
import { prepareAvatar } from "../utils/image.js";

function Section({ icon, title, description, children }) {
  return (
    <section className="rounded-3xl border border-line bg-surface p-5 sm:p-6">
      <div className="mb-5 flex items-start gap-3">
        <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-line-strong bg-surface-2 text-accent">{icon}</span>
        <div>
          <h2 className="font-semibold tracking-tight">{title}</h2>
          {description && <p className="mt-0.5 text-sm leading-relaxed text-muted">{description}</p>}
        </div>
      </div>
      {children}
    </section>
  );
}

function ProfileSection() {
  const { user, updateUser } = useAuth();
  const toast = useToast();
  const [displayName, setDisplayName] = useState(user.displayName ?? "");
  const [nameError, setNameError] = useState("");
  const [saving, setSaving] = useState(false);
  const [avatarBusy, setAvatarBusy] = useState(false);
  const fileRef = useRef(null);
  const cameraRef = useRef(null);

  const saveName = async (e) => {
    e.preventDefault();
    setSaving(true);
    setNameError("");
    try {
      const { user: next } = await profileApi.update({ displayName });
      updateUser(next);
      setDisplayName(next.displayName ?? "");
      toast.success("Display name saved.");
    } catch (err) {
      setNameError(err.fields?.displayName ?? errorMessage(err));
    } finally {
      setSaving(false);
    }
  };

  const choosePreset = async (preset) => {
    try {
      const { user: next } = await profileApi.update({ avatarPreset: preset });
      if (user.avatar?.kind === "image") {
        const { user: cleared } = await profileApi.removeAvatar();
        updateUser(cleared);
      } else updateUser(next);
    } catch (err) {
      toast.error(errorMessage(err));
    }
  };

  const onFile = async (e) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    setAvatarBusy(true);
    try {
      const blob = await prepareAvatar(file); // resized & compressed on this device
      const { user: next } = await profileApi.uploadAvatar(blob);
      updateUser(next);
      toast.success("Avatar updated.");
    } catch (err) {
      toast.error(err instanceof Error && !err.code ? err.message : errorMessage(err));
    } finally {
      setAvatarBusy(false);
    }
  };

  const removeImage = async () => {
    setAvatarBusy(true);
    try {
      const { user: next } = await profileApi.removeAvatar();
      updateUser(next);
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setAvatarBusy(false);
    }
  };

  const name = user.displayName || user.username;
  return (
    <Section icon={<UserIcon size={18} />} title="Profile" description="What people in your rooms see. Your username can't be changed.">
      <div className="flex flex-col gap-6 sm:flex-row sm:items-start">
        <div className="flex flex-col items-center gap-3 sm:w-40">
          <div className="relative">
            <UserAvatar user={user} size={96} />
            {avatarBusy && (
              <span className="absolute inset-0 flex items-center justify-center rounded-full bg-black/50 text-white">
                <Spinner size={20} />
              </span>
            )}
          </div>
          <div className="flex flex-wrap justify-center gap-1.5">
            <Button size="sm" variant="secondary" onClick={() => fileRef.current?.click()} disabled={avatarBusy}>
              <ImageIcon size={15} />
              Upload
            </Button>
            <Button size="sm" variant="secondary" className="sm:hidden" onClick={() => cameraRef.current?.click()} disabled={avatarBusy}>
              <CameraIcon size={15} />
              Camera
            </Button>
            {user.avatar?.kind === "image" && (
              <Button size="sm" variant="ghost" onClick={removeImage} disabled={avatarBusy}>
                Remove
              </Button>
            )}
          </div>
          {/* File / camera pickers. The photo is resized on-device to ≤ 64 KB before upload. */}
          <input ref={fileRef} type="file" accept="image/png,image/jpeg,image/webp,image/heic,image/*" className="hidden" onChange={onFile} />
          <input ref={cameraRef} type="file" accept="image/*" capture="user" className="hidden" onChange={onFile} />
        </div>

        <div className="min-w-0 flex-1 space-y-5">
          <form onSubmit={saveName} className="space-y-3">
            <TextField
              label="Display name"
              value={displayName}
              onChange={(e) => {
                setDisplayName(e.target.value.slice(0, LIMITS.DISPLAY_NAME_MAX + 8));
                setNameError("");
              }}
              error={nameError}
              maxLength={LIMITS.DISPLAY_NAME_MAX}
              placeholder={user.username}
              hint="Optional. Leave empty to show your username."
            />
            <div className="flex items-center justify-between gap-3">
              <p className="text-sm text-muted">
                Username <span className="font-medium text-fg">@{user.username}</span>
              </p>
              <Button type="submit" size="sm" loading={saving} disabled={(user.displayName ?? "") === displayName.trim()}>
                Save
              </Button>
            </div>
          </form>

          <fieldset>
            <legend className="mb-2 text-sm font-medium text-fg/90">Or pick a color</legend>
            <div className="flex flex-wrap gap-2" role="radiogroup">
              {Object.keys(AVATAR_PRESETS).map((preset) => {
                const selected = user.avatar?.kind === "preset" && user.avatar.preset === preset;
                return (
                  <button
                    key={preset}
                    type="button"
                    role="radio"
                    aria-checked={selected}
                    aria-label={`Color ${preset.slice(1)}`}
                    onClick={() => choosePreset(selected ? null : preset)}
                    className={`relative rounded-full p-0.5 transition-shadow ${selected ? "ring-2 ring-accent" : "ring-1 ring-transparent hover:ring-line-strong"}`}
                  >
                    <Avatar name={name} userId={user.id} avatar={{ kind: "preset", preset }} size={40} />
                    {selected && (
                      <span className="absolute -right-0.5 -bottom-0.5 flex h-4 w-4 items-center justify-center rounded-full bg-accent text-bg">
                        <CheckIcon size={11} strokeWidth={3} />
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          </fieldset>

          <dl className="grid grid-cols-2 gap-3 rounded-2xl border border-line bg-surface-2/40 p-4 text-sm">
            <div>
              <dt className="text-xs text-subtle">Account created</dt>
              <dd className="mt-0.5 font-medium">{user.createdAt ? formatDate(user.createdAt) : "—"}</dd>
            </div>
            <div>
              <dt className="text-xs text-subtle">Personal data we hold</dt>
              <dd className="mt-0.5 font-medium">Username, password hash, optional name & avatar</dd>
            </div>
          </dl>
        </div>
      </div>
    </Section>
  );
}

function DevicesSection() {
  const toast = useToast();
  const { logout } = useAuth();
  const navigate = useNavigate();
  const [sessions, setSessions] = useState([]);
  const [status, setStatus] = useState("loading");
  const [pending, setPending] = useState(null);
  const [confirm, setConfirm] = useState(null); // "others" | "logout"

  const load = useCallback(async () => {
    try {
      const { sessions } = await sessionsApi.list();
      setSessions(sessions);
      setStatus("ready");
    } catch {
      setStatus("error");
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const revoke = async (s) => {
    setPending(s.id);
    try {
      await sessionsApi.revoke(s.id);
      setSessions((list) => list.filter((x) => x.id !== s.id));
      toast.success(`${s.deviceLabel} was signed out.`);
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setPending(null);
    }
  };

  const run = async () => {
    setPending(confirm);
    try {
      if (confirm === "others") {
        const { revoked } = await sessionsApi.revokeOthers();
        toast.success(revoked ? `Signed out ${revoked} other device${revoked === 1 ? "" : "s"}.` : "No other devices were signed in.");
        await load();
      } else {
        await logout();
        navigate("/login", { replace: true });
      }
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setPending(null);
      setConfirm(null);
    }
  };

  const others = sessions.filter((s) => !s.current);
  return (
    <Section icon={<DevicesIcon size={18} />} title="Devices" description="Where your account is signed in. Signing a device out disconnects it immediately.">
      {status === "loading" && (
        <div className="flex justify-center py-6 text-subtle">
          <Spinner size={18} />
        </div>
      )}
      {status === "error" && (
        <p className="text-sm text-danger">
          Couldn't load your devices.{" "}
          <button type="button" className="underline" onClick={load}>
            Try again
          </button>
        </p>
      )}
      {status === "ready" && (
        <ul className="divide-y divide-line rounded-2xl border border-line">
          {sessions.map((s) => (
            <li key={s.id} className="flex items-center gap-3 px-4 py-3">
              <DevicesIcon size={18} className="shrink-0 text-subtle" />
              <div className="min-w-0 flex-1">
                <p className="flex items-center gap-2 text-sm font-medium">
                  <span className="truncate">{s.deviceLabel}</span>
                  {s.current && <span className="shrink-0 rounded-full bg-online/10 px-2 py-0.5 text-[11px] text-online">This device</span>}
                </p>
                <p className="text-xs text-subtle" title={`Signed in ${formatFull(s.createdAt)}`}>
                  Active {relativeTime(s.lastSeenAt)} · signed in {formatDate(s.createdAt)}
                </p>
              </div>
              {!s.current && (
                <Button size="sm" variant="secondary" loading={pending === s.id} onClick={() => revoke(s)}>
                  Sign out
                </Button>
              )}
            </li>
          ))}
        </ul>
      )}
      <div className="mt-4 flex flex-col gap-2 sm:flex-row">
        <Button variant="secondary" disabled={!others.length} onClick={() => setConfirm("others")}>
          Sign out all other devices
        </Button>
        <Button variant="danger-ghost" className="border border-danger/30" onClick={() => setConfirm("logout")}>
          <LogOutIcon size={16} />
          Log out of this device
        </Button>
      </div>
      <p className="mt-3 text-xs leading-relaxed text-subtle">We store only a coarse device label (like “Chrome on Android”) — never your full browser details, IP address, or session token.</p>

      <ConfirmDialog
        open={Boolean(confirm)}
        title={confirm === "others" ? "Sign out other devices?" : "Log out?"}
        description={confirm === "others" ? "Every other device is disconnected right away and has to log in again." : "This device's session ends on the server immediately."}
        confirmLabel={confirm === "others" ? "Sign out others" : "Log out"}
        loading={Boolean(pending)}
        onConfirm={run}
        onCancel={() => setConfirm(null)}
      />
    </Section>
  );
}

function PrivacySection() {
  return (
    <Section icon={<LockIcon size={18} />} title="How Genix handles your conversations">
      <ul className="space-y-3 text-sm leading-relaxed text-muted">
        <li className="flex gap-3">
          <LockIcon size={16} className="mt-0.5 shrink-0 text-accent" />
          <span>
            <strong className="font-medium text-fg">Messages are stored only temporarily in server memory and are not permanently stored by Genix.</strong> They're never written to a database, files, logs or your device.
          </span>
        </li>
        <li className="flex gap-3">
          <ServerIcon size={16} className="mt-0.5 shrink-0 text-accent" />
          <span>
            Because messaging is in-memory, server restarts, deployments, crashes or the server going to sleep can erase active conversations before their lifetime ends. That's by design.
          </span>
        </li>
        <li className="flex gap-3">
          <TrashIcon size={16} className="mt-0.5 shrink-0 text-accent" />
          <span>Edits keep no history, deleted messages are removed from memory, and search only covers what's still in memory.</span>
        </li>
      </ul>
    </Section>
  );
}

export default function SettingsPage() {
  return (
    <div className="min-h-dvh">
      <AppHeader />
      <main className="mx-auto max-w-3xl space-y-4 px-4 pt-8 pb-28 sm:px-6 sm:pt-10">
        <h1 className="text-2xl font-semibold tracking-tight sm:text-[28px]">Profile & devices</h1>
        <ProfileSection />
        <DevicesSection />
        <PrivacySection />
      </main>
      <MobileNav />
    </div>
  );
}
