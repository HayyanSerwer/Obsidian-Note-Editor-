import "fake-indexeddb/auto";
import assert from "node:assert/strict";
import { after, beforeEach, test } from "node:test";
import { createHash } from "node:crypto";
import { db, createFile, getHeadOid, resetVault, saveContent, setKV } from "../src/lib/db";
import { attachmentUrl, saveVoiceNote } from "../src/lib/attachments";
import { gitBlobSha } from "../src/lib/github";
import { syncNow, syncStatus } from "../src/lib/sync";

const originalFetch = globalThis.fetch;
Object.defineProperty(navigator, "onLine", { value: true, configurable: true });
const bytes = new Uint8Array([0, 255, 128, 1, 200, 10, 0, 42]);
const config = { token: "test-token", owner: "test", repo: "vault", branch: "main" };
const json = (body: unknown) => new Response(JSON.stringify(body), { headers: { "Content-Type": "application/json" } });

beforeEach(async () => {
  globalThis.fetch = originalFetch;
  await resetVault();
  await setKV("config", config);
  await setKV("headOid", "initial");
});
after(async () => { globalThis.fetch = originalFetch; await db.delete(); });

async function capture(type = "audio/webm;codecs=opus") {
  await saveVoiceNote("000 index/Note.md", "**Text after the memo**", new Blob([bytes], { type }));
  const files = await db.files.toArray();
  return { note: files.find((f) => f.isText)!, audio: files.find((f) => !f.isText)! };
}

test("voice memo and Markdown text persist together and can play before sync", async () => {
  const { note, audio } = await capture();
  assert.match(audio.path, /^000 index\/attachments\/Voice memo .*\.webm$/);
  assert.equal(note.content, `![[${audio.path}]]\n\n**Text after the memo**\n`);
  assert.equal(audio.sha, null);
  assert.equal(audio.dirty, true);
  const cached = await db.blobs.get(audio.blobSha!);
  assert.deepEqual(new Uint8Array(await cached!.data.arrayBuffer()), bytes);
  const url = await attachmentUrl(audio.path);
  assert.ok(url?.startsWith("blob:"));
  assert.deepEqual(new Uint8Array(await (await fetch(url!)).arrayBuffer()), bytes);
  const expected = createHash("sha1").update(`blob ${bytes.length}\0`).update(bytes).digest("hex");
  assert.equal(await gitBlobSha(bytes), expected);
});

test("MP4 recordings use the Obsidian-compatible m4a extension", async () => {
  const { audio } = await capture("audio/mp4");
  assert.match(audio.path, /\.m4a$/);
});

test("failed note creation rolls back its audio file and bytes", async () => {
  await createFile("000 index/Note.md", "Keep this");
  await assert.rejects(() => capture(), /already exists/);
  assert.equal(await db.files.count(), 1);
  assert.equal(await db.blobs.count(), 0);
  assert.equal((await db.files.get("000 index/Note.md"))?.content, "Keep this");
});

test("empty recordings are rejected without creating a note", async () => {
  await assert.rejects(() => saveVoiceNote("000 index/Note.md", "", new Blob([], { type: "audio/webm" })), /empty/);
  assert.equal(await db.files.count(), 0);
});

test("sync commits exact binary bytes with Markdown and preserves text typed during upload", async () => {
  const { note, audio } = await capture();
  let committed = false;
  globalThis.fetch = async (input, init) => {
    if (String(input).includes("/commits/")) return json({ sha: "initial", commit: { tree: { sha: "tree" } } });
    const body = JSON.parse(String(init?.body));
    const additions = body.variables.input.fileChanges.additions as { path: string; contents: string }[];
    assert.equal(additions.length, 2);
    assert.deepEqual(new Uint8Array(Buffer.from(additions.find((a) => a.path === audio.path)!.contents, "base64")), bytes);
    assert.equal(Buffer.from(additions.find((a) => a.path === note.path)!.contents, "base64").toString(), note.content);
    await saveContent(note.path, note.content + "More text\n");
    committed = true;
    return json({ data: { createCommitOnBranch: { commit: { oid: "pushed" } } } });
  };
  await syncNow();
  assert.equal(committed, true);
  assert.equal(syncStatus.get().state, "idle");
  assert.equal(await getHeadOid(), "pushed");
  assert.equal((await db.files.get(audio.path))?.dirty, false);
  assert.equal((await db.files.get(audio.path))?.sha, audio.blobSha);
  assert.equal((await db.files.get(note.path))?.dirty, true);
});

test("failed upload keeps both note and recording queued", async () => {
  await capture();
  globalThis.fetch = async (input) => String(input).includes("/commits/")
    ? json({ sha: "initial", commit: { tree: { sha: "tree" } } })
    : new Response("Unavailable", { status: 503 });
  await syncNow();
  assert.equal(syncStatus.get().state, "error");
  assert.equal(await db.files.filter((f) => f.dirty).count(), 2);
  assert.equal(await db.blobs.count(), 1);
  assert.equal(await getHeadOid(), "initial");
});

test("missing audio bytes prevent uploading a note with a broken attachment", async () => {
  await capture();
  await db.blobs.clear();
  let mutations = 0;
  globalThis.fetch = async (input) => {
    if (!String(input).includes("/commits/")) mutations++;
    return json({ sha: "initial", commit: { tree: { sha: "tree" } } });
  };
  await syncNow();
  assert.equal(mutations, 0);
  assert.match(syncStatus.get().error ?? "", /Missing attachment bytes/);
  assert.equal(await db.files.filter((f) => f.dirty).count(), 2);
});

test("another device pulls the embed and downloads the recording on demand", async () => {
  const audioPath = "000 index/attachments/Voice memo remote.m4a";
  const remoteBytes = new Uint8Array([9, 8, 7, 0, 255]);
  const audioSha = await gitBlobSha(remoteBytes);
  const noteText = `![[${audioPath}]]\n\nText underneath\n`;
  const noteSha = await gitBlobSha(noteText);
  let downloads = 0;
  globalThis.fetch = async (input, init) => {
    const url = String(input);
    if (url.includes("/commits/")) return json({ sha: "remote", commit: { tree: { sha: "tree" } } });
    if (url.includes("/git/trees/")) return json({ truncated: false, tree: [
      { type: "blob", path: "000 index/Remote.md", sha: noteSha, size: noteText.length },
      { type: "blob", path: audioPath, sha: audioSha, size: remoteBytes.length },
    ] });
    if (url.includes("/git/blobs/")) { downloads++; return new Response(remoteBytes); }
    const body = JSON.parse(String(init?.body));
    assert.match(body.query, /^query/);
    return json({ data: { repository: { b0: { text: noteText, isTruncated: false } } } });
  };
  await syncNow();
  assert.equal(syncStatus.get().state, "idle");
  assert.equal(downloads, 0);
  assert.equal((await db.files.get("000 index/Remote.md"))?.content, noteText);
  assert.ok(await attachmentUrl(audioPath));
  assert.equal(downloads, 1);
  assert.deepEqual(new Uint8Array(await (await db.blobs.get(audioSha))!.data.arrayBuffer()), remoteBytes);
});

test("a remote binary conflict preserves both recordings and the original note link", async () => {
  const { audio } = await capture();
  const remoteBytes = new Uint8Array([4, 5, 6, 200]);
  const remoteSha = await gitBlobSha(remoteBytes);
  let uploaded: { path: string; contents: string }[] = [];
  globalThis.fetch = async (input, init) => {
    const url = String(input);
    if (url.includes("/commits/")) return json({ sha: "remote", commit: { tree: { sha: "tree" } } });
    if (url.includes("/git/trees/")) return json({ truncated: false, tree: [
      { type: "blob", path: audio.path, sha: remoteSha, size: remoteBytes.length },
    ] });
    if (url.includes("/git/blobs/")) return new Response(remoteBytes);
    uploaded = JSON.parse(String(init?.body)).variables.input.fileChanges.additions;
    return json({ data: { createCommitOnBranch: { commit: { oid: "resolved" } } } });
  };
  await syncNow();
  assert.equal(syncStatus.get().state, "idle");
  const kept = uploaded.find((f) => f.path === audio.path)!;
  const conflict = uploaded.find((f) => f.path.includes("(conflict "))!;
  assert.deepEqual(new Uint8Array(Buffer.from(kept.contents, "base64")), bytes);
  assert.deepEqual(new Uint8Array(Buffer.from(conflict.contents, "base64")), remoteBytes);
  assert.match(conflict.path, /\.webm$/);
  assert.equal(await db.files.filter((f) => f.dirty).count(), 0);
});
