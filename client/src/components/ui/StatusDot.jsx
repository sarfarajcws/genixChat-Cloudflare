export default function StatusDot({ online, className = "" }) {
  return (
    <span
      className={`inline-block h-2 w-2 shrink-0 rounded-full ${online ? "bg-online shadow-[0_0_0_3px_rgb(34_197_94/0.15)]" : "bg-subtle"} ${className}`}
      aria-hidden="true"
    />
  );
}
