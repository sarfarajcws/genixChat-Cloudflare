const timeFmt = new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" });
const dateFmt = new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric", year: "numeric" });
const fullFmt = new Intl.DateTimeFormat(undefined, { dateStyle: "full", timeStyle: "short" });
const dayFmt = new Intl.DateTimeFormat(undefined, { weekday: "long" });
const monthDayFmt = new Intl.DateTimeFormat(undefined, { month: "long", day: "numeric" });
const monthYearFmt = new Intl.DateTimeFormat(undefined, { month: "long", year: "numeric" });

export const formatTime = (iso) => timeFmt.format(new Date(iso));
export const formatDate = (iso) => dateFmt.format(new Date(iso));
export const formatFull = (iso) => fullFmt.format(new Date(iso));
/** "2026-09" → "September 2026" */
export const formatMonth = (yyyyMm) => (yyyyMm ? monthYearFmt.format(new Date(`${yyyyMm}-01T12:00:00Z`)) : "");

const startOfDay = (d) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();

/** Divider label between messages from different days: Today / Yesterday / Monday / September 3. */
export function dayLabel(iso, now = new Date()) {
  const d = new Date(iso);
  const diff = Math.round((startOfDay(now) - startOfDay(d)) / 86_400_000);
  if (diff === 0) return "Today";
  if (diff === 1) return "Yesterday";
  if (diff < 7) return dayFmt.format(d);
  return monthDayFmt.format(d);
}

export const sameDay = (a, b) => startOfDay(new Date(a)) === startOfDay(new Date(b));

/** "just now", "5 min ago", "3 h ago", "2 d ago" */
export function relativeTime(iso, now = Date.now()) {
  const s = Math.max(0, Math.round((now - new Date(iso).getTime()) / 1000));
  if (s < 45) return "just now";
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 86_400) return `${Math.round(s / 3600)} h ago`;
  return `${Math.round(s / 86_400)} d ago`;
}

/** Compact countdown until a message disappears: "4m", "59s", "3h", "2d". */
export function timeLeft(iso, now = Date.now()) {
  const s = Math.max(0, Math.round((new Date(iso).getTime() - now) / 1000));
  if (s < 60) return `${s}s`;
  if (s < 3600) return `${Math.floor(s / 60)}m`;
  if (s < 86_400) return `${Math.floor(s / 3600)}h`;
  return `${Math.floor(s / 86_400)}d`;
}

/** Human label for a message lifetime in seconds (null = until everyone leaves). */
export function ttlLabel(seconds, { short = false } = {}) {
  if (!seconds) return short ? "Until empty" : "Until everyone leaves";
  const unit = (n, one, many, abbr) => (short ? `${n}${abbr}` : `${n} ${n === 1 ? one : many}`);
  if (seconds % 86_400 === 0) return unit(seconds / 86_400, "day", "days", "d");
  if (seconds % 3600 === 0) return unit(seconds / 3600, "hour", "hours", "h");
  if (seconds % 60 === 0) return unit(seconds / 60, "minute", "minutes", "m");
  return unit(seconds, "second", "seconds", "s");
}

export const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

export function initials(name = "") {
  const clean = name.replace(/_/g, " ").trim();
  const parts = clean.split(/\s+/).filter(Boolean);
  if (parts.length >= 2) return ([...parts[0]][0] + [...parts[1]][0]).toUpperCase();
  return [...clean].slice(0, 2).join("").toUpperCase() || "?";
}

/** Stable, muted avatar tint from a string. */
const TINTS = [
  ["#16294a", "#93c5fd"],
  ["#10313f", "#7dd3fc"],
  ["#1d2742", "#a5b4fc"],
  ["#12322c", "#86efac"],
  ["#2b2a1a", "#fde68a"],
  ["#2d1f33", "#f0abfc"],
  ["#1f2937", "#cbd5e1"],
];
export function tintFor(key = "") {
  let h = 0;
  for (let i = 0; i < key.length; i++) h = (h * 31 + key.charCodeAt(i)) >>> 0;
  return TINTS[h % TINTS.length];
}

export const randomSixDigits = () => {
  const buf = new Uint32Array(1);
  crypto.getRandomValues(buf);
  return String(100000 + (buf[0] % 900000));
};

export const displayNameOf = (u) => u?.displayName || u?.username || "";
