import * as profileService from "../services/profile.service.js";
import * as runtime from "../realtime/roomRuntime.js";

export async function getUser(req, res) {
  res.json({ user: await profileService.getPublicProfile(req.user.id, req.valid.params.userId) });
}

export async function update(req, res) {
  const user = await profileService.updateProfile(req.user.id, req.valid.body);
  await runtime.onProfileChanged(user);
  res.json({ user });
}

export async function uploadAvatar(req, res) {
  const body = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
  const user = await profileService.setAvatarImage(req.user.id, body, req.get("content-type")?.split(";")[0].trim());
  await runtime.onProfileChanged(user);
  res.json({ user });
}

export async function removeAvatar(req, res) {
  const user = await profileService.removeAvatarImage(req.user.id);
  await runtime.onProfileChanged(user);
  res.json({ user });
}

/** Serves an avatar with a fixed, validated image type and a locked-down CSP. */
export async function getAvatar(req, res) {
  const { data, mime } = await profileService.getAvatarImage(req.user.id, req.valid.params.userId);
  res.set({
    "Content-Type": mime,
    "Content-Length": String(data.length),
    "Cache-Control": "private, max-age=86400",
    "Content-Security-Policy": "default-src 'none'; sandbox",
    "Cross-Origin-Resource-Policy": "cross-origin",
    "X-Content-Type-Options": "nosniff",
    "Content-Disposition": "inline",
  });
  res.end(data);
}
