/** Read-only 6-digit code, split 3+3 for easy reading aloud. */
export default function CodeTiles({ code, size = "md", masked = false, label }) {
  const sizes = {
    sm: "h-6 w-5 text-[13px] rounded-md",
    md: "h-10 w-8 text-lg rounded-lg",
    lg: "h-12 w-10 text-2xl rounded-xl",
  };
  const chars = String(code).split("");
  return (
    <span className="inline-flex items-center gap-1" aria-label={label ?? (masked ? "Hidden code" : `Code ${chars.join(" ")}`)} role="img">
      {chars.map((c, i) => (
        <span
          key={i}
          aria-hidden="true"
          className={`inline-flex items-center justify-center border border-line-strong bg-surface-2 font-semibold tabular text-fg ${sizes[size]} ${i === 3 ? "ml-1.5" : ""}`}
        >
          {masked ? "•" : c}
        </span>
      ))}
    </span>
  );
}
