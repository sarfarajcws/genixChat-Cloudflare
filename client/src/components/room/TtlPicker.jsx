import { useEffect, useState } from "react";
import { LIMITS, TTL_PRESETS, TTL_UNITS } from "../../lib/constants.js";
import { ServerIcon } from "../icons/Icons.jsx";
import Segmented from "../ui/Segmented.jsx";

const isPreset = (v) => TTL_PRESETS.some((p) => p.value === v);

function splitCustom(seconds) {
  if (!seconds) return { amount: "30", unit: "minutes" };
  const unit = [...TTL_UNITS].reverse().find((u) => seconds % u.seconds === 0) ?? TTL_UNITS[0];
  return { amount: String(seconds / unit.seconds), unit: unit.id };
}

/** Validates a custom lifetime; returns an error string or null. */
export function customTtlError(amount, unitId) {
  const unit = TTL_UNITS.find((u) => u.id === unitId);
  const n = Number(amount);
  if (!amount || !Number.isInteger(n) || n <= 0) return "Enter a whole number";
  const seconds = n * unit.seconds;
  if (seconds < LIMITS.TTL_MIN_S) return "At least 1 minute";
  if (seconds > LIMITS.TTL_MAX_S) return "At most 7 days";
  return null;
}

/**
 * Message lifetime choice: until everyone leaves / 5 min / 1 h / 24 h / custom.
 * Calls onChange(seconds | null, error | null).
 */
export default function TtlPicker({ value, onChange }) {
  const [mode, setMode] = useState(isPreset(value) ? value : "custom");
  const [custom, setCustom] = useState(() => splitCustom(isPreset(value) ? null : value));

  useEffect(() => {
    if (mode !== "custom") return;
    const error = customTtlError(custom.amount, custom.unit);
    const unit = TTL_UNITS.find((u) => u.id === custom.unit);
    onChange(error ? value : Number(custom.amount) * unit.seconds, error);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode, custom.amount, custom.unit]);

  const choose = (v) => {
    setMode(v);
    if (v !== "custom") onChange(v, null);
  };
  const error = mode === "custom" ? customTtlError(custom.amount, custom.unit) : null;

  return (
    <div>
      <Segmented
        label="Messages disappear"
        value={mode}
        onChange={choose}
        columns={3}
        options={[...TTL_PRESETS.map((p) => ({ value: p.value, label: p.value === null ? "When empty" : p.label })), { value: "custom", label: "Custom" }].map((o, i) => ({
          ...o,
          key: i,
        }))}
      />
      {mode === "custom" && (
        <div className="mt-2 flex items-center gap-2">
          <label className="sr-only" htmlFor="ttl-amount">
            Custom lifetime amount
          </label>
          <input
            id="ttl-amount"
            inputMode="numeric"
            value={custom.amount}
            onChange={(e) => setCustom((c) => ({ ...c, amount: e.target.value.replace(/\D/g, "").slice(0, 5) }))}
            aria-invalid={error ? true : undefined}
            className={`h-11 w-24 rounded-xl border bg-surface px-3 text-[15px] tabular focus:border-accent focus:outline-none ${error ? "border-danger/70" : "border-line-strong"}`}
          />
          <label className="sr-only" htmlFor="ttl-unit">
            Unit
          </label>
          <select
            id="ttl-unit"
            value={custom.unit}
            onChange={(e) => setCustom((c) => ({ ...c, unit: e.target.value }))}
            className="h-11 rounded-xl border border-line-strong bg-surface px-3 text-[15px] focus:border-accent focus:outline-none"
          >
            {TTL_UNITS.map((u) => (
              <option key={u.id} value={u.id}>
                {u.label}
              </option>
            ))}
          </select>
          {error && <span className="text-sm text-danger">{error}</span>}
        </div>
      )}
      <p className="mt-2 flex items-start gap-2 text-xs leading-relaxed text-subtle">
        <ServerIcon size={14} className="mt-0.5 shrink-0" />
        {mode === null
          ? "Messages are erased when the last person leaves (after a 15-second grace period for refreshes)."
          : "A maximum lifetime, not a guarantee: messages also disappear when everyone leaves or when the server restarts or sleeps."}
      </p>
    </div>
  );
}
