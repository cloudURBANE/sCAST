import test, { type TestContext } from "node:test";
import assert from "node:assert/strict";
import {
  API_UNAVAILABLE_MESSAGE,
  ApiUnavailableError,
  apiFetch,
  readableErrorMessage,
} from "./apiFetch.ts";

function stubFetch(t: TestContext, impl: typeof fetch): void {
  const original = globalThis.fetch;
  globalThis.fetch = impl;
  t.after(() => {
    globalThis.fetch = original;
  });
}

const html = (status: number) =>
  new Response("<!DOCTYPE html><html></html>", {
    status,
    headers: { "content-type": "text/html; charset=utf-8" },
  });
const json = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", ...headers },
  });

test("a web page sent with status 200 is not a successful delete", async (t) => {
  stubFetch(t, async () => html(200));
  const res = await apiFetch("/api/wardrobe/1", { method: "DELETE" });
  assert.equal(res.ok, false);
  assert.equal(res.status, 503);
  assert.deepEqual(await res.json(), { error: API_UNAVAILABLE_MESSAGE });
});

test("proxy pages, dead hosting and bare server faults read as one outage", async (t) => {
  const answers: Array<[Response, number]> = [
    [html(502), 502],
    [json({ message: "Application not found" }, 404, { "x-railway-fallback": "true" }), 503],
    [json({ error: "Internal Server Error" }, 500), 500],
    [new Response("upstream connect error", { status: 503 }), 503],
  ];
  for (const [answer, status] of answers) {
    stubFetch(t, async () => answer);
    const res = await apiFetch("/api/community/posts");
    assert.equal(res.status, status);
    assert.deepEqual(await res.json(), { error: API_UNAVAILABLE_MESSAGE });
  }
});

test("the API's own answers pass through untouched", async (t) => {
  const answers = [
    json([{ id: "1" }]),
    json({ error: "That name is taken." }, 409),
    json({ error: "Not Found" }, 404),
    json({ error: "Image search is paused." }, 503),
    json({ status: "failed", retryAt: 5 }, 503),
    new Response(null, { status: 304 }),
  ];
  for (const answer of answers) {
    stubFetch(t, async () => answer);
    assert.equal(await apiFetch("/api/anything"), answer);
  }
});

test("a dropped connection is an outage, a cancelled request is not", async (t) => {
  stubFetch(t, async () => {
    throw new TypeError("Failed to fetch");
  });
  await assert.rejects(apiFetch("/api/wardrobe"), ApiUnavailableError);

  stubFetch(t, (_input, init) => {
    return new Promise((_resolve, reject) => {
      init?.signal?.addEventListener("abort", () => reject(init.signal?.reason));
    });
  });
  const controller = new AbortController();
  const pending = apiFetch("/api/wardrobe", { signal: controller.signal });
  controller.abort();
  await assert.rejects(pending, { name: "AbortError" });
});

test("a read that never answers gives up; a write is left to finish", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const signals: Array<AbortSignal | null | undefined> = [];
  stubFetch(t, (_input, init) => {
    signals.push(init?.signal);
    return new Promise((_resolve, reject) => {
      init?.signal?.addEventListener("abort", () => reject(init.signal?.reason));
    });
  });
  const read = apiFetch("/api/wardrobe");
  void apiFetch("/api/reimagine-bottle-image", { method: "POST" });
  t.mock.timers.tick(20_000);
  await assert.rejects(read, ApiUnavailableError);
  assert.equal(signals[1], undefined);
});

test("only text written for people reaches the screen", () => {
  const fallback = "Search is unavailable.";
  const technical = [
    new TypeError("Failed to fetch"),
    new SyntaxError("Unexpected token '<', \"<!DOCTYPE \"... is not valid JSON"),
    new Error("Load failed"),
    new Error("Fragrance engine request failed: 502"),
    new Error("Fragrance engine request failed"),
    new DOMException("Fragrance engine request timed out", "TimeoutError"),
    new Error("Application not found"),
    new Error("Application failed to respond"),
    new Error("<!DOCTYPE html><html><body>502 Bad Gateway</body></html>"),
    new Error("Upload failed (HTTP 500)"),
    new Error("Mission request failed (404)."),
    new Error(" "),
    "boom",
  ];
  for (const err of technical) assert.equal(readableErrorMessage(err, fallback), fallback);
  for (const message of [
    "You have used 400 of 500 searches this month.",
    API_UNAVAILABLE_MESSAGE,
  ]) {
    assert.equal(readableErrorMessage(new Error(message), fallback), message);
  }
});
