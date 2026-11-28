import { forwardRef } from "react";

const IconButton = forwardRef(function IconButton({ label, className = "", children, tone = "default", ...rest }, ref) {
  const tones = {
    default: "text-muted hover:text-fg hover:bg-surface-2",
    danger: "text-muted hover:text-danger hover:bg-danger/10",
    accent: "text-accent hover:bg-accent/10",
  };
  return (
    <button
      ref={ref}
      type="button"
      aria-label={label}
      title={label}
      className={`inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg transition-colors disabled:opacity-40 ${tones[tone]} ${className}`}
      {...rest}
    >
      {children}
    </button>
  );
});

export default IconButton;
