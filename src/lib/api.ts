export type DataAssetKind =
  | "training_full"
  | "training_seed"
  | "evaluation_full"
  | "evaluation_seed";

export interface UploadSession {
  upload_id: string;
  asset_id: string;
  part_size: number;
  expires_at: string;
}

export interface UploadPart {
  part_number: number;
  url: string;
  headers?: Record<string, string>;
}

export interface CompletedPart {
  part_number: number;
  etag: string;
}

const baseUrl =
  import.meta.env.PUBLIC_ONRUP_API_BASE_URL?.replace(/\/$/, "") ??
  "http://localhost:8080";

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(`${baseUrl}${path}`, {
    credentials: "include",
    ...init,
    headers: {
      "Content-Type": "application/json",
      ...init?.headers,
    },
  });
  if (!response.ok) {
    const body = await response.json().catch(() => null);
    throw new Error(body?.error?.message ?? `Request failed (${response.status})`);
  }
  return response.json() as Promise<T>;
}

export async function createUpload(
  file: File,
  kind: DataAssetKind,
): Promise<UploadSession> {
  return request("/v1/data-assets/uploads", {
    method: "POST",
    body: JSON.stringify({
      name: file.name,
      kind,
      content_type: file.type || "application/octet-stream",
      size_bytes: file.size,
    }),
  });
}

export async function getPartUrl(
  uploadId: string,
  partNumber: number,
): Promise<UploadPart> {
  return request(`/v1/data-assets/uploads/${uploadId}/parts`, {
    method: "POST",
    body: JSON.stringify({part_number: partNumber}),
  });
}

export async function completeUpload(
  uploadId: string,
  parts: CompletedPart[],
): Promise<{asset_id: string; operation_id: string}> {
  return request(`/v1/data-assets/uploads/${uploadId}/complete`, {
    method: "POST",
    body: JSON.stringify({parts}),
  });
}

export async function uploadFile(
  file: File,
  kind: DataAssetKind,
  onProgress: (completed: number, total: number) => void,
): Promise<{asset_id: string; operation_id: string}> {
  const session = await createUpload(file, kind);
  const partCount = Math.ceil(file.size / session.part_size);
  const completed: CompletedPart[] = [];

  for (let index = 0; index < partCount; index += 1) {
    const partNumber = index + 1;
    const signed = await getPartUrl(session.upload_id, partNumber);
    const start = index * session.part_size;
    const body = file.slice(start, Math.min(start + session.part_size, file.size));
    const response = await fetch(signed.url, {
      method: "PUT",
      body,
      headers: signed.headers,
    });
    if (!response.ok) throw new Error(`Part ${partNumber} failed`);
    const etag = response.headers.get("etag");
    if (!etag) throw new Error("Storage did not expose the part ETag");
    completed.push({part_number: partNumber, etag});
    localStorage.setItem(
      `onrup-upload:${session.upload_id}`,
      JSON.stringify({session, completed, name: file.name, size: file.size, kind}),
    );
    onProgress(Math.min(start + body.size, file.size), file.size);
  }

  const result = await completeUpload(session.upload_id, completed);
  localStorage.removeItem(`onrup-upload:${session.upload_id}`);
  return result;
}
