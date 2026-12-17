"use client";

import { useEffect, useSyncExternalStore } from "react";

const THEME_KEY = "vault-theme";
const THEME_EVENT = "vault-theme-change";
const getTheme = () => document.documentElement.dataset.theme === "dark";
const serverTheme = () => false;

function subscribe(callback: () => void) {
  const onStorage = (event: StorageEvent) => {
    if (event.key !== THEME_KEY && event.key !== null) return;
    document.documentElement.dataset.theme = event.newValue === "dark" ? "dark" : "light";
    callback();
  };
  window.addEventListener(THEME_EVENT, callback);
  window.addEventListener("storage", onStorage);
  return () => {
    window.removeEventListener(THEME_EVENT, callback);
    window.removeEventListener("storage", onStorage);
  };
}

export function ThemeToggle() {
  const dark = useSyncExternalStore(subscribe, getTheme, serverTheme);
  useEffect(() => {
    document.querySelector('meta[name="theme-color"]')?.setAttribute("content", dark ? "#1e1e1e" : "#ffffff");
  }, [dark]);

  function toggle() {
    const next = getTheme() ? "light" : "dark";
    document.documentElement.dataset.theme = next;
    try { localStorage.setItem(THEME_KEY, next); } catch { /* Still works for this session. */ }
    window.dispatchEvent(new Event(THEME_EVENT));
  }

  return (
    <button type="button" onClick={toggle} aria-label="Dark mode" aria-pressed={dark}
      title={dark ? "Switch to light mode" : "Switch to dark mode"}
      className="shrink-0 rounded-lg p-2.5 text-[var(--muted-strong)] hover:bg-[var(--hover)] focus-visible:outline-2 focus-visible:outline-[var(--accent)]">
      <svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
        {dark ? <><circle cx="12" cy="12" r="4" /><path d="M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.5 1.5m11 11L19 19M5 19l1.5-1.5m11-11L19 5" /></> : <path d="M20.9 13A9 9 0 0 1 11 3.1 9 9 0 1 0 20.9 13Z" />}
      </svg>
    </button>
  );
}
