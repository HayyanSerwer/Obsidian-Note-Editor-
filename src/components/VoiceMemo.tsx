"use client";

import { useEffect, useRef, useState } from "react";
import { attachmentUrl, MAX_VOICE_BYTES } from "@/lib/attachments";
import { keepRecordingAwake, type RecordingWakeStatus } from "@/lib/recording-wake-lock";

export const voiceTime = (seconds: number) => `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, "0")}`;

export function AudioPlayer({ src, active = true, durationHint = 0 }: { src: string; active?: boolean; durationHint?: number }) {
  const audio = useRef<HTMLAudioElement>(null);
  const [playing, setPlaying] = useState(false);
  const [time, setTime] = useState(0);
  const [duration, setDuration] = useState(durationHint);
  const [error, setError] = useState("");
  useEffect(() => { if (!active) audio.current?.pause(); }, [active]);
  return (
    <div className="rounded-2xl bg-[var(--input)] px-3 py-2">
      <audio ref={audio} src={src} preload="metadata" onTimeUpdate={(e) => setTime(e.currentTarget.currentTime)}
        onLoadedMetadata={(e) => setDuration(Number.isFinite(e.currentTarget.duration) ? e.currentTarget.duration : durationHint)}
        onDurationChange={(e) => setDuration(Number.isFinite(e.currentTarget.duration) ? e.currentTarget.duration : durationHint)}
        onPlay={() => setPlaying(true)} onPause={() => setPlaying(false)} onEnded={() => setPlaying(false)}
        onError={() => setError("This browser couldn't play the recording. You can download it below.")} />
      <div className="flex items-center gap-3">
        <button type="button" aria-label={playing ? "Pause voice memo" : "Play voice memo"} onClick={() => {
          if (playing) audio.current?.pause();
          else void audio.current?.play().catch(() => setError("Playback unavailable. Download the recording below."));
        }} className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[var(--accent)] text-[var(--accent-foreground)]">
          <svg aria-hidden="true" width="16" height="16" viewBox="0 0 16 16" fill="currentColor">{playing ? <path d="M4 3h3v10H4zM9 3h3v10H9z" /> : <path d="m5 2 9 6-9 6z" />}</svg>
        </button>
        <input aria-label="Voice memo playback position" type="range" min="0" max={duration || Math.max(time, 1)} step="0.1" value={time} disabled={!duration} onChange={(e) => {
          if (audio.current) audio.current.currentTime = Number(e.target.value);
          setTime(Number(e.target.value));
        }} className="min-w-0 flex-1 accent-[var(--accent)]" />
        <span className="shrink-0 text-xs tabular-nums text-[var(--muted-strong)]">{voiceTime(playing || time ? time : duration)}</span>
      </div>
      {error && <p role="alert" className="mt-2 text-xs text-[var(--error)]">{error} <a href={src} download="voice-memo" className="underline">Download audio</a></p>}
    </div>
  );
}

export function SavedVoiceMemo({ path }: { path: string }) {
  const [source, setSource] = useState<{ path: string; url: string | null } | null>(null);
  useEffect(() => {
    let cancelled = false;
    void attachmentUrl(path).then((url) => { if (!cancelled) setSource({ path, url }); })
      .catch(() => { if (!cancelled) setSource({ path, url: null }); });
    return () => { cancelled = true; };
  }, [path]);
  if (source?.path !== path) return <p className="text-xs text-[var(--muted)]">Loading voice memo…</p>;
  return source.url ? <AudioPlayer key={source.url} src={source.url} /> : <p className="text-xs text-[var(--muted)]">Voice memo unavailable offline. Reopen when connected to download it.</p>;
}

export function useVoiceRecorder(active: boolean) {
  const recorder = useRef<MediaRecorder | null>(null);
  const stream = useRef<MediaStream | null>(null);
  const generation = useRef(0);
  const mounted = useRef(false);
  const [recording, setRecording] = useState<Blob | null>(null);
  const [url, setUrl] = useState<string | null>(null);
  const [state, setState] = useState<"idle" | "requesting" | "recording" | "stopping">("idle");
  const [seconds, setSeconds] = useState(0);
  const [wakeStatus, setWakeStatus] = useState<RecordingWakeStatus>("requesting");
  const [error, setError] = useState("");

  function stop() {
    if (recorder.current?.state === "recording") {
      setState("stopping");
      recorder.current.stop();
      stream.current?.getTracks().forEach((track) => track.stop());
    }
  }

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      if (recorder.current?.state === "recording") recorder.current.stop();
      stream.current?.getTracks().forEach((track) => track.stop());
    };
  }, []);

  useEffect(() => {
    if (!active) {
      generation.current++;
      // Stop on close, retaining the completed recording in the draft.
      if (recorder.current?.state === "recording") recorder.current.stop();
      stream.current?.getTracks().forEach((track) => track.stop());
    }
  }, [active]);

  useEffect(() => {
    if (!recording) return;
    const next = URL.createObjectURL(recording);
    setUrl(next); // eslint-disable-line react-hooks/set-state-in-effect
    return () => URL.revokeObjectURL(next);
  }, [recording]);

  useEffect(() => {
    if (state !== "recording") return;
    const started = Date.now();
    const timer = setInterval(() => {
      setSeconds(Math.floor((Date.now() - started) / 1000));
      if (Date.now() - started >= 5 * 60_000) stop();
    }, 250);
    return () => clearInterval(timer);
  }, [state]);

  useEffect(() => {
    if (state !== "recording") return;
    return keepRecordingAwake(navigator.wakeLock, document, setWakeStatus);
  }, [state]);

  async function start() {
    if (recorder.current || state !== "idle") return;
    setError("");
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined") {
      setError("Voice recording needs a supported browser and HTTPS (or localhost).");
      return;
    }
    const attempt = ++generation.current;
    setState("requesting");
    let acquired: MediaStream | null = null;
    try {
      acquired = await navigator.mediaDevices.getUserMedia({ audio: true });
      if (!mounted.current || generation.current !== attempt) {
        acquired.getTracks().forEach((track) => track.stop());
        if (mounted.current) setState("idle");
        return;
      }
      stream.current = acquired;
      const mimeType = ["audio/mp4", "audio/webm;codecs=opus", "audio/ogg;codecs=opus", "audio/webm"].find((type) => MediaRecorder.isTypeSupported(type));
      if (!mimeType) throw new Error("This browser does not support a compatible recording format.");
      const next = new MediaRecorder(acquired, { mimeType, audioBitsPerSecond: 64_000 });
      recorder.current = next;
      const chunks: Blob[] = [];
      let size = 0;
      let failed = false;
      next.ondataavailable = (event) => {
        if (event.data.size) { chunks.push(event.data); size += event.data.size; }
        if (size >= MAX_VOICE_BYTES && next.state === "recording") stop();
      };
      next.onerror = () => {
        failed = true;
        if (mounted.current) setError("Recording failed. Please try again.");
        if (next.state !== "inactive") next.stop();
        acquired?.getTracks().forEach((track) => track.stop());
      };
      next.onstop = () => {
        acquired?.getTracks().forEach((track) => track.stop());
        recorder.current = null;
        if (!mounted.current) return;
        setState("idle");
        const blob = new Blob(chunks, { type: next.mimeType });
        if (failed) return;
        if (!blob.size || blob.size > MAX_VOICE_BYTES) {
          setError(blob.size ? "Recording exceeded 10 MB. Please try a shorter memo." : "No audio was captured. Please try again.");
          return;
        }
        setRecording(blob);
      };
      setSeconds(0);
      next.start(1000);
      setState("recording");
    } catch (e) {
      acquired?.getTracks().forEach((track) => track.stop());
      recorder.current = null;
      if (!mounted.current) return;
      setState("idle");
      setError(e instanceof DOMException && e.name === "NotAllowedError" ? "Microphone permission was denied. Allow microphone access in your browser to record." : e instanceof Error ? e.message : "Could not start recording.");
    }
  }

  function clear() { setRecording(null); setUrl(null); setError(""); }
  return { recording, url: recording ? url : null, state, seconds, wakeStatus, error, start, stop, clear };
}
