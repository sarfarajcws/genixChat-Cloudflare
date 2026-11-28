import { tokenize } from "./links.js";

/** Splits text into strings and <a> elements. Never uses dangerouslySetInnerHTML. */
export function linkify(text, linkClassName) {
  return tokenize(text).map((t, i) =>
    t.type === "link" ? (
      <a key={i} href={t.href} target="_blank" rel="noopener noreferrer nofollow" className={linkClassName}>
        {t.value}
      </a>
    ) : (
      t.value
    ),
  );
}
