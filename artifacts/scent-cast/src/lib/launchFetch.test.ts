import test from "node:test";
import assert from "node:assert/strict";
import { ApiUnavailableError } from "./apiFetch.ts";
import { searchFragrances } from "./fragranceApi.ts";
import { launchApiFetch, launchFetch } from "./launchFetch.ts";

test("session headers reach only the app API and preserve explicit credentials", async () => {
  const originalFetch = globalThis.fetch;
  const oldWindow = Object.getOwnPropertyDescriptor(globalThis, "window");
  const oldStorage = Object.getOwnPropertyDescriptor(
    globalThis,
    "localStorage",
  );
  const seen: Headers[] = [];
  Object.defineProperty(globalThis, "window", {
    configurable: true,
    value: {
      location: {
        href: "https://scentbeam.com/",
        origin: "https://scentbeam.com",
      },
    },
  });
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    value: { getItem: () => "test-session" },
  });
  globalThis.fetch = async (_input, init) => {
    seen.push(new Headers(init?.headers));
    return new Response("{}");
  };
  try {
    await launchFetch("/api/search-scent");
    await launchFetch("https://engine.example/api/search");
    await launchFetch("https://scentbeam.com/assets/image.png");
    await launchFetch("/api/search-scent", {
      headers: { Authorization: "Bearer explicit" },
    });
    assert.deepEqual(
      seen.map((h) => h.get("Authorization")),
      ["Bearer test-session", null, null, "Bearer explicit"],
    );
  } finally {
    globalThis.fetch = originalFetch;
    if (oldWindow) Object.defineProperty(globalThis, "window", oldWindow);
    else Reflect.deleteProperty(globalThis, "window");
    if (oldStorage)
      Object.defineProperty(globalThis, "localStorage", oldStorage);
    else Reflect.deleteProperty(globalThis, "localStorage");
  }
});

test("the engine client keeps raw failures, screens get one plain outage", async (t) => {
  const stub = (name: string, value: unknown) => {
    const old = Object.getOwnPropertyDescriptor(globalThis, name);
    Object.defineProperty(globalThis, name, { configurable: true, writable: true, value });
    t.after(() => {
      if (old) Object.defineProperty(globalThis, name, old);
      else Reflect.deleteProperty(globalThis, name);
    });
  };
  stub("window", {
    location: { href: "https://scentbeam.com/", origin: "https://scentbeam.com" },
  });
  stub("localStorage", { getItem: () => null, setItem: () => {} });

  const page = new Response("<!DOCTYPE html>", {
    headers: { "content-type": "text/html" },
  });
  stub("fetch", async () => page);
  assert.equal(await launchFetch("/api/engine/fragrances/search"), page);
  assert.equal((await launchApiFetch("/api/wardrobe")).status, 503);

  const dropped = new TypeError("Failed to fetch");
  stub("fetch", async () => {
    throw dropped;
  });
  await assert.rejects(launchFetch("/api/engine/fragrances/search"), dropped);
  await assert.rejects(launchApiFetch("/api/wardrobe"), ApiUnavailableError);

  // Search leans on that raw error to offer the built-in list while offline.
  const { results } = await searchFragrances("sauvage");
  assert.ok(results.some((result) => result.origin === "bundled"));
});
