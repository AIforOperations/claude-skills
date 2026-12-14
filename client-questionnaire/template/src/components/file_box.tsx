"use client";

import { useCallback, useEffect, useRef, useState, type DragEvent, type ReactNode } from "react";
import {
  ACCEPT_ATTRIBUTE,
  LIMIT_TEXT,
  MAX_FILES_PER_ITEM,
  buildUploadPath,
  formatSize,
  precheckFile,
  typeForName,
  type StoredFile,
} from "@/lib/files";

export type UploadMode = "blob" | "local";

type Pending = { key: string; name: string; percent: number };

type FilesResult = { updatedAt: string | null; files: StoredFile[] };

export function downloadHref(pathname: string): string {
  return `/api/files/download?pathname=${encodeURIComponent(pathname)}`;
}

async function readError(res: Response, fallback: string): Promise<string> {
  try {
    const body = (await res.json()) as { error?: unknown };
    return typeof body.error === "string" ? body.error : fallback;
  } catch {
    return fallback;
  }
}

// Local file mode: raw bytes to the dev-only route, with progress.
function putLocal(pathname: string, file: File, onProgress: (percent: number) => void): Promise<void> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("PUT", `/api/files/local?pathname=${encodeURIComponent(pathname)}`);
    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable) onProgress(Math.round((e.loaded / e.total) * 100));
    };
    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) return resolve();
      let message = "The upload did not finish. Try again.";
      try {
        const body = JSON.parse(xhr.responseText) as { error?: unknown };
        if (typeof body.error === "string") message = body.error;
      } catch {
        // keep the default message
      }
      reject(new Error(message));
    };
    xhr.onerror = () => reject(new Error("The upload did not finish. Check the connection and try again."));
    xhr.send(file);
  });
}

// The token route's own refusals, which read well; the store's internal errors do not.
const KNOWN_ERRORS = [LIMIT_TEXT.tooBig, LIMIT_TEXT.itemFull, "This file is empty.", "Unknown file.", "Sign in first"];

// Blob mode: straight from the browser to the private store, so large files never pass
// through a server function.
async function putBlob(pathname: string, file: File, onProgress: (percent: number) => void): Promise<void> {
  const { upload } = await import("@vercel/blob/client");
  try {
    await upload(pathname, file, {
      access: "private",
      handleUploadUrl: "/api/files/token",
      clientPayload: JSON.stringify({ name: file.name, size: file.size }),
      contentType: typeForName(file.name) ?? undefined,
      // Single put only: the store enforces the token's size cap on it, not on multipart.
      multipart: false,
      onUploadProgress: (e) => onProgress(Math.round(e.percentage)),
    });
  } catch (err) {
    const raw = err instanceof Error ? err.message : "";
    const known = KNOWN_ERRORS.some((m) => raw.includes(m));
    throw new Error(known ? raw.replace(/^Vercel Blob:\s*/i, "") : "The upload did not finish. Try again.");
  }
}

export function FileBox({
  itemId,
  files,
  readOnly,
  unavailable = false,
  primary,
  mode,
  onFiles,
  byLine,
}: {
  itemId: string;
  files: StoredFile[];
  readOnly: boolean;
  unavailable?: boolean;
  primary: boolean;
  mode: UploadMode;
  onFiles: (result: FilesResult) => void;
  // The line that says who attached a file, when the page wants one under that row.
  byLine?: (file: StoredFile) => ReactNode;
}) {
  const [pending, setPending] = useState<Pending[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);
  const [confirming, setConfirming] = useState<string | null>(null);
  const [removing, setRemoving] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const countRef = useRef(files.length);

  useEffect(() => {
    countRef.current = files.length;
  }, [files.length]);

  useEffect(() => {
    if (!confirming) return;
    const t = window.setTimeout(() => setConfirming(null), 4000);
    return () => window.clearTimeout(t);
  }, [confirming]);

  const uploadOne = useCallback(
    async (file: File) => {
      const problem = precheckFile(itemId, file.name, file.size, countRef.current);
      if (problem) {
        setError(`${file.name}: ${problem}`);
        return;
      }
      countRef.current += 1;
      const pathname = buildUploadPath(itemId, file.name);
      const key = pathname;
      setPending((p) => [...p, { key, name: file.name, percent: 0 }]);
      const progress = (percent: number) => setPending((p) => p.map((x) => (x.key === key ? { ...x, percent } : x)));
      try {
        if (mode === "local") await putLocal(pathname, file, progress);
        else await putBlob(pathname, file, progress);
        // The store's own callback also lists the file, but never on localhost, and adding
        // twice is harmless, so the browser always reports the finished upload.
        let res: Response | null = null;
        for (let attempt = 0; attempt < 3; attempt++) {
          res = await fetch("/api/files", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ pathname, name: file.name }),
          });
          if (res.status !== 503) break;
          await new Promise((r) => setTimeout(r, 800 * (attempt + 1)));
        }
        if (!res || !res.ok) throw new Error(res ? await readError(res, "Could not save the file. Try again.") : "Could not save the file.");
        onFiles((await res.json()) as FilesResult);
      } catch (err) {
        countRef.current -= 1;
        setError(`${file.name}: ${err instanceof Error ? err.message : "The upload did not finish. Try again."}`);
      } finally {
        setPending((p) => p.filter((x) => x.key !== key));
      }
    },
    [itemId, mode, onFiles],
  );

  const addFiles = useCallback(
    async (list: FileList | null) => {
      if (!list || list.length === 0) return;
      setError(null);
      for (const file of Array.from(list)) await uploadOne(file);
      if (inputRef.current) inputRef.current.value = "";
    },
    [uploadOne],
  );

  const remove = useCallback(
    async (pathname: string) => {
      setConfirming(null);
      setRemoving(pathname);
      setError(null);
      try {
        const res = await fetch("/api/files", {
          method: "DELETE",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ pathname }),
        });
        if (!res.ok) throw new Error(await readError(res, "Could not remove the file. Try again."));
        onFiles((await res.json()) as FilesResult);
      } catch (err) {
        setError(err instanceof Error ? err.message : "Could not remove the file. Try again.");
      } finally {
        setRemoving(null);
      }
    },
    [onFiles],
  );

  // The file list could not be read: show why, and offer nothing that would change it.
  if (unavailable) {
    return (
      <div className="field files_field" data-item={itemId}>
        <span className="field_label">{readOnly ? "Attached files" : "Attach files"}</span>
        <p className="files_note">Files could not be loaded just now. Reload the page to see or add files.</p>
      </div>
    );
  }

  if (readOnly) {
    if (files.length === 0 && !primary) return null;
    return (
      <div className="field files_field">
        <span className="field_label">Attached files</span>
        {files.length === 0 ? (
          <div className="answer_ro is_empty">No file attached</div>
        ) : (
          <ul className="file_list">
            {files.map((f) => (
              <li key={f.pathname} className="file_row">
                <FileGlyph />
                <a className="file_name" href={downloadHref(f.pathname)} download={f.name}>
                  {f.name}
                </a>
                <span className="file_meta num">{formatSize(f.size)}</span>
                <a className="link_btn file_action" href={downloadHref(f.pathname)} download={f.name}>
                  Download
                </a>
                {byLine?.(f)}
              </li>
            ))}
          </ul>
        )}
      </div>
    );
  }

  const full = files.length + pending.length >= MAX_FILES_PER_ITEM;
  const busy = pending.length > 0;
  const onDrop = (e: DragEvent<HTMLLabelElement>) => {
    e.preventDefault();
    setDragging(false);
    if (!full) void addFiles(e.dataTransfer.files);
  };

  return (
    <div className="field files_field" data-item={itemId}>
      <span className="field_label">
        Attach files{primary ? null : <span className="optional"> (optional)</span>}
      </span>
      {primary ? <p className="files_hint">Upload the file here. Raw exports are fine.</p> : null}

      {files.length > 0 || pending.length > 0 ? (
        <ul className="file_list">
          {files.map((f) => (
            <li
              key={f.pathname}
              className={`file_row ${removing === f.pathname ? "is_busy" : ""} ${confirming === f.pathname ? "is_confirming" : ""}`.replace(/\s+/g, " ").trim()}
            >
              <FileGlyph />
              <a className="file_name" href={downloadHref(f.pathname)} download={f.name}>
                {f.name}
              </a>
              <span className="file_meta num">{formatSize(f.size)}</span>
              {removing === f.pathname ? (
                <span className="file_meta">Removing</span>
              ) : confirming === f.pathname ? (
                <button type="button" className="link_btn file_action is_danger" onClick={() => void remove(f.pathname)}>
                  Confirm remove
                </button>
              ) : (
                <button
                  type="button"
                  className="link_btn file_action"
                  onClick={() => setConfirming(f.pathname)}
                  aria-label={`Remove ${f.name}`}
                >
                  Remove
                </button>
              )}
              {byLine?.(f)}
            </li>
          ))}
          {pending.map((p) => (
            <li key={p.key} className="file_row is_pending">
              <FileGlyph />
              <span className="file_name">{p.name}</span>
              <span className="file_meta num">{p.percent < 100 ? `Uploading ${p.percent}%` : "Checking"}</span>
              <span className="file_bar" aria-hidden="true">
                <span style={{ width: `${p.percent}%` }} />
              </span>
            </li>
          ))}
        </ul>
      ) : null}

      {error ? (
        <p className="files_error" role="alert">
          {error}
        </p>
      ) : null}

      {full ? (
        <p className="files_note">{LIMIT_TEXT.itemFullNote}</p>
      ) : (
        <label
          className={`file_drop ${dragging ? "is_dragging" : ""} ${busy ? "is_busy" : ""}`.trim()}
          onDragOver={(e) => {
            e.preventDefault();
            setDragging(true);
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={onDrop}
        >
          <input
            ref={inputRef}
            type="file"
            multiple
            accept={ACCEPT_ATTRIBUTE}
            className="visually_hidden"
            onChange={(e) => void addFiles(e.target.files)}
            aria-label={`Attach files to ${itemId.toUpperCase()}`}
          />
          <span className="file_drop_btn">
            <UploadGlyph />
            Choose files
          </span>
          <span className="file_drop_text">or drop them here</span>
          <span className="file_drop_meta">{LIMIT_TEXT.dropMeta}</span>
        </label>
      )}
    </div>
  );
}

function FileGlyph() {
  return (
    <svg className="file_glyph" viewBox="0 0 20 20" aria-hidden="true" focusable="false">
      <path
        d="M6 2.75h5.2L15.25 6.8v9.95a.5.5 0 0 1-.5.5h-8.75a.5.5 0 0 1-.5-.5V3.25a.5.5 0 0 1 .5-.5Z M11 2.9V7h4.1"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.4"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function UploadGlyph() {
  return (
    <svg className="upload_glyph" viewBox="0 0 20 20" aria-hidden="true" focusable="false">
      <path d="M10 13V4M6.5 7.5 10 4l3.5 3.5M4 13.5v2a.75.75 0 0 0 .75.75h10.5A.75.75 0 0 0 16 15.5v-2" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}
