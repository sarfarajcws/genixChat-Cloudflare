const nameOf = (t) => t.displayName || t.username;

function describe(typing) {
  const names = typing.map(nameOf);
  if (names.length === 1) return `${names[0]} is typing`;
  if (names.length === 2) return `${names[0]} and ${names[1]} are typing`;
  if (names.length === 3) return `${names[0]}, ${names[1]} and ${names[2]} are typing`;
  return `${names[0]}, ${names[1]} and ${names.length - 2} others are typing`;
}

export default function TypingIndicator({ typing }) {
  return (
    <div className="h-6 shrink-0 px-4 sm:px-6" aria-live="polite">
      {typing.length > 0 && (
        <p className="mx-auto flex max-w-3xl animate-fade-in items-center gap-2 truncate text-xs text-muted">
          <span className="flex shrink-0 gap-0.5" aria-hidden="true">
            {[0, 1, 2].map((i) => (
              <span
                key={i}
                className="h-1 w-1 animate-bounce rounded-full bg-accent"
                style={{ animationDelay: `${i * 120}ms`, animationDuration: "1s" }}
              />
            ))}
          </span>
          <span className="truncate">{describe(typing)}</span>
        </p>
      )}
    </div>
  );
}
