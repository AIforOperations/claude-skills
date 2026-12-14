"use client";

import { useEffect, useRef, useState, type ChangeEvent } from "react";
import { initialOf } from "@/lib/person_name";

// Who added an answer or a file: one small quiet line. On the client's page it reads
// "Added by <name>" and is shown only for another person's entry; on /review it reads
// "<name>, <time>". The name is user input and is only ever rendered as text.
export function AddedBy({ name, at, className = "" }: { name: string; at?: string; className?: string }) {
  const text = at === undefined ? `Added by ${name}` : at ? `${name}, ${at}` : name;
  return (
    <p className={`added_by ${className}`.trim()}>
      <span className="added_by_chip" aria-hidden="true">
        {initialOf(name)}
      </span>
      <span className="added_by_text">{text}</span>
    </p>
  );
}

export function CheckIcon({ className = "" }: { className?: string }) {
  return (
    <svg className={`check_icon ${className}`.trim()} viewBox="0 0 20 20" aria-hidden="true" focusable="false">
      <path d="M5 10.5l3.2 3.2L15 7" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

export function StatusPill({ state }: { state: "open" | "done" | "answered" }) {
  const label = state === "done" ? "Done" : state === "answered" ? "Answered" : "Open";
  return (
    <span className={`status_pill ${state === "open" ? "" : "is_done"}`.trim()}>
      {state === "open" ? null : <CheckIcon />}
      {label}
    </span>
  );
}

export function DoneButton({
  label,
  on,
  onToggle,
  readOnly,
}: {
  label: string;
  on: boolean;
  onToggle: () => void;
  readOnly: boolean;
}) {
  if (readOnly) {
    return (
      <span className={`done_state ${on ? "is_on" : ""}`.trim()}>
        <span className="done_state_box">{on ? <CheckIcon /> : null}</span>
        <span>{label}</span>
      </span>
    );
  }
  return (
    <button type="button" className={`done_btn ${on ? "is_on" : ""}`.trim()} aria-pressed={on} onClick={onToggle}>
      <span className="done_btn_box">
        <CheckIcon />
      </span>
      <span>{label}</span>
    </button>
  );
}

// Re-measures when the text changes, and when a masked field is shown or hidden (discs and
// glyphs wrap differently).
function useAutoGrow(value: string, shown = true) {
  const ref = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${el.scrollHeight}px`;
  }, [value, shown]);
  return ref;
}

export function GrowingTextarea({
  id,
  value,
  onChange,
  readOnly,
  ariaLabel,
  placeholder,
  compact = false,
}: {
  id: string;
  value: string;
  onChange: (next: string) => void;
  readOnly: boolean;
  ariaLabel?: string;
  placeholder?: string;
  compact?: boolean;
}) {
  const ref = useAutoGrow(value);

  if (readOnly) {
    return value.trim() ? (
      <div className="answer_ro" id={id}>
        {value}
      </div>
    ) : (
      <div className="answer_ro is_empty" id={id}>
        No answer yet
      </div>
    );
  }

  return (
    <textarea
      ref={ref}
      id={id}
      name={id}
      className={`textarea ${compact ? "is_compact" : ""}`.trim()}
      rows={1}
      value={value}
      aria-label={ariaLabel}
      placeholder={placeholder ?? "Your answer"}
      onChange={(e: ChangeEvent<HTMLTextAreaElement>) => onChange(e.target.value)}
      maxLength={20000}
      spellCheck
    />
  );
}

// A single-line answer at a fixed width (an address, a number).
export function ShortInput({
  id,
  value,
  onChange,
  readOnly,
  ariaLabel,
}: {
  id: string;
  value: string;
  onChange: (next: string) => void;
  readOnly: boolean;
  ariaLabel: string;
}) {
  if (readOnly) {
    return value.trim() ? (
      <div className="answer_ro answer_ro_short" id={id}>
        {value}
      </div>
    ) : (
      <div className="answer_ro answer_ro_short is_empty" id={id}>
        No answer yet
      </div>
    );
  }
  return (
    <input
      id={id}
      name={id}
      type="text"
      className="input input_short"
      value={value}
      aria-label={ariaLabel}
      onChange={(e) => onChange(e.target.value)}
      maxLength={300}
      autoComplete="off"
    />
  );
}

const MASK = "•".repeat(10);

// Sign-in details: masked like a password field, with a Show toggle. Saved like any other
// answer and shown masked on /review too.
export function SecretField({
  id,
  value,
  onChange,
  readOnly,
  ariaLabel,
  multiline,
}: {
  id: string;
  value: string;
  onChange: (next: string) => void;
  readOnly: boolean;
  ariaLabel: string;
  multiline: boolean;
}) {
  const [shown, setShown] = useState(false);
  const ref = useAutoGrow(value, shown);
  const toggle = (
    <button
      type="button"
      className="show_btn"
      aria-pressed={shown}
      aria-controls={id}
      onClick={() => setShown((s) => !s)}
    >
      {shown ? "Hide" : "Show"}
    </button>
  );

  if (readOnly) {
    if (!value.trim()) {
      return (
        <div className={`answer_ro is_empty ${multiline ? "" : "answer_ro_short"}`.trim()} id={id}>
          No answer yet
        </div>
      );
    }
    return (
      <div className={`secret_wrap ${multiline ? "" : "is_short"}`.trim()}>
        <div className={`answer_ro ${multiline ? "" : "answer_ro_short"} ${shown ? "" : "is_masked"}`.trim()} id={id}>
          {shown ? value : MASK}
        </div>
        {toggle}
      </div>
    );
  }

  if (multiline) {
    return (
      <div className="secret_wrap">
        <textarea
          ref={ref}
          id={id}
          name={id}
          className={`textarea ${shown ? "" : "is_masked"}`.trim()}
          rows={1}
          value={value}
          aria-label={ariaLabel}
          placeholder="Email and password"
          onChange={(e: ChangeEvent<HTMLTextAreaElement>) => onChange(e.target.value)}
          maxLength={20000}
          autoComplete="off"
          autoCapitalize="off"
          autoCorrect="off"
          spellCheck={false}
        />
        {toggle}
      </div>
    );
  }

  return (
    <div className="secret_wrap is_short">
      <input
        id={id}
        name={id}
        type={shown ? "text" : "password"}
        className="input"
        value={value}
        aria-label={ariaLabel}
        onChange={(e) => onChange(e.target.value)}
        maxLength={300}
        autoComplete="new-password"
        autoCapitalize="off"
        autoCorrect="off"
        spellCheck={false}
      />
      {toggle}
    </div>
  );
}
