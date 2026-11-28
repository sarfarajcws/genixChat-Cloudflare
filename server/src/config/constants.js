export const SESSION_COOKIE = "genix_session";

/** Custom header every state-changing API request must carry (CSRF defence, see middleware/originCheck.js). */
export const CLIENT_HEADER = "x-genix-client";
export const CLIENT_HEADER_VALUE = "web";

export const LIMITS = Object.freeze({
  ROOM_MIN_USERS: 2,
  /**
   * Not a product limit: the creator chooses any capacity. This is only the largest value
   * the rooms.max_users column (PostgreSQL INTEGER) can store, to prevent overflow errors.
   */
  ROOM_CAPACITY_TECHNICAL_MAX: 2_147_483_647,
  ROOM_NAME_MAX: 48,
  DISPLAY_NAME_MAX: 32,
  MESSAGE_MAX_LENGTH: 2000,
  SEARCH_QUERY_MAX: 100,
  SEARCH_RESULTS_MAX: 50,
  HISTORY_PAGE_MAX: 200,
  REACTIONS_PER_MESSAGE_MAX: 20,
  REPLY_EXCERPT_LENGTH: 140,
  /** Per-user message burst allowance across all devices. */
  MESSAGE_RATE_COUNT: 20,
  MESSAGE_RATE_WINDOW_MS: 10_000,
  TYPING_TIMEOUT_MS: 6_000,
  AVATAR_MAX_BYTES: 64 * 1024,
  AVATAR_MAX_DIMENSION: 1024,
  INVITE_MAX_USES: 10_000,
  INVITE_MAX_LIFETIME_S: 30 * 24 * 3600,
  INVITE_MIN_LIFETIME_S: 60,
});

/** Message lifetimes (seconds). null = until everyone leaves. */
export const MESSAGE_TTL = Object.freeze({
  MIN_S: 60,
  MAX_S: 7 * 24 * 3600,
  PRESETS: [300, 3600, 86_400],
});

export const AVATAR_PRESETS = Object.freeze(["c0", "c1", "c2", "c3", "c4", "c5", "c6", "c7", "c8", "c9", "c10", "c11"]);

/**
 * Socket event rate limits, per user across devices: [count, windowMs].
 * Generous for real conversations; they only stop floods.
 */
export const SOCKET_LIMITS = Object.freeze({
  enter: [30, 10_000],
  typing: [40, 10_000],
  message: [LIMITS.MESSAGE_RATE_COUNT, LIMITS.MESSAGE_RATE_WINDOW_MS],
  mutate: [40, 10_000], // edit / delete / react
  search: [15, 10_000],
  history: [30, 10_000],
  presence: [30, 10_000],
  admin: [20, 10_000],
  /** Every event on one connection; exceeding it drops the connection. */
  socketFlood: [200, 10_000],
});
