"use client";

import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { Wordmark } from "@/components/brand";
import { questionnaire } from "@/content/questions";
import { site } from "@/content/site";
import type { Role } from "@/lib/auth";
import { MAX_PERSON_NAME, MIN_PERSON_NAME, cleanPersonName } from "@/lib/person_name";

const NAME_RULE = `Enter your name, ${MIN_PERSON_NAME} to ${MAX_PERSON_NAME} characters.`;

export function PasswordGate({ role }: { role: Role }) {
  const router = useRouter();
  const [name, setName] = useState("");
  const [password, setPassword] = useState("");
  const [shown, setShown] = useState(false);
  const [error, setError] = useState<{ field: "name" | "password"; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const client = role === "client";
  const ready = password.length > 0 && (!client || name.trim().length > 0);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (busy || !ready) return;
    // The client's team signs in by name, so each answer can say who added it.
    const person = client ? cleanPersonName(name) : null;
    if (client && !person) {
      setError({ field: "name", text: NAME_RULE });
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(client ? { role, name: person, password } : { role, password }),
      });
      if (res.ok) {
        router.refresh();
        return;
      }
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      if (res.status === 400) setError({ field: client ? "name" : "password", text: client ? NAME_RULE : "Something went wrong. Please try again." });
      else setError({ field: "password", text: data.error ?? "Something went wrong. Please try again." });
    } catch {
      setError({ field: "password", text: "No connection. Check your internet and try again." });
    } finally {
      setBusy(false);
    }
  }

  const nameError = error?.field === "name";
  const passwordError = error?.field === "password";

  return (
    <main className="gate">
      <form onSubmit={submit} className="gate_card" noValidate>
        <Wordmark className="gate_wordmark" />
        <p className="gate_eyebrow">{client ? site.client : "Team sign-in"}</p>
        <h1 className="gate_title">{questionnaire.title}</h1>
        <p className="gate_hint">{client ? site.password_hint : "Enter the review password."}</p>
        {client ? (
          <>
            <label className="visually_hidden" htmlFor="name">
              Your name
            </label>
            <input
              id="name"
              name="name"
              type="text"
              autoComplete="name"
              autoFocus
              value={name}
              onChange={(e) => {
                setName(e.target.value);
                if (error) setError(null);
              }}
              className={`gate_input ${nameError ? "is_error" : ""}`.trim()}
              placeholder="Your name"
              maxLength={MAX_PERSON_NAME}
              aria-invalid={nameError ? true : undefined}
              aria-describedby={nameError ? "gate_error" : undefined}
            />
          </>
        ) : null}
        <label className="visually_hidden" htmlFor="password">
          Password
        </label>
        <div className="gate_password">
          <input
            id="password"
            name="password"
            type={shown ? "text" : "password"}
            autoComplete="current-password"
            autoCapitalize="off"
            autoCorrect="off"
            spellCheck={false}
            autoFocus={!client}
            value={password}
            onChange={(e) => {
              setPassword(e.target.value);
              if (error) setError(null);
            }}
            className={`gate_input ${passwordError ? "is_error" : ""}`.trim()}
            placeholder="Password"
            maxLength={200}
            aria-invalid={passwordError ? true : undefined}
            aria-describedby={passwordError ? "gate_error" : undefined}
          />
          {/* A real button that never submits. Holding the pointer down does not take the
              focus, so the caret stays in the box while the person checks what they typed. */}
          <button
            type="button"
            className="show_btn gate_show"
            aria-pressed={shown}
            aria-controls="password"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => setShown((s) => !s)}
          >
            {shown ? "Hide" : "Show"}
          </button>
        </div>
        <button type="submit" className="btn btn_primary btn_block" disabled={busy || !ready}>
          {busy ? "Checking" : "Continue"}
        </button>
        <p className="gate_error" id="gate_error" role="alert" aria-live="polite">
          {error?.text ?? ""}
        </p>
      </form>
    </main>
  );
}
