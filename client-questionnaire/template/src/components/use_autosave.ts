"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { AnswersDocument, AnswerValues } from "@/lib/answers";

export type SaveStatus = "idle" | "saving" | "saved" | "error" | "signed_out";

const DEBOUNCE_MS = 800;
const RETRY_BASE_MS = 2000;
const RETRY_MAX_MS = 30000;
// Browsers refuse keepalive requests with bodies above 64 KiB.
const KEEPALIVE_MAX_BYTES = 60000;

// Later values win and move to the end, so an exclusive group (A7) replays in click order.
function addPatch(target: AnswerValues, patch: AnswerValues): void {
  for (const [id, value] of Object.entries(patch)) {
    delete target[id];
    target[id] = value;
  }
}

// Collects patches, sends them 800 ms after the last change, retries with backoff when the
// request fails, and flushes at once when the page is hidden or the connection returns.
// onSaved gets the document each successful save returns, so the page can follow what the
// server stored (who added what), not what it guesses.
export function useAutosave(enabled: boolean, initialUpdatedAt: string | null, onSaved?: (doc: AnswersDocument) => void) {
  const [status, setStatus] = useState<SaveStatus>("idle");
  const [updatedAt, setUpdatedAt] = useState<string | null>(initialUpdatedAt);
  const pendingRef = useRef<AnswerValues>({});
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const inFlightRef = useRef(false);
  const retriesRef = useRef(0);
  const stoppedRef = useRef(false);
  const flushRef = useRef<(opts?: { urgent?: boolean }) => void>(() => {});

  const schedule = useCallback((ms: number) => {
    if (timerRef.current) clearTimeout(timerRef.current);
    timerRef.current = setTimeout(() => {
      timerRef.current = null;
      flushRef.current();
    }, ms);
  }, []);

  const flush = useCallback(
    async (opts: { urgent?: boolean } = {}) => {
      if (!enabled || stoppedRef.current) return;
      // An urgent flush (page closing) sends even while another save is in flight; the
      // server merges patches, so the order of arrival does not matter.
      if (inFlightRef.current && !opts.urgent) {
        schedule(400);
        return;
      }
      const patch = pendingRef.current;
      if (Object.keys(patch).length === 0) return;
      pendingRef.current = {};
      inFlightRef.current = true;
      setStatus("saving");
      const body = JSON.stringify({ values: patch });
      try {
        const res = await fetch("/api/answers", {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body,
          keepalive: opts.urgent === true && body.length < KEEPALIVE_MAX_BYTES,
        });
        if (res.status === 401) {
          // The session is gone. Keep the edits on screen and stop trying.
          const kept = { ...patch };
          addPatch(kept, pendingRef.current);
          pendingRef.current = kept;
          stoppedRef.current = true;
          setStatus("signed_out");
          return;
        }
        if (res.status === 400) {
          // The server refused this patch outright; sending it again cannot help.
          retriesRef.current = 0;
          setStatus("error");
          return;
        }
        if (!res.ok) throw new Error(`save failed: ${res.status}`);
        const doc = (await res.json()) as AnswersDocument;
        setUpdatedAt(doc.updatedAt);
        onSaved?.(doc);
        retriesRef.current = 0;
        setStatus("saved");
      } catch {
        // Put the failed patch back underneath anything typed since, then retry.
        const kept = { ...patch };
        addPatch(kept, pendingRef.current);
        pendingRef.current = kept;
        retriesRef.current += 1;
        setStatus("error");
        schedule(Math.min(RETRY_MAX_MS, RETRY_BASE_MS * 2 ** (retriesRef.current - 1)));
      } finally {
        inFlightRef.current = false;
        if (
          !stoppedRef.current &&
          Object.keys(pendingRef.current).length > 0 &&
          !timerRef.current &&
          retriesRef.current === 0
        ) {
          schedule(DEBOUNCE_MS);
        }
      }
    },
    [enabled, onSaved, schedule],
  );

  useEffect(() => {
    flushRef.current = (opts) => {
      void flush(opts);
    };
  }, [flush]);

  const queue = useCallback(
    (patch: AnswerValues) => {
      if (!enabled || stoppedRef.current) return;
      addPatch(pendingRef.current, patch);
      schedule(DEBOUNCE_MS);
    },
    [enabled, schedule],
  );

  useEffect(() => {
    if (!enabled) return;
    const flushNow = () => {
      if (Object.keys(pendingRef.current).length > 0) {
        if (timerRef.current) clearTimeout(timerRef.current);
        timerRef.current = null;
        flushRef.current({ urgent: true });
      }
    };
    const onVisibility = () => {
      if (document.visibilityState === "hidden") flushNow();
    };
    const onOnline = () => {
      retriesRef.current = 0;
      if (Object.keys(pendingRef.current).length > 0) schedule(0);
    };
    window.addEventListener("pagehide", flushNow);
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("online", onOnline);
    return () => {
      window.removeEventListener("pagehide", flushNow);
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("online", onOnline);
      if (timerRef.current) clearTimeout(timerRef.current);
    };
  }, [enabled, schedule]);

  // A file added or removed is saved by its own request; this shows its time in the bar.
  const markSaved = useCallback((at: string | null) => {
    if (at) setUpdatedAt(at);
  }, []);

  return { status, updatedAt, queue, markSaved };
}
