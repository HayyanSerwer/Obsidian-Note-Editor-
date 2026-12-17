import assert from "node:assert/strict";
import { test } from "node:test";
import { keepRecordingAwake, type RecordingWakeStatus } from "../src/lib/recording-wake-lock";

class Page extends EventTarget {
  visibilityState: DocumentVisibilityState = "visible";
  show(visible: boolean) {
    this.visibilityState = visible ? "visible" : "hidden";
    this.dispatchEvent(new Event("visibilitychange"));
  }
}
class Lock extends EventTarget {
  released = false;
  readonly type = "screen";
  onrelease = null;
  async release() {
    this.released = true;
    this.dispatchEvent(new Event("release"));
  }
}
const tick = () => new Promise<void>((resolve) => setImmediate(resolve));

test("keeps screen awake, reacquires after returning, and releases on stop", async () => {
  const page = new Page();
  const locks: Lock[] = [];
  const statuses: RecordingWakeStatus[] = [];
  const stop = keepRecordingAwake({ request: async (type) => {
    assert.equal(type, "screen");
    const lock = new Lock();
    locks.push(lock);
    return lock;
  } }, page, (status) => statuses.push(status));
  await tick();
  assert.equal(statuses.at(-1), "active");
  page.show(false);
  assert.equal(locks[0].released, true);
  page.show(true);
  await tick();
  assert.equal(locks.length, 2);
  assert.equal(statuses.at(-1), "active");
  stop();
  assert.equal(locks[1].released, true);
  page.show(false);
  page.show(true);
  await tick();
  assert.equal(locks.length, 2);
});

test("a wake lock granted after recording stops is immediately released", async () => {
  const lock = new Lock();
  let grant!: (lock: WakeLockSentinel) => void;
  const statuses: RecordingWakeStatus[] = [];
  const stop = keepRecordingAwake({ request: () => new Promise((resolve) => { grant = resolve; }) }, new Page(), (status) => statuses.push(status));
  stop();
  grant(lock);
  await tick();
  assert.equal(lock.released, true);
  assert.deepEqual(statuses, ["requesting"]);
});

test("unsupported or denied wake locks report unavailability without throwing", async () => {
  for (const api of [undefined, { request: async () => { throw new Error("Denied"); } }]) {
    const statuses: RecordingWakeStatus[] = [];
    const stop = keepRecordingAwake(api, new Page(), (status) => statuses.push(status));
    await tick();
    assert.equal(statuses.at(-1), "unavailable");
    stop();
  }
});

test("system release updates status and a subsequent return retries", async () => {
  const page = new Page();
  const locks: Lock[] = [];
  const statuses: RecordingWakeStatus[] = [];
  const stop = keepRecordingAwake({ request: async () => {
    const lock = new Lock(); locks.push(lock); return lock;
  } }, page, (status) => statuses.push(status));
  await tick();
  await locks[0].release();
  assert.equal(statuses.at(-1), "unavailable");
  page.show(false);
  page.show(true);
  await tick();
  assert.equal(locks.length, 2);
  assert.equal(statuses.at(-1), "active");
  stop();
});
