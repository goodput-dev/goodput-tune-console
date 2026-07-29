export interface ProgressSnapshot {
  operation_id: string;
  stage: string;
  state: "queued" | "running" | "paused" | "succeeded" | "failed" | "cancelled";
  completed_units: number;
  total_units?: number;
  last_event_id: string;
  checkpoint?: string;
  resumable: boolean;
}

const baseUrl =
  import.meta.env.PUBLIC_ONRUP_API_BASE_URL?.replace(/\/$/, "") ??
  "http://localhost:8080";

export function watchOperation(
  operationId: string,
  onProgress: (snapshot: ProgressSnapshot) => void,
): () => void {
  const cursorKey = `onrup-operation:${operationId}:cursor`;
  const cursor = localStorage.getItem(cursorKey);
  const url = new URL(`${baseUrl}/v1/operations/${operationId}/stream`);
  if (cursor) url.searchParams.set("after", cursor);
  const stream = new EventSource(url, {withCredentials: true});

  stream.addEventListener("progress", (event) => {
    const message = event as MessageEvent<string>;
    const snapshot = JSON.parse(message.data) as ProgressSnapshot;
    localStorage.setItem(cursorKey, snapshot.last_event_id);
    onProgress(snapshot);
  });
  return () => stream.close();
}
