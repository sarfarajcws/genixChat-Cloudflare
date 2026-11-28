import { forwardRef, useId, useState } from "react";
import { EyeIcon, EyeOffIcon } from "../icons/Icons.jsx";

const TextField = forwardRef(function TextField(
  { label, hint, error, type = "text", className = "", inputClassName = "", revealable = false, ...rest },
  ref,
) {
  const id = useId();
  const [revealed, setRevealed] = useState(false);
  const describedBy = error ? `${id}-err` : hint ? `${id}-hint` : undefined;
  const inputType = revealable ? (revealed ? "text" : "password") : type;

  return (
    <div className={className}>
      {label && (
        <label htmlFor={id} className="mb-1.5 block text-sm font-medium text-fg/90">
          {label}
        </label>
      )}
      <div className="relative">
        <input
          ref={ref}
          id={id}
          type={inputType}
          aria-invalid={error ? true : undefined}
          aria-describedby={describedBy}
          className={`h-11 w-full rounded-xl border bg-surface px-3.5 text-[15px] text-fg placeholder:text-subtle transition-colors focus:outline-none focus-visible:outline-none ${
            error ? "border-danger/70 focus:border-danger" : "border-line-strong hover:border-subtle/60 focus:border-accent"
          } ${revealable ? "pr-11" : ""} ${inputClassName}`}
          {...rest}
        />
        {revealable && (
          <button
            type="button"
            onClick={() => setRevealed((v) => !v)}
            aria-label={revealed ? "Hide password" : "Show password"}
            className="absolute inset-y-0 right-0 flex w-11 items-center justify-center text-subtle hover:text-fg"
          >
            {revealed ? <EyeOffIcon size={18} /> : <EyeIcon size={18} />}
          </button>
        )}
      </div>
      {error ? (
        <p id={`${id}-err`} className="mt-1.5 text-sm text-danger">
          {error}
        </p>
      ) : hint ? (
        <p id={`${id}-hint`} className="mt-1.5 text-sm text-subtle">
          {hint}
        </p>
      ) : null}
    </div>
  );
});

export default TextField;
