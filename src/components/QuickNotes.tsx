"use client";

import { useRef, useState } from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { createFile, db } from "@/lib/db";
import { scheduleSync } from "@/lib/sync";
import { noteName } from "./FileTree";
import { isAudioPath, saveVoiceNote } from "@/lib/attachments";
import { AudioPlayer, SavedVoiceMemo, useVoiceRecorder, voiceTime } from "./VoiceMemo";

// Reuse the vault's existing spelling (for example, "000 - Index").
function indexFolder(paths: string[]) {
  const folders = [...new Set(paths.filter((p) => p.includes("/")).map((p) => p.split("/")[0]))];
  return folders.find((p) => /^000[\s_-]*index$/i.test(p))
    ?? folders.find((p) => p === "000")
    ?? "000 index";
}

export function QuickNotes({ onOpen }: { onOpen: (path: string) => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const saving = useRef(false);
  const [isOpen, setIsOpen] = useState(false);
  const voice = useVoiceRecorder(isOpen);
  const voiceBusy = voice.state !== "idle";
  const [content, setContent] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const data = useLiveQuery(async () => {
    if (!isOpen) return null;
    const files = await db.files.filter((f) => !f.deleted).toArray();
    const folder = indexFolder(files.map((f) => f.path));
    const notes = files
      .filter((f) => f.path.startsWith(`${folder}/`) && /\.md$/i.test(f.path))
      .sort((a, b) => b.updatedAt - a.updatedAt)
      .slice(0, 10)
      .map((f) => {
        const embed = f.content.match(/^!\[\[([^\]\n]+)\]\]/);
        const audioPath = embed && isAudioPath(embed[1]) ? embed[1] : null;
        return { path: f.path, audioPath, preview: (audioPath ? f.content.slice(embed![0].length).trim() : f.content).slice(0, 160) };
      });
    return { folder, notes };
  }, [isOpen]);

  function close() {
    dialog.current?.close();
  }

  async function save() {
    if ((!content.trim() && !voice.recording) || !data || saving.current || voiceBusy) return;
    saving.current = true;
    setBusy(true);
    setError("");
    try {
      const now = new Date();
      const stamp = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")} ${String(now.getHours()).padStart(2, "0")}${String(now.getMinutes()).padStart(2, "0")}${String(now.getSeconds()).padStart(2, "0")}`;
      // Unique filenames keep rapid captures and offline devices from colliding.
      const path = `${data.folder}/Quick note ${stamp} ${crypto.randomUUID()}.md`;
      if (voice.recording) await saveVoiceNote(path, content, voice.recording);
      else await createFile(path, content.trim() + "\n");
      scheduleSync(10_000);
      setContent("");
      voice.clear();
      setMessage("Saved on this device · queued for sync");
      input.current?.focus();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not save your note. Please try again.");
    } finally {
      saving.current = false;
      setBusy(false);
    }
  }

  return (
    <>
      <button
        type="button"
        onClick={() => {
          setIsOpen(true);
          dialog.current?.showModal();
        }}
        aria-haspopup="dialog"
        aria-label="Quick notes"
        className="fixed bottom-[calc(1rem+env(safe-area-inset-bottom))] right-[calc(1rem+env(safe-area-inset-right))] z-20 flex h-12 items-center gap-2 rounded-full bg-[var(--accent)] px-4 text-sm font-semibold text-[var(--accent-foreground)] shadow-lg active:scale-95"
      >
        <svg aria-hidden="true" width="18" height="18" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
          <path d="M11 3H4a1 1 0 0 0-1 1v12a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V9M8 12l1-4 6-6 3 3-6 6-4 1Z" />
        </svg>
        Quick note
      </button>
      <dialog
        ref={dialog}
        onClose={() => setIsOpen(false)}
        aria-labelledby="quick-notes-title"
        className="fixed inset-auto bottom-[calc(1rem+env(safe-area-inset-bottom))] right-[calc(1rem+env(safe-area-inset-right))] m-0 max-h-[85dvh] w-[calc(100vw-2rem)] max-w-sm overflow-y-auto rounded-2xl border border-[var(--border)] bg-[var(--panel)] p-4 text-[var(--foreground)] shadow-xl backdrop:bg-black/40"
      >
        <div className="mb-3 flex items-start justify-between gap-2">
          <div>
            <h2 id="quick-notes-title" className="font-semibold">Quick notes</h2>
            <p className="text-xs text-[var(--muted-strong)]">{data ? `Saved in ${data.folder}` : "Loading…"}</p>
          </div>
          <button type="button" onClick={close} aria-label="Close quick notes" className="rounded-lg px-3 py-2 active:bg-[var(--hover)]">✕</button>
        </div>
        <form onSubmit={(e) => { e.preventDefault(); void save(); }}>
          <div className="mb-3">
            {voice.url ? (
              <div>
                <AudioPlayer key={voice.url} src={voice.url} active={isOpen} durationHint={voice.seconds} />
                <button type="button" disabled={busy} onClick={voice.clear} className="mt-1 px-2 py-1 text-xs text-[var(--muted-strong)]">Remove recording</button>
              </div>
            ) : (
              <button type="button" disabled={busy || voice.state === "requesting" || voice.state === "stopping"} onClick={() => {
                setMessage("");
                if (voice.state === "recording") voice.stop();
                else void voice.start();
              }} className="flex w-full items-center gap-3 rounded-2xl bg-[var(--input)] px-4 py-3 text-sm text-[var(--accent)] disabled:opacity-50">
                <svg aria-hidden="true" width="18" height="18" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round">
                  {voice.state === "recording" ? <rect x="5" y="5" width="10" height="10" rx="1" fill="currentColor" /> : <><rect x="7" y="2" width="6" height="11" rx="3" /><path d="M4 9v1a6 6 0 0 0 12 0V9M10 16v3M7 19h6" /></>}
                </svg>
                <span>{voice.state === "recording" ? `Stop recording · ${voiceTime(voice.seconds)}` : voice.state === "requesting" ? "Waiting for microphone…" : voice.state === "stopping" ? "Finishing recording…" : "Record a voice memo"}</span>
              </button>
            )}
            {voice.state === "recording" && (
              <p role="status" className="mt-2 px-2 text-xs text-[var(--muted-strong)]">
                {voice.wakeStatus === "active"
                  ? "Screen kept awake while recording. Keep this app open; manually locking your phone may interrupt audio."
                  : voice.wakeStatus === "requesting"
                    ? "Keeping the screen awake…"
                    : "Couldn't keep the screen awake. Keep the screen on and this app open while recording."}
              </p>
            )}
            {!voice.recording && <p className="mt-1 px-2 text-xs text-[var(--muted)]">Up to 5 minutes · add text below</p>}
            {voice.error && <p role="alert" className="mt-2 text-sm text-[var(--error)]">{voice.error}</p>}
          </div>
          <label htmlFor="quick-note-content" className="sr-only">Your quick note</label>
          <textarea
            ref={input}
            id="quick-note-content"
            autoFocus
            value={content}
            readOnly={busy}
            onChange={(e) => { setContent(e.target.value); setMessage(""); }}
            onKeyDown={(e) => {
              if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
                e.preventDefault();
                void save();
              }
            }}
            placeholder={voice.recording || voiceBusy ? "Add a thought below your voice memo…" : "Capture a thought…"}
            rows={3}
            className="w-full resize-y rounded-xl bg-[var(--input)] p-3 text-base outline-[var(--accent)] placeholder:text-[var(--muted)]"
          />
          {error && <p role="alert" className="mt-2 text-sm text-[var(--error)]">{error}</p>}
          <div className="mt-2 flex items-center justify-between gap-3">
            <p role="status" className="text-xs text-[var(--muted-strong)]">{message || "Markdown supported"}</p>
            <button type="submit" disabled={busy || voiceBusy || !data || (!content.trim() && !voice.recording)} className="shrink-0 rounded-lg bg-[var(--accent)] px-4 py-2 text-sm font-semibold text-[var(--accent-foreground)] disabled:opacity-50">{busy ? "Saving…" : "Save note"}</button>
          </div>
        </form>
        <div className="mt-4 border-t border-[var(--border)] pt-3">
          <h3 className="mb-2 text-xs font-semibold text-[var(--muted-strong)]">Recent in {data?.folder ?? "index"}</h3>
          {data?.notes.length === 0 && <p className="py-2 text-sm text-[var(--muted)]">Your notes will appear here.</p>}
          {data?.notes.map((note) => (
            <div key={note.path} className="mb-2 rounded-xl border border-[var(--border)] p-2">
              <button type="button" onClick={() => { close(); onOpen(note.path); }} className="block w-full truncate rounded-lg px-1 py-2 text-left text-sm font-medium hover:bg-[var(--hover)]">
                {noteName(note.path).replace(/ [0-9a-f]{8}-[0-9a-f-]{27}$/i, "")}
              </button>
              {note.audioPath && <SavedVoiceMemo path={note.audioPath} />}
              {note.preview && <p className="whitespace-pre-wrap break-words px-1 pb-1 pt-2 text-sm text-[var(--muted-strong)]">{note.preview}</p>}
            </div>
          ))}
        </div>
      </dialog>
    </>
  );
}
