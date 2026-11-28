import { forwardRef, useId, useState } from "react";

/**
 * Six-digit input rendered as individual cells. A single real <input> sits on top, so paste,
 * autofill, screen readers and mobile numeric keyboards all behave natively.
 */
const PinInput = forwardRef(function PinInput(
  { label, value, onChange, error, hint, masked = false, autoFocus, name, trailing, disabled },
  ref,
) {
  const id = useId();
  const [focused, setFocused] = useState(false);
  const digits = value.padEnd(6, " ").slice(0, 6).split("");
  const activeIndex = Math.min(value.length, 5);

  return (
    <div>
      <div className="mb-1.5 flex items-center justify-between gap-2">
        <label htmlFor={id} className="text-sm font-medium text-fg/90">
          {label}
        </label>
        {trailing}
      </div>
      <div className="relative">
        <div className="grid grid-cols-6 gap-1.5 sm:gap-2" aria-hidden="true">
          {digits.map((d, i) => {
            const isActive = focused && i === activeIndex && value.length < 6;
            const filled = d !== " ";
            return (
              <div
                key={i}
                className={`flex h-12 items-center justify-center rounded-xl border text-xl font-semibold tabular transition-colors sm:h-13 ${
                  error
                    ? "border-danger/70"
                    : isActive
                      ? "border-accent bg-accent/5"
                      : filled
                        ? "border-line-strong bg-surface-2"
                        : "border-line-strong bg-surface"
                } ${i === 2 ? "mr-1 sm:mr-2" : ""}`}
              >
                {filled ? (masked ? <span className="h-2.5 w-2.5 rounded-full bg-fg" /> : d) : isActive ? (
                  <span className="h-5 w-px animate-pulse bg-accent" />
                ) : null}
              </div>
            );
          })}
        </div>
        <input
          ref={ref}
          id={id}
          name={name}
          value={value}
          disabled={disabled}
          autoFocus={autoFocus}
          onChange={(e) => onChange(e.target.value.replace(/\D/g, "").slice(0, 6))}
          onFocus={() => setFocused(true)}
          onBlur={() => setFocused(false)}
          inputMode="numeric"
          pattern="[0-9]{6}"
          maxLength={6}
          autoComplete="off"
          spellCheck={false}
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? `${id}-err` : hint ? `${id}-hint` : undefined}
          className="absolute inset-0 h-full w-full cursor-text opacity-0"
          style={{ caretColor: "transparent" }}
        />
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

export default PinInput;
