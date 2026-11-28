/**
 * URL detection for message text. Pure (no JSX) so it can be unit-tested.
 * Only http(s) links are ever produced. Link "previews" are derived from the text itself
 * (the domain) — Genix never fetches a URL from a message, on the client or the server.
 */
const URL_RE = /\b((?:https?:\/\/|www\.)[^\s<>"']+[^\s<>"'.,;:!?)\]}])/gi;

export function toHref(raw) {
  const href = raw.startsWith("www.") ? `https://${raw}` : raw;
  try {
    const url = new URL(href);
    return url.protocol === "http:" || url.protocol === "https:" ? url.href : null;
  } catch {
    return null;
  }
}

/** Splits text into [{ type: "text", value } | { type: "link", value, href }]. */
export function tokenize(text) {
  const out = [];
  let last = 0;
  for (const match of text.matchAll(URL_RE)) {
    const raw = match[0];
    const href = toHref(raw);
    if (!href) continue;
    if (match.index > last) out.push({ type: "text", value: text.slice(last, match.index) });
    out.push({ type: "link", value: raw, href });
    last = match.index + raw.length;
  }
  if (last < text.length) out.push({ type: "text", value: text.slice(last) });
  return out;
}

/** Safe, domain-level preview info derived only from the URL string (no network requests). */
export function linkPreview(href) {
  try {
    const url = new URL(href);
    const host = url.hostname.replace(/^www\./, "");
    const path = decodeURIComponent(url.pathname).replace(/\/+$/, "");
    return {
      host,
      path: path && path !== "/" ? (path.length > 48 ? `${path.slice(0, 47)}…` : path) : "",
      secure: url.protocol === "https:",
    };
  } catch {
    return null;
  }
}

/** Unique links in a message, capped (for the preview chips). */
export function extractLinks(text, max = 2) {
  const seen = new Set();
  const links = [];
  for (const token of tokenize(text)) {
    if (token.type !== "link" || seen.has(token.href)) continue;
    seen.add(token.href);
    links.push(token.href);
    if (links.length >= max) break;
  }
  return links;
}
