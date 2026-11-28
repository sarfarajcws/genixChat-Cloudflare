import { useId } from "react";

/** Radio-group style segmented choice. options: [{ value, label }] */
export default function Segmented({ label, value, onChange, options, hint, columns }) {
  const id = useId();
  return (
    <fieldset>
      {label && <legend className="mb-1.5 block text-sm font-medium text-fg/90">{label}</legend>}
      <div
        role="radiogroup"
        aria-describedby={hint ? `${id}-hint` : undefined}
        className="grid gap-1.5"
        style={{ gridTemplateColumns: `repeat(${columns ?? Math.min(options.length, 4)}, minmax(0, 1fr))` }}
      >
        {options.map((o) => {
          const selected = o.value === value;
          return (
            <button
              key={String(o.value)}
              type="button"
              role="radio"
              aria-checked={selected}
              onClick={() => onChange(o.value)}
              className={`min-h-10 rounded-xl border px-2 py-2 text-sm font-medium transition-colors ${
                selected ? "border-accent bg-accent/10 text-fg" : "border-line-strong bg-surface text-muted hover:text-fg"
              }`}
            >
              {o.label}
            </button>
          );
        })}
      </div>
      {hint && (
        <p id={`${id}-hint`} className="mt-1.5 text-sm text-subtle">
          {hint}
        </p>
      )}
    </fieldset>
  );
}

/** Accessible on/off switch with a label and description. */
export function Switch({ checked, onChange, label, description, disabled }) {
  const id = useId();
  return (
    <div className="flex items-start justify-between gap-4">
      <div>
        <label htmlFor={id} className="text-sm font-medium text-fg/90">
          {label}
        </label>
        {description && <p className="mt-0.5 text-sm leading-relaxed text-subtle">{description}</p>}
      </div>
      <button
        id={id}
        type="button"
        role="switch"
        aria-checked={checked}
        disabled={disabled}
        onClick={() => onChange(!checked)}
        className={`relative mt-0.5 inline-flex h-6 w-11 shrink-0 items-center rounded-full border transition-colors disabled:opacity-50 ${
          checked ? "border-primary bg-primary" : "border-line-strong bg-surface-3"
        }`}
      >
        <span className={`inline-block h-4.5 w-4.5 rounded-full bg-white transition-transform ${checked ? "translate-x-5.5" : "translate-x-0.5"}`} />
      </button>
    </div>
  );
}
