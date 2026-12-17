"use client";

import { useDeferredValue, useMemo, useState } from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { db } from "@/lib/db";
import { noteName } from "./FileTree";

export function Home({ repo, onOpen, onBrowse }: {
  repo: string;
  onOpen: (path: string) => void;
  onBrowse: () => void;
}) {
  const [query, setQuery] = useState("");
  const search = useDeferredValue(query.trim().toLowerCase());
  const notes = useLiveQuery(() => db.files.filter((file) =>
    !file.deleted && file.isText && /\.md$/i.test(file.path)
    && !file.path.split("/").some((part) => part.startsWith(".")),
  ).toArray(), []);
  const matches = useMemo(() => {
    if (!search || !notes) return [];
    return notes.flatMap((note) => {
      const name = noteName(note.path).toLowerCase();
      const contentAt = note.content.toLowerCase().indexOf(search);
      const score = name === search ? 0 : name.startsWith(search) ? 1
        : name.includes(search) ? 2 : note.path.toLowerCase().includes(search) ? 3
          : contentAt >= 0 ? 4 : -1;
      if (score < 0) return [];
      const start = Math.max(0, contentAt - 45);
      return [{ path: note.path, score, preview: `${start ? "…" : ""}${note.content.slice(start, start + 160).replace(/\s+/g, " ")}` }];
    }).sort((a, b) => a.score - b.score || a.path.localeCompare(b.path));
  }, [notes, search]);
  const pending = query.trim().toLowerCase() !== search;

  return (
    <div className="flex h-full flex-col overflow-y-auto px-5 pb-24 pt-8">
      <section className="mx-auto my-auto w-full max-w-2xl py-6" aria-labelledby="home-title">
        <div className="mb-7 text-center">
          <p className="mb-2 truncate text-sm font-medium text-[var(--muted-strong)]">{repo}</p>
          <h1 id="home-title" className="text-3xl font-semibold tracking-tight sm:text-4xl">Find a thought.</h1>
          <p className="mt-3 text-[var(--muted-strong)]">Your notes, one search away.</p>
        </div>
        <form role="search" onSubmit={(event) => {
          event.preventDefault();
          if (!pending && matches[0]) onOpen(matches[0].path);
        }}>
          <label htmlFor="home-search" className="sr-only">Search your vault</label>
          <div className="flex items-center gap-3 rounded-2xl border border-[var(--border)] bg-[var(--panel)] px-5 shadow-sm focus-within:border-[var(--accent)] focus-within:ring-2 focus-within:ring-[var(--selection)]">
            <svg aria-hidden="true" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" className="shrink-0 text-[var(--accent)]">
              <circle cx="10.5" cy="10.5" r="6.5" /><path d="m16 16 5 5" />
            </svg>
            <input id="home-search" type="search" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search your notes…" autoComplete="off" enterKeyHint="search" aria-controls="home-results" className="min-w-0 flex-1 bg-transparent py-5 text-lg outline-none placeholder:text-[var(--muted)] sm:text-xl" />
          </div>
        </form>
        {query.trim() ? (
          <div id="home-results" className="mt-4" aria-busy={pending || !notes}>
            <p role="status" className="mb-2 px-2 text-sm text-[var(--muted-strong)]">
              {!notes || pending ? "Searching…" : matches.length ? `${matches.length} ${matches.length === 1 ? "note" : "notes"}${matches.length > 50 ? " · showing first 50" : ""}` : "No matching notes. Try another word."}
            </p>
            <div className="max-h-[40dvh] overflow-y-auto rounded-xl border border-[var(--border)] divide-y divide-[var(--border)]">
              {!pending && matches.slice(0, 50).map((note) => (
                <button key={note.path} onClick={() => onOpen(note.path)} className="block w-full px-4 py-3 text-left hover:bg-[var(--hover)] focus-visible:bg-[var(--hover)] focus-visible:outline-[var(--accent)]">
                  <div className="truncate font-medium">{noteName(note.path)}</div>
                  <div className="truncate text-xs text-[var(--muted-strong)]">{note.path}</div>
                  {note.preview && <p className="mt-1 truncate text-sm text-[var(--muted-strong)]">{note.preview}</p>}
                </button>
              ))}
            </div>
          </div>
        ) : (
          <div className="mt-5 text-center">
            <p className="text-sm text-[var(--muted)]">Search by title, folder, or anything inside a note.</p>
            <button onClick={onBrowse} className="mt-3 rounded-lg px-4 py-2 text-sm text-[var(--accent)] hover:bg-[var(--hover)]">Browse all notes</button>
          </div>
        )}
      </section>
    </div>
  );
}
