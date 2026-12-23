import { useCallback, useEffect, useId, useRef, useState, type ReactNode, type CSSProperties } from "react";
import { I } from "../icons";
import { dateLabel } from "../../lib/format";
import { haptic } from "../../lib/ui/perf";
import { useT } from "../../lib/i18n";
import { errorText } from "./states";

export function useSubmit<A extends unknown[]>(action: (...args: A) => Promise<unknown>, failure = "Couldn't save that. Try again.") {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const lock = useRef(false);
  const latest = useRef(action);
  latest.current = action;
  const run = useCallback(
    async (...args: A): Promise<boolean> => {
      if (lock.current) return false;
      lock.current = true;
      setBusy(true);
      setError("");
      try {
        await latest.current(...args);
        return true;
      } catch (e) {
        setError(errorText(e, failure));
        return false;
      } finally {
        lock.current = false;
        setBusy(false);
      }
    },
    [failure],
  );
  return { busy, error, setError, run };
}

export function useUnsavedChanges(dirty: boolean) {
  useEffect(() => {
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = "";
    };
    addEventListener("beforeunload", warn);
    return () => removeEventListener("beforeunload", warn);
  }, [dirty]);
}

export function Field({
  label,
  value,
  onChange,
  type = "text",
  placeholder,
  stack,
  inputMode,
  prefix,
  big,
  autoFocus,
  maxLength,
  autoComplete,
  id: fixedId,
  invalid,
  describedBy,
  onBlur,
  onKeyEvent,
  inputRef,
  trailing,
  enterKeyHint = "next",
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  type?: string;
  placeholder?: string;
  stack?: boolean;
  inputMode?: "numeric" | "tel" | "email" | "text" | "decimal";
  prefix?: string;
  big?: boolean;
  autoFocus?: boolean;
  maxLength?: number;
  autoComplete?: string;
  id?: string;
  invalid?: boolean;
  describedBy?: string;
  onBlur?: () => void;
  onKeyEvent?: (e: React.KeyboardEvent<HTMLInputElement>) => void;
  inputRef?: React.Ref<HTMLInputElement>;
  trailing?: ReactNode;
  enterKeyHint?: "next" | "done" | "go" | "send";
}) {
  const randomId = useRef(`f${Math.random().toString(36).slice(2, 8)}`).current;
  const id = fixedId ?? randomId;
  const t = useT();
  placeholder = placeholder && t(placeholder);
  return (
    <div className={`field ${stack || big ? "stack" : ""} ${big ? "big" : ""}`}>
      <label htmlFor={id}>{t(label)}</label>
      <div className="hstack" style={{ flex: 1, gap: 4 }}>
        {prefix && <span className="prefix">{prefix}</span>}
        {type === "textarea" ? (
          <textarea id={id} value={value} placeholder={placeholder} onChange={(e) => onChange(e.target.value)} maxLength={maxLength} />
        ) : type === "date" ? (
          <span className={`date-pill${value ? "" : " empty"}`}>
            <span className="date-pill-text" aria-hidden="true">
              {value ? dateLabel(value, true) : t("Choose a date")}
            </span>
            <input
              id={id}
              type="date"
              value={value}
              autoFocus={autoFocus}
              onChange={(e) => onChange(e.target.value)}
              onClick={(e) => {
                if (!matchMedia("(pointer: fine)").matches) return;
                try {
                  e.currentTarget.showPicker?.();
                } catch {}
              }}
            />
          </span>
        ) : (
          <input
            id={id}
            type={type}
            value={value}
            placeholder={placeholder}
            inputMode={inputMode}
            autoFocus={autoFocus}
            maxLength={maxLength}
            autoComplete={autoComplete}
            enterKeyHint={enterKeyHint}
            ref={inputRef}
            aria-invalid={invalid || undefined}
            aria-describedby={describedBy || undefined}
            onBlur={onBlur}
            onKeyDown={onKeyEvent}
            onKeyUp={onKeyEvent}
            onChange={(e) => onChange(e.target.value)}
          />
        )}
        {trailing}
      </div>
    </div>
  );
}

export function SelectField<T extends string | number>({
  label,
  value,
  onChange,
  options,
}: {
  label: string;
  value: T;
  onChange: (v: T) => void;
  options: { value: T; label: string }[];
}) {
  const id = useRef(`s${Math.random().toString(36).slice(2, 8)}`).current;
  const t = useT();
  return (
    <div className="field">
      <label htmlFor={id}>{t(label)}</label>
      <select
        id={id}
        value={String(value)}
        onChange={(e) => {
          const o = options.find((x) => String(x.value) === e.target.value);
          if (o) onChange(o.value);
        }}
      >
        {options.map((o) => (
          <option key={String(o.value)} value={String(o.value)}>
            {t(o.label)}
          </option>
        ))}
      </select>
    </div>
  );
}

export function MenuPicker<T extends string | number>({
  label,
  value,
  onChange,
  options,
  active = false,
}: {
  label: string;
  value: T;
  onChange: (v: T) => void;
  options: { value: T; label: string }[];
  active?: boolean;
}) {
  const t = useT();
  const current = options.find((o) => o.value === value) ?? options[0];
  return (
    <label className={`menu-picker${active ? " active" : ""}`}>
      <span className="menu-picker-value">{current?.label ?? ""}</span>
      <I.chevUD className="menu-picker-chev" />
      <select
        aria-label={t(label)}
        value={String(value)}
        onChange={(e) => {
          const o = options.find((x) => String(x.value) === e.target.value);
          if (o) {
            haptic("tap");
            onChange(o.value);
          }
        }}
      >
        {options.map((o) => (
          <option key={String(o.value)} value={String(o.value)}>
            {o.label}
          </option>
        ))}
      </select>
    </label>
  );
}

export function Toggle({
  label,
  sub,
  checked,
  onChange,
  disabled = false,
  reason,
}: {
  label: string;
  sub?: string;
  checked: boolean;
  onChange: (v: boolean) => void;
  disabled?: boolean;
  reason?: string;
}) {
  const t = useT();
  const id = useId();
  const note = disabled && reason ? reason : sub;
  return (
    <label className={`row toggle-row${disabled ? " is-disabled" : ""}${checked ? " is-on" : ""}`}>
      <span className="grow">
        <span className="title" style={{ display: "block" }}>
          {t(label)}
        </span>
        {note && (
          <span id={`${id}-note`} className="sub" style={{ display: "block", whiteSpace: "normal" }}>
            {disabled && reason && <I.lock className="toggle-lock" aria-hidden="true" />}
            {t(note)}
          </span>
        )}
      </span>
      <span className="switch-state" aria-hidden="true">
        {t(checked ? "On" : "Off")}
      </span>
      <span className="switch">
        <input
          type="checkbox"
          role="switch"
          aria-label={t(label)}
          aria-describedby={note ? `${id}-note` : undefined}
          checked={checked}
          disabled={disabled}
          onChange={(e) => {
            haptic(e.target.checked ? "toggleOn" : "toggleOff");
            onChange(e.target.checked);
          }}
        />
        <span />
      </span>
    </label>
  );
}

export function Segmented<T extends string>({
  value,
  onChange,
  options,
  label,
}: {
  value: T;
  onChange: (v: T) => void;
  options: { value: T; label: string }[];
  label: string;
}) {
  const i = Math.max(
    0,
    options.findIndex((o) => o.value === value),
  );
  const t = useT();
  return (
    <div className="seg" role="group" aria-label={t(label)} style={{ "--n": options.length, "--i": i } as CSSProperties}>
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          aria-pressed={o.value === value}
          onClick={() => {
            if (o.value !== value) haptic("nav");
            onChange(o.value);
          }}
        >
          {t(o.label)}
        </button>
      ))}
    </div>
  );
}

export function FormError({ text }: { text: string }) {
  const t = useT();
  return text ? (
    <div className="form-error" role="alert">
      {t(text)}
    </div>
  ) : null;
}
