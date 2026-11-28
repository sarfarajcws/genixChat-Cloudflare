import { forwardRef } from "react";
import Spinner from "./Spinner.jsx";

const VARIANTS = {
  primary: "bg-primary text-white hover:bg-primary-hover active:bg-primary-hover disabled:bg-primary/50",
  secondary: "bg-surface-2 text-fg border border-line-strong hover:bg-surface-3 disabled:opacity-50",
  ghost: "text-muted hover:text-fg hover:bg-surface-2 disabled:opacity-50",
  danger: "bg-danger/90 text-white hover:bg-danger disabled:opacity-50",
  "danger-ghost": "text-danger hover:bg-danger/10 disabled:opacity-50",
};

const SIZES = {
  sm: "h-8 px-3 text-sm gap-1.5 rounded-lg",
  md: "h-10 px-4 text-sm gap-2 rounded-xl",
  lg: "h-12 px-5 text-[15px] gap-2 rounded-xl",
};

const Button = forwardRef(function Button(
  { variant = "primary", size = "md", loading = false, className = "", children, disabled, type = "button", ...rest },
  ref,
) {
  return (
    <button
      ref={ref}
      type={type}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      className={`inline-flex select-none items-center justify-center font-medium transition-colors duration-150 disabled:cursor-not-allowed ${VARIANTS[variant]} ${SIZES[size]} ${className}`}
      {...rest}
    >
      {loading && <Spinner size={16} />}
      {children}
    </button>
  );
});

export default Button;
