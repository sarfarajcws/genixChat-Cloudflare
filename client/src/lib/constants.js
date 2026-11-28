export const LIMITS = Object.freeze({
  ROOM_MIN_USERS: 2,
  /** Largest value the database column can hold. Not a product limit. */
  ROOM_CAPACITY_TECHNICAL_MAX: 2_147_483_647,
  ROOM_NAME_MAX: 48,
  DISPLAY_NAME_MAX: 32,
  MESSAGE_MAX_LENGTH: 2000,
  SEARCH_QUERY_MAX: 100,
  AVATAR_MAX_BYTES: 64 * 1024,
  TTL_MIN_S: 60,
  TTL_MAX_S: 7 * 24 * 3600,
});

/** Message lifetime choices. `null` = until everyone leaves. */
export const TTL_PRESETS = Object.freeze([
  { value: null, label: "Until everyone leaves", short: "Until empty" },
  { value: 300, label: "5 minutes", short: "5m" },
  { value: 3600, label: "1 hour", short: "1h" },
  { value: 86_400, label: "24 hours", short: "24h" },
]);

export const TTL_UNITS = Object.freeze([
  { id: "minutes", label: "minutes", seconds: 60 },
  { id: "hours", label: "hours", seconds: 3600 },
  { id: "days", label: "days", seconds: 86_400 },
]);

export const QUICK_REACTIONS = Object.freeze(["👍", "❤️", "😂", "😮", "😢", "🎉"]);
export const MORE_REACTIONS = Object.freeze([
  "🔥", "👏", "🙏", "💯", "✅", "❌", "👀", "🤔", "😅", "😍", "🥲", "😎",
  "🙌", "💪", "🚀", "⭐", "💡", "📌", "☕", "🍕", "👋", "🤝", "😴", "🤯",
]);

/** Preset avatar colors: [background, foreground]. Keys match the server's AVATAR_PRESETS. */
export const AVATAR_PRESETS = Object.freeze({
  c0: ["#1e3a8a", "#bfdbfe"],
  c1: ["#0c4a6e", "#bae6fd"],
  c2: ["#134e4a", "#99f6e4"],
  c3: ["#14532d", "#bbf7d0"],
  c4: ["#3f3f46", "#e4e4e7"],
  c5: ["#422006", "#fde68a"],
  c6: ["#7c2d12", "#fed7aa"],
  c7: ["#7f1d1d", "#fecaca"],
  c8: ["#701a75", "#f5d0fe"],
  c9: ["#4c1d95", "#ddd6fe"],
  c10: ["#312e81", "#c7d2fe"],
  c11: ["#1f2937", "#f8fafc"],
});

export const INVITE_USE_OPTIONS = Object.freeze([
  { value: null, label: "Unlimited uses" },
  { value: 1, label: "One-time" },
  { value: 5, label: "5 uses" },
  { value: 25, label: "25 uses" },
]);

export const INVITE_EXPIRY_OPTIONS = Object.freeze([
  { value: 3600, label: "1 hour" },
  { value: 86_400, label: "24 hours" },
  { value: 7 * 86_400, label: "7 days" },
  { value: null, label: "Never" },
]);
