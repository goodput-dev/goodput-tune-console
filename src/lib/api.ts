import {apiJson, authFetch} from "./session";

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
  expires_in: number;
}

export interface CompletedPart {
  part_number: number;
  etag: string;
}

export interface UploadStatus {
  upload_id: string;
  asset_id: string;
  part_size: number;
  part_count: number;
  size_bytes: number;
  expires_at: string;
  uploaded_parts: Array<{part_number: number; etag: string; size: number}>;
}

// ---- identity ----

export interface Me {
  id: string;
  email: string;
  display_name: string;
  role: string;
  credit_balance_cents: number;
}

export const getMe = () => apiJson<Me>("/v1/me");

// ---- billing ----

export interface Entitlement {
  plan_id: string;
  plan_name: string;
  subscription_status: string | null;
  allows_compute: boolean;
  spend_limit_cents: number;
  reserved_cents: number;
  settled_cents: number;
  available_cents: number;
}

export interface Usage {
  period_start: string;
  period_end: string;
  settled_cents: number;
  reserved_cents: number;
  pending_meter_events: number;
}

export const getEntitlement = () => apiJson<Entitlement>("/v1/billing/entitlement");
export const getUsage = () => apiJson<Usage>("/v1/billing/usage");

// ---- datasets ----

export interface DatasetFormat {
  id: string;
  target_format: string;
  state: string;
  s3_prefix: string;
}

export interface DatasetSummary {
  id: string;
  name: string;
  state: string;
  source_format: string;
  created_at: string;
  formats: DatasetFormat[];
}

export const listDatasets = () => apiJson<DatasetSummary[]>("/v1/datasets");

// ---- resumable upload ----

const RESUME_PREFIX = "onrup-upload:";

export interface ResumeRecord {
  upload_id: string;
  asset_id: string;
  part_size: number;
  name: string;
  size: number;
  kind: DataAssetKind;
  completed: CompletedPart[];
}

export function pendingUploads(): ResumeRecord[] {
  const out: ResumeRecord[] = [];
  for (let i = 0; i < localStorage.length; i += 1) {
    const key = localStorage.key(i);
    if (!key?.startsWith(RESUME_PREFIX)) continue;
    try {
      out.push(JSON.parse(localStorage.getItem(key) ?? "") as ResumeRecord);
    } catch {
      localStorage.removeItem(key);
    }
  }
  return out;
}

export async function createUpload(file: File, kind: DataAssetKind): Promise<UploadSession> {
  return apiJson<UploadSession>("/v1/data-assets/uploads", {
    method: "POST",
    body: JSON.stringify({
      name: file.name,
      kind,
      content_type: file.type || "application/octet-stream",
      size_bytes: file.size,
    }),
  });
}

export async function getPartUrl(uploadId: string, partNumber: number): Promise<UploadPart> {
  return apiJson<UploadPart>(`/v1/data-assets/uploads/${uploadId}/parts`, {
    method: "POST",
    body: JSON.stringify({part_number: partNumber}),
  });
}

export async function getUploadStatus(uploadId: string): Promise<UploadStatus> {
  return apiJson<UploadStatus>(`/v1/data-assets/uploads/${uploadId}`);
}

export async function completeUpload(
  uploadId: string,
  parts: CompletedPart[],
): Promise<{asset_id: string; operation_id: string}> {
  return apiJson(`/v1/data-assets/uploads/${uploadId}/complete`, {
    method: "POST",
    body: JSON.stringify({parts}),
  });
}

export async function abortUpload(uploadId: string): Promise<void> {
  await authFetch(`/v1/data-assets/uploads/${uploadId}`, {method: "DELETE"});
  localStorage.removeItem(`${RESUME_PREFIX}${uploadId}`);
}

/**
 * Upload a file in presigned parts, resuming a prior attempt when one exists.
 *
 * Parts already stored are read back from the *server* rather than trusted from
 * localStorage: a browser crash can leave the local record behind the truth,
 * and completing with a stale ETag fails the whole multipart upload after every
 * byte has already been transferred.
 */
export async function uploadFile(
  file: File,
  kind: DataAssetKind,
  onProgress: (completedBytes: number, totalBytes: number) => void,
  options: {resumeUploadId?: string; signal?: AbortSignal} = {},
): Promise<{asset_id: string; operation_id: string}> {
  let uploadId: string;
  let partSize: number;
  let completed: CompletedPart[] = [];

  if (options.resumeUploadId) {
    const status = await getUploadStatus(options.resumeUploadId);
    if (status.size_bytes !== file.size) {
      throw new Error("This file does not match the upload being resumed.");
    }
    uploadId = status.upload_id;
    partSize = status.part_size;
    completed = status.uploaded_parts.map((p) => ({
      part_number: p.part_number,
      etag: p.etag,
    }));
  } else {
    const session = await createUpload(file, kind);
    uploadId = session.upload_id;
    partSize = session.part_size;
  }

  const partCount = Math.ceil(file.size / partSize);
  const done = new Set(completed.map((p) => p.part_number));
  const persist = () => {
    const record: ResumeRecord = {
      upload_id: uploadId,
      asset_id: uploadId,
      part_size: partSize,
      name: file.name,
      size: file.size,
      kind,
      completed,
    };
    localStorage.setItem(`${RESUME_PREFIX}${uploadId}`, JSON.stringify(record));
  };

  const report = () => onProgress(Math.min(done.size * partSize, file.size), file.size);
  report();

  for (let index = 0; index < partCount; index += 1) {
    const partNumber = index + 1;
    if (done.has(partNumber)) continue;
    if (options.signal?.aborted) throw new Error("Upload cancelled");

    const signed = await getPartUrl(uploadId, partNumber);
    const start = index * partSize;
    const body = file.slice(start, Math.min(start + partSize, file.size));

    // The presigned URL points straight at object storage, so this is
    // deliberately a bare fetch: attaching the Onrup bearer token would hand it
    // to the storage provider, and the signature is the authorization here.
    const response = await fetch(signed.url, {
      method: "PUT",
      body,
      signal: options.signal,
    });
    if (!response.ok) throw new Error(`Part ${partNumber} failed (${response.status})`);

    const etag = response.headers.get("etag");
    if (!etag) {
      throw new Error(
        "Storage did not expose the part ETag. The bucket's CORS policy must " +
          "list ETag under ExposeHeaders.",
      );
    }

    completed.push({part_number: partNumber, etag});
    done.add(partNumber);
    persist();
    report();
  }

  completed.sort((a, b) => a.part_number - b.part_number);
  const result = await completeUpload(uploadId, completed);
  localStorage.removeItem(`${RESUME_PREFIX}${uploadId}`);
  return result;
}
