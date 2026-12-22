// Front door for the SPA's calls to its own API.
//
// When the API is down, something else usually answers for it: the static host
// sends this app's own HTML page with status 200, a proxy sends an HTML error
// page, or the old hosting sends a JSON "Application not found". Taken at face
// value the first one makes a save or a delete look successful, and the others
// put raw server text on screen. Report all of them as one plain failure with a
// readable `error`, so every caller's existing failure path runs instead.

export const API_UNAVAILABLE_MESSAGE =
  "We couldn't reach ScentBeam right now. Please try again shortly.";

// A read with no answer by now would otherwise leave its skeleton up forever.
// Writes have no limit here: image work can legitimately run for minutes.
const READ_TIMEOUT_MS = 20_000;

export class ApiUnavailableError extends Error {
  constructor(cause?: unknown) {
    super(API_UNAVAILABLE_MESSAGE, { cause });
    this.name = "ApiUnavailableError";
  }
}

function isAbort(err: unknown): boolean {
  return (err as { name?: unknown } | null)?.name === "AbortError";
}

function answeredBySomethingElse(res: Response): boolean {
  return (
    (res.headers.get("content-type") ?? "").includes("text/html") ||
    res.headers.get("x-railway-fallback") === "true"
  );
}

/** A 5xx the API could only call "Internal Server Error", or not describe at all. */
async function isUnexplainedFault(res: Response): Promise<boolean> {
  if (res.status < 500) return false;
  const body = (await res.clone().json().catch(() => null)) as { error?: unknown } | null;
  return body === null || body.error === "Internal Server Error";
}

async function fetchWithReadLimit(
  input: RequestInfo | URL,
  init?: RequestInit,
): Promise<Response> {
  const method = (init?.method ?? "GET").toUpperCase();
  if (method !== "GET" && method !== "HEAD") return globalThis.fetch(input, init);

  // One controller serves both the caller's cancel and our own limit, so a
  // cancel still stops the body from downloading after the headers arrive.
  const controller = new AbortController();
  const caller = init?.signal;
  const cancel = () => controller.abort(caller?.reason);
  if (caller?.aborted) cancel();
  else caller?.addEventListener("abort", cancel, { once: true });

  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, READ_TIMEOUT_MS);
  try {
    return await globalThis.fetch(input, { ...init, signal: controller.signal });
  } catch (err) {
    throw timedOut ? new ApiUnavailableError(err) : err;
  } finally {
    clearTimeout(timer);
  }
}

export async function apiFetch(
  input: RequestInfo | URL,
  init?: RequestInit,
): Promise<Response> {
  let res: Response;
  try {
    res = await fetchWithReadLimit(input, init);
  } catch (err) {
    // The caller cancelled on purpose; that is not an outage.
    if (isAbort(err)) throw err;
    throw new ApiUnavailableError(err);
  }
  if (!answeredBySomethingElse(res) && !(await isUnexplainedFault(res))) return res;
  return new Response(JSON.stringify({ error: API_UNAVAILABLE_MESSAGE }), {
    status: res.status >= 500 ? res.status : 503,
    headers: { "content-type": "application/json" },
  });
}

const TECHNICAL_ERRORS = new Set([
  "TypeError",
  "SyntaxError",
  "TimeoutError",
  "FragranceResponseBodyError",
]);
const TECHNICAL_TEXT =
  /^\s*<|(?:HTTP|failed:|failed \()\s*\d{3}|application (?:not found|failed to respond)|internal server error|failed to fetch|load failed|networkerror|engine request failed/i;

/**
 * What to show for a failed request: the server's own explanation when it gave
 * one, otherwise `fallback`. Browser and transport text ("Failed to fetch",
 * "Unexpected token '<'", "… failed: 502", a whole HTML page) never reaches
 * the screen.
 */
export function readableErrorMessage(err: unknown, fallback: string): string {
  if (!(err instanceof Error)) return fallback;
  const message = err.message.trim();
  return !message || TECHNICAL_ERRORS.has(err.name) || TECHNICAL_TEXT.test(message)
    ? fallback
    : message;
}
