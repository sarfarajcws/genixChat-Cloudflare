/**
 * Application error with a stable machine-readable code the client maps to UI states.
 * Messages are human-readable and never contain internals, secrets or message content.
 */
export class AppError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
    public details?: unknown,
  ) {
    super(message);
  }
}

export const Errors = {
  badRequest: (message = "Invalid request", details?: unknown) => new AppError(400, "BAD_REQUEST", message, details),
  unauthorized: (message = "Please log in to continue") => new AppError(401, "UNAUTHORIZED", message),
  invalidCredentials: () => new AppError(401, "INVALID_CREDENTIALS", "Username or password is incorrect"),
  usernameTaken: () => new AppError(409, "USERNAME_TAKEN", "That username is already taken"),
  forbidden: (message = "You don't have permission to do that") => new AppError(403, "FORBIDDEN", message),
  notAdmin: () => new AppError(403, "NOT_ADMIN", "Only the room admin can do that"),
  roomNotFound: () => new AppError(404, "ROOM_NOT_FOUND", "No room exists with that Room ID"),
  notMember: () => new AppError(403, "NOT_MEMBER", "You're not a member of this room"),
  invalidRoomPassword: () => new AppError(401, "INVALID_ROOM_PASSWORD", "That room password is incorrect"),
  roomFull: () => new AppError(409, "ROOM_FULL", "This room is full"),
  banned: () => new AppError(403, "BANNED", "You're banned from this room"),
  userNotFound: () => new AppError(404, "USER_NOT_FOUND", "That user isn't in this room"),
  cannotTargetAdmin: () => new AppError(400, "CANNOT_TARGET_ADMIN", "The room admin can't be removed"),
  cannotTargetSelf: () => new AppError(400, "CANNOT_TARGET_SELF", "You can't do that to yourself"),
  notBanned: () => new AppError(404, "NOT_BANNED", "That user isn't banned"),
  rateLimited: (message = "Too many attempts. Try again in a few minutes.") => new AppError(429, "RATE_LIMITED", message),
  originNotAllowed: () => new AppError(403, "ORIGIN_NOT_ALLOWED", "Request origin not allowed"),
  csrfRejected: () =>
    new AppError(403, "CSRF_REJECTED", "This request was blocked for your security. Reload the page and try again."),
  inviteRequired: () => new AppError(403, "INVITE_REQUIRED", "This room is invite-only. Ask the admin for an invite link."),
  inviteInvalid: () => new AppError(404, "INVITE_INVALID", "This invite link isn't valid"),
  inviteExpired: () => new AppError(410, "INVITE_EXPIRED", "This invite link has expired"),
  inviteRevoked: () => new AppError(410, "INVITE_REVOKED", "This invite link was revoked"),
  inviteUsedUp: () => new AppError(410, "INVITE_USED_UP", "This invite link has already been used"),
  passwordRequired: () => new AppError(400, "PASSWORD_REQUIRED", "Set a 6-digit room password, or keep the room invite-only"),
  capacityBelowMembers: (n: number) =>
    new AppError(409, "CAPACITY_BELOW_MEMBERS", `This room already has ${n} members, so capacity can't be lower than that`),
  messageNotFound: () => new AppError(404, "MESSAGE_NOT_FOUND", "That message is no longer available"),
  notMessageAuthor: () => new AppError(403, "NOT_MESSAGE_AUTHOR", "You can only change your own messages"),
  sessionNotFound: () => new AppError(404, "SESSION_NOT_FOUND", "That session doesn't exist or has already ended"),
  avatarInvalid: (message = "Use a PNG, JPEG or WebP image") => new AppError(400, "AVATAR_INVALID", message),
  avatarTooLarge: () => new AppError(413, "AVATAR_TOO_LARGE", "Avatar images can be at most 64 KB"),
  serverBusy: () => new AppError(503, "SERVER_BUSY", "Genix is very busy right now. Try again in a moment."),
};
