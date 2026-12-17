export type RecordingWakeStatus = "requesting" | "active" | "unavailable";

/** Hold a screen wake lock for one recording, including after returning to the app. */
export function keepRecordingAwake(
  wakeLock: Pick<WakeLock, "request"> | undefined,
  page: Pick<Document, "visibilityState" | "addEventListener" | "removeEventListener">,
  onStatus: (status: RecordingWakeStatus) => void,
) {
  let disposed = false;
  let pending = false;
  let lock: WakeLockSentinel | null = null;

  async function acquire() {
    if (disposed || pending || lock || page.visibilityState !== "visible") return;
    if (!wakeLock) { onStatus("unavailable"); return; }
    pending = true;
    onStatus("requesting");
    try {
      const next = await wakeLock.request("screen");
      if (disposed || page.visibilityState !== "visible") {
        await next.release();
        return;
      }
      if (next.released) { onStatus("unavailable"); return; }
      lock = next;
      next.addEventListener("release", () => {
        if (lock !== next) return;
        lock = null;
        if (!disposed) onStatus("unavailable");
      }, { once: true });
      onStatus("active");
    } catch {
      if (!disposed) onStatus("unavailable");
    } finally {
      pending = false;
    }
  }

  const onVisibility = () => {
    if (page.visibilityState === "visible") void acquire();
    else {
      const previous = lock;
      lock = null;
      if (previous) void previous.release().catch(() => {});
      if (!disposed) onStatus("unavailable");
    }
  };
  page.addEventListener("visibilitychange", onVisibility);
  void acquire();
  return () => {
    disposed = true;
    page.removeEventListener("visibilitychange", onVisibility);
    const previous = lock;
    lock = null;
    if (previous) void previous.release().catch(() => {});
  };
}
