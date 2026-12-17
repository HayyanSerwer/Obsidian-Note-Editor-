import { createFile, db, getConfig } from "./db";
import { getBlobBytes, gitBlobSha } from "./github";

const MIME: Record<string, string> = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
  svg: "image/svg+xml",
  bmp: "image/bmp",
  avif: "image/avif",
  ico: "image/x-icon",
};

const AUDIO_MIME: Record<string, string> = {
  webm: "audio/webm", m4a: "audio/mp4", mp4: "audio/mp4", mp3: "audio/mpeg",
  ogg: "audio/ogg", oga: "audio/ogg", wav: "audio/wav", aac: "audio/aac",
};

const ext = (path: string) => path.slice(path.lastIndexOf(".") + 1).toLowerCase();
export const isAudioPath = (path: string) => ext(path) in AUDIO_MIME;
export const isImagePath = (path: string) => ext(path) in MIME;

// Object URLs by blob sha, shared across notes for the life of the page.
const urls = new Map<string, Promise<string | null>>();

/**
 * Object URL for an image or audio attachment in the vault. Downloaded from GitHub on first use and
 * kept in IndexedDB, so it's available offline afterwards. Null if the file is
 * unknown, or offline and not cached yet.
 */
export async function imageUrl(path: string): Promise<string | null> {
  const file = await db.files.get(path);
  if (!file || file.deleted) return null;
  const sha = file.blobSha ?? file.sha;
  if (!sha) return null;
  let url = urls.get(sha);
  if (!url) {
    url = loadAttachment(sha, MIME[ext(path)] ?? AUDIO_MIME[ext(path)] ?? "application/octet-stream");
    urls.set(sha, url);
    // Don't cache failures: retry next time (e.g. once back online).
    void url.then((u) => u === null && urls.delete(sha), () => urls.delete(sha));
  }
  return url;
}

async function loadAttachment(sha: string, type: string): Promise<string | null> {
  const cached = await db.blobs.get(sha);
  if (cached) return URL.createObjectURL(cached.data.slice(0, cached.data.size, type));
  const cfg = await getConfig();
  if (!cfg) return null;
  try {
    const data = new Blob([await getBlobBytes(cfg, sha)], { type });
    await db.blobs.put({ sha, data });
    return URL.createObjectURL(data);
  } catch {
    return null;
  }
}

export const attachmentUrl = imageUrl;

export const MAX_VOICE_BYTES = 10 * 1024 * 1024;

/** Store the note and recording atomically, before scheduling any network work. */
export async function saveVoiceNote(path: string, text: string, recording: Blob) {
  if (!recording.size) throw new Error("The recording is empty. Please record it again.");
  if (recording.size > MAX_VOICE_BYTES) throw new Error("This recording is too large (10 MB maximum).");
  const type = recording.type.split(";")[0];
  const extension = Object.entries(AUDIO_MIME).find(([, mime]) => mime === type)?.[0];
  if (!extension) throw new Error(`Unsupported recording format: ${type}`);
  const folder = path.slice(0, path.lastIndexOf("/"));
  const audioPath = `${folder}/attachments/Voice memo ${crypto.randomUUID()}.${extension}`;
  const sha = await gitBlobSha(new Uint8Array(await recording.arrayBuffer()));
  await db.transaction("rw", db.files, db.blobs, async () => {
    await db.blobs.put({ sha, data: recording });
    await db.files.add({
      path: audioPath, sha: null, blobSha: sha, isText: false,
      content: "", base: "", dirty: true, deleted: false, updatedAt: Date.now(),
    });
    await createFile(path, `![[${audioPath}]]\n\n${text.trim()}\n`);
  });
}
