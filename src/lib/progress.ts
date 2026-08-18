import {authFetch, baseUrl} from "./session";

export interface ProgressSnapshot {
  operation_id: string;
  kind: string;
  state: "queued" | "running" | "paused" | "succeeded" | "failed" | "cancelled";
  stage: string;
  completed_units: number;
  total_units?: number;
  last_event_id: number;
  checkpoint?: string;
  message?: string;
  resumable: boolean;
  /** Derived server-side from completed/total. Absent when total is unknown. */
  percent?: number;
}

export interface OperationEvent {
  seq: number;
  state: ProgressSnapshot["state"];
  stage: string;
  completed_units: number;
  total_units?: number;
  checkpoint?: string;
  message?: string;
  at: string;
}

const TERMINAL: ReadonlySet<string> = new Set(["succeeded", "failed", "cancelled"]);

export const isTerminal = (state: string) => TERMINAL.has(state);

export async function getOperation(operationId: string): Promise<ProgressSnapshot> {
  const response = await authFetch(`/v1/operations/${operationId}`);
  if (!response.ok) throw new Error(`Operation lookup failed (${response.status})`);
  return response.json();
}

export async function getEvents(
  operationId: string,
  after = 0,
): Promise<{events: OperationEvent[]; last_event_id: number; has_more: boolean}> {
  const response = await authFetch(`/v1/operations/${operationId}/events?after=${after}`);
  if (!response.ok) throw new Error(`Event replay failed (${response.status})`);
  return response.json();
}

/**
 * Watch an operation's progress.
 *
 * Deliberately not `EventSource`. That API cannot set request headers, so it
 * cannot carry the bearer token this API authenticates with — the usual
 * workaround is putting the token in the query string, which writes credentials
 * into every access log and proxy trace. `fetch()` + `ReadableStream` sends
 * headers normally and parses the same standard SSE the server emits.
 *
 * The cursor is persisted, so a reload resumes rather than replaying from the
 * beginning, and the server is told where to resume via `Last-Event-ID`.
 *
 * Returns a function that stops the watch.
 */
export function watchOperation(
  operationId: string,
  onProgress: (event: OperationEvent) => void,
  onError?: (error: Error) => void,
): () => void {
  const cursorKey = `onrup-operation:${operationId}:cursor`;
  const controller = new AbortController();
  let stopped = false;

  const readCursor = () => Number(localStorage.getItem(cursorKey) ?? 0) || 0;

  void (async () => {
    // Reconnect until the operation ends or the caller stops us. A dropped
    // connection mid-run is normal; the cursor makes resuming lossless.
    while (!stopped) {
      try {
        const response = await authFetch(`/v1/operations/${operationId}/stream`, {
          signal: controller.signal,
          headers: {Accept: "text/event-stream", "Last-Event-ID": String(readCursor())},
        });
        if (!response.ok || !response.body) {
          throw new Error(`Stream failed (${response.status})`);
        }

        const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
        let buffer = "";
        let ended = false;

        while (!stopped) {
          const {done, value} = await reader.read();
          if (done) break;
          buffer += value;

          // SSE frames are separated by a blank line; anything after the last
          // separator is a partial frame and must stay buffered.
          const frames = buffer.split("\n\n");
          buffer = frames.pop() ?? "";

          for (const frame of frames) {
            const dataLines = frame
              .split("\n")
              .filter((l) => l.startsWith("data:"))
              .map((l) => l.slice(5).trim());
            if (dataLines.length === 0) continue;

            try {
              const event = JSON.parse(dataLines.join("\n")) as OperationEvent;
              localStorage.setItem(cursorKey, String(event.seq));
              onProgress(event);
              if (isTerminal(event.state)) ended = true;
            } catch {
              // A keep-alive comment or an unparsable frame is not fatal.
            }
          }
        }

        if (ended || stopped) break;
      } catch (error) {
        if (stopped || controller.signal.aborted) break;
        onError?.(error instanceof Error ? error : new Error("stream failed"));
      }
      // Back off before reconnecting so a persistent failure does not spin.
      await new Promise((resolve) => setTimeout(resolve, 3000));
    }
  })();

  return () => {
    stopped = true;
    controller.abort();
  };
}

/** Clear a finished operation's cursor so a later reuse starts clean. */
export function forgetOperation(operationId: string): void {
  localStorage.removeItem(`onrup-operation:${operationId}:cursor`);
}

// `baseUrl` is re-exported for callers that need to build a URL themselves.
export {baseUrl};
