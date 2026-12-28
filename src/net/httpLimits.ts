/**
 * Shared security & resource-bound helpers:
 * - Bounded HTTP response reading (prevents OOM from huge / chunked upstream responses).
 * - O(1) Map-based LRU cache helpers (prevents unbounded memory growth in long-running MCP servers).
 */

export const DEFAULT_MAX_TEXT_RESPONSE_BYTES = 5 * 1024 * 1024; // 5 MiB
export const DEFAULT_MAX_JSON_RESPONSE_BYTES = 10 * 1024 * 1024; // 10 MiB

async function readStreamBytesWithCap(
  res: Response,
  maxBytes: number,
  label: string,
): Promise<Buffer | null> {
  const clHeader = res.headers?.get?.("content-length");
  if (clHeader) {
    const declared = Number(clHeader);
    if (Number.isFinite(declared) && declared > maxBytes) {
      try {
        await res.body?.cancel?.();
      } catch {
        // ignore cancel errors
      }
      throw new Error(`${label} exceeds ${maxBytes} byte safety limit (Content-Length: ${declared})`);
    }
  }

  if (res.body && typeof res.body.getReader === "function") {
    const reader = res.body.getReader();
    const chunks: Uint8Array[] = [];
    let totalBytes = 0;
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        if (!value) continue;
        totalBytes += value.byteLength;
        if (totalBytes > maxBytes) {
          try {
            await reader.cancel();
          } catch {
            // ignore cancel errors
          }
          throw new Error(`${label} exceeded ${maxBytes} byte safety limit`);
        }
        chunks.push(value);
      }
    } finally {
      reader.releaseLock();
    }
    return Buffer.concat(chunks, totalBytes);
  }

  return null;
}

/**
 * Reads a `Response` body as raw bytes while enforcing a hard `maxBytes` cap.
 * Fast-rejects oversized `Content-Length` headers and cancels readable streams once `totalBytes > maxBytes`.
 */
export async function readResponseBytesWithCap(
  res: Response,
  maxBytes = DEFAULT_MAX_JSON_RESPONSE_BYTES,
  label = "HTTP binary response",
): Promise<Buffer> {
  const streamed = await readStreamBytesWithCap(res, maxBytes, label);
  if (streamed !== null) return streamed;

  // Fallback for minimal mock Response objects in unit tests
  const ab = await res.arrayBuffer();
  if (ab.byteLength > maxBytes) {
    throw new Error(`${label} exceeded ${maxBytes} byte safety limit`);
  }
  return Buffer.from(ab);
}

/**
 * Reads a `Response` body as UTF-8 text while enforcing a hard `maxBytes` cap.
 * Fast-rejects oversized `Content-Length` headers and streams chunks when `res.body` is readable
 * so chunked responses cannot OOM the process.
 */
export async function readResponseTextWithCap(
  res: Response,
  maxBytes = DEFAULT_MAX_TEXT_RESPONSE_BYTES,
  label = "HTTP response",
): Promise<string> {
  const streamed = await readStreamBytesWithCap(res, maxBytes, label);
  if (streamed !== null) return streamed.toString("utf8");

  // Fallback for minimal mock Response objects in unit tests
  const text = await res.text();
  if (Buffer.byteLength(text, "utf8") > maxBytes) {
    throw new Error(`${label} exceeded ${maxBytes} byte safety limit`);
  }
  return text;
}

/**
 * Reads and parses a JSON `Response` body with a hard `maxBytes` cap.
 */
export async function readResponseJsonWithCap<T>(
  res: Response,
  maxBytes = DEFAULT_MAX_JSON_RESPONSE_BYTES,
  label = "HTTP JSON response",
): Promise<T> {
  if (!res.body && typeof res.text !== "function" && typeof res.json === "function") {
    const parsed = (await res.json()) as T;
    const serialized = JSON.stringify(parsed);
    if (serialized && Buffer.byteLength(serialized, "utf8") > maxBytes) {
      throw new Error(`${label} exceeded ${maxBytes} byte safety limit`);
    }
    return parsed;
  }
  const text = await readResponseTextWithCap(res, maxBytes, label);
  return JSON.parse(text) as T;
}

/**
 * Inserts/updates a key in a `Map` with O(1) LRU eviction when `map.size` reaches `maxSize`.
 */
export function lruSet<K, V>(map: Map<K, V>, key: K, value: V, maxSize: number): void {
  const cap = Math.max(1, Math.trunc(maxSize));
  if (map.has(key)) {
    map.delete(key);
  } else if (map.size >= cap) {
    const oldest = map.keys().next().value;
    if (oldest !== undefined) map.delete(oldest);
  }
  map.set(key, value);
}

/**
 * Reads a key from a `Map` and refreshes its recency (LRU) if present.
 */
export function lruGet<K, V>(map: Map<K, V>, key: K): V | undefined {
  if (!map.has(key)) return undefined;
  const val = map.get(key)!;
  map.delete(key);
  map.set(key, val);
  return val;
}
