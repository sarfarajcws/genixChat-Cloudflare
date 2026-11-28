/** User-facing copy for server error codes. Says what happened and what to do next. */
const COPY = {
  ROOM_NOT_FOUND: "No room exists with that Room ID. Check the digits and try again.",
  INVALID_ROOM_PASSWORD: "That room password is incorrect.",
  ROOM_FULL: "This room is full. Ask the admin to make space, then try again.",
  BANNED: "You're banned from this room. Only its admin can lift the ban.",
  NOT_MEMBER: "You're not a member of this room.",
  NOT_ADMIN: "Only the room admin can do that.",
  INVALID_CREDENTIALS: "Username or password is incorrect.",
  USERNAME_TAKEN: "That username is already taken. Try another.",
  RATE_LIMITED: null, // use server message (contains wait time)
  NETWORK: "Can't reach Genix. Check your connection and try again.",
  TIMEOUT: "The server didn't respond. Try again.",
  SERVER_UNAVAILABLE: "Genix is unavailable right now. It may be waking up — try again in a moment.",
  SERVER_BUSY: "Genix is very busy right now. Try again in a moment.",
  UNAUTHORIZED: "Your session has ended. Log in again.",
  CSRF_REJECTED: "This request was blocked for your security. Reload the page and try again.",
  ORIGIN_NOT_ALLOWED: "This request was blocked for your security. Reload the page and try again.",
  INVITE_REQUIRED: "This room is invite-only. Ask the admin for an invite link.",
  INVITE_INVALID: "This invite link isn't valid. Check that you copied the whole link.",
  INVITE_EXPIRED: "This invite link has expired. Ask the admin for a new one.",
  INVITE_REVOKED: "This invite link was revoked by the admin.",
  INVITE_USED_UP: "This invite link has already been used.",
  MESSAGE_NOT_FOUND: "That message is no longer available — it may have expired or been deleted.",
  NOT_MESSAGE_AUTHOR: "You can only change your own messages.",
  AVATAR_TOO_LARGE: "That image is too large. Avatars can be at most 64 KB.",
  PAYLOAD_TOO_LARGE: "That file is too large.",
  SESSION_NOT_FOUND: "That device is already signed out.",
  PASSWORD_REQUIRED: "Set a 6-digit room password, or keep the room invite-only.",
  INTERNAL: "Something went wrong on our side. Try again.",
};

export const errorMessage = (err) => (err?.code && COPY[err.code]) || err?.message || "Something went wrong. Try again.";
