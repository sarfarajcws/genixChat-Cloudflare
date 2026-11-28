export default function Logo({ compact = false, className = "" }) {
  return (
    <span className={`inline-flex items-center gap-2.5 ${className}`}>
      <svg width="28" height="28" viewBox="0 0 32 32" aria-hidden="true">
        <rect width="32" height="32" rx="9" fill="#18212B" />
        <path
          d="M9 11.5A3.5 3.5 0 0 1 12.5 8h7A3.5 3.5 0 0 1 23 11.5v5a3.5 3.5 0 0 1-3.5 3.5H15l-4.2 3.4c-.6.5-1.8.1-1.8-.8V11.5Z"
          fill="none"
          stroke="#38BDF8"
          strokeWidth="2"
        />
        <circle cx="13" cy="14" r="1.4" fill="#2563EB" />
        <circle cx="16" cy="14" r="1.4" fill="#2563EB" />
        <circle cx="19" cy="14" r="1.4" fill="#2563EB" />
      </svg>
      {!compact && (
        <span className="text-[17px] font-semibold tracking-tight text-fg">
          Genix Chat
        </span>
      )}
    </span>
  );
}
