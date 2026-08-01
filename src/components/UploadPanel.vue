<script setup lang="ts">
import {computed, onMounted, ref} from "vue";
import {
  abortUpload,
  pendingUploads,
  uploadFile,
  type DataAssetKind,
  type ResumeRecord,
} from "../lib/api";

const kind = ref<DataAssetKind>("training_full");
const file = ref<File>();
const completed = ref(0);
const status = ref<"idle" | "uploading" | "validating" | "error">("idle");
const message = ref("");
const resumable = ref<ResumeRecord[]>([]);
// Set when the chosen file matches an interrupted upload, so the parts already
// stored are reused instead of re-sent.
const resumeUploadId = ref<string>();

const percent = computed(() =>
  file.value?.size ? Math.round((completed.value / file.value.size) * 100) : 0,
);
const isSeed = computed(() => kind.value.endsWith("_seed"));

function refreshResumable() {
  resumable.value = pendingUploads();
}

onMounted(refreshResumable);

function choose(event: Event) {
  file.value = (event.target as HTMLInputElement).files?.[0];
  completed.value = 0;
  status.value = "idle";
  message.value = "";
  resumeUploadId.value = undefined;

  // An interrupted upload of the same file is resumable. Match on name and
  // exact byte length — the server re-checks the size before accepting a
  // resume, so a wrong guess is rejected rather than corrupting the object.
  const match = resumable.value.find(
    (r) => r.name === file.value?.name && r.size === file.value?.size,
  );
  if (match) {
    resumeUploadId.value = match.upload_id;
    kind.value = match.kind;
    message.value = `Found an interrupted upload of this file — ${match.completed.length} part(s) already stored.`;
  }
}

async function start() {
  if (!file.value) return;
  status.value = "uploading";
  message.value = "";
  try {
    await uploadFile(
      file.value,
      kind.value,
      (done) => {
        completed.value = done;
      },
      {resumeUploadId: resumeUploadId.value},
    );
    status.value = "validating";
    message.value = "Upload sealed. Durable validation is now running.";
    resumeUploadId.value = undefined;
    refreshResumable();
    // Let the surrounding page refresh its asset list.
    window.dispatchEvent(new CustomEvent("onrup:asset-uploaded"));
  } catch (error) {
    status.value = "error";
    message.value = error instanceof Error ? error.message : "Upload failed";
  }
}

async function discard(record: ResumeRecord) {
  // Aborting releases the parts already stored. Without it they stay billed
  // while being invisible to a bucket listing.
  await abortUpload(record.upload_id);
  if (resumeUploadId.value === record.upload_id) resumeUploadId.value = undefined;
  refreshResumable();
}
</script>

<template>
  <section class="upload">
    <div class="heading">
      <div>
        <span class="eyebrow">New data asset</span>
        <h2>Bring your own data</h2>
      </div>
      <span class="secure">Direct, resumable upload</span>
    </div>

    <div v-if="resumable.length" class="resume">
      <strong>Interrupted uploads</strong>
      <ul>
        <li v-for="record in resumable" :key="record.upload_id">
          <span>{{ record.name }} · {{ record.completed.length }} part(s) stored</span>
          <button type="button" @click="discard(record)">Discard</button>
        </li>
      </ul>
      <small>Re-select the same file above to continue where it stopped.</small>
    </div>

    <label>
      Purpose
      <select v-model="kind">
        <option value="training_full">Complete training dataset</option>
        <option value="training_seed">Training seed</option>
        <option value="evaluation_full">Complete evaluation suite</option>
        <option value="evaluation_seed">Evaluation seed</option>
      </select>
    </label>

    <label class="drop">
      <input type="file" accept=".jsonl,.json,.csv,.parquet,.zip" @change="choose" />
      <strong>{{ file?.name ?? "Choose a dataset or evaluation suite" }}</strong>
      <span>{{ file ? `${(file.size / 1_048_576).toFixed(1)} MB` : "JSONL, CSV, Parquet or ZIP" }}</span>
    </label>

    <div v-if="isSeed" class="note">
      This seed stays immutable. Onrup can generate a separate, reviewable full
      asset after validation—you remain free to upload a complete asset instead.
    </div>

    <div v-if="status !== 'idle' || message" class="status" :class="{error: status === 'error'}">
      <div class="status-line">
        <span>{{ status === "uploading" ? `Uploading part data · ${percent}%` : message }}</span>
        <strong v-if="status === 'uploading'">{{ percent }}%</strong>
      </div>
      <div v-if="status === 'uploading'" class="progress"><span :style="{width: `${percent}%`}"></span></div>
    </div>

    <div class="actions">
      <span class="muted">Closing this tab will not discard accepted parts.</span>
      <button class="button" :disabled="!file || status === 'uploading'" @click="start">
        {{
          status === "uploading"
            ? "Uploading…"
            : resumeUploadId
              ? "Resume upload"
              : "Start upload"
        }}
      </button>
    </div>
  </section>
</template>

<style scoped>
.upload { border: 1px solid var(--line); background: var(--panel); border-radius: 14px; padding: 1.35rem; }
.heading, .actions, .status-line { display: flex; align-items: center; justify-content: space-between; gap: 1rem; }
h2 { margin: .3rem 0 1rem; font: 600 1.3rem "Manrope"; }
.secure { color: var(--green); font-size: .78rem; }
label { display: grid; gap: .45rem; color: var(--muted); font-size: .8rem; margin-top: 1rem; }
select { width: 100%; border: 1px solid var(--line); border-radius: 8px; padding: .75rem; background: #0c1014; color: var(--text); }
.drop { place-items: center; border: 1px dashed #39444e; border-radius: 11px; padding: 2.2rem 1rem; cursor: pointer; color: var(--text); }
.drop:hover { border-color: var(--green); background: var(--green-soft); }
.drop input { position: absolute; opacity: 0; pointer-events: none; }
.drop span, .actions span { color: var(--muted); }
.note { margin-top: 1rem; color: #bdc7d0; background: #151d1f; border-left: 2px solid var(--green); padding: .8rem; font-size: .82rem; line-height: 1.5; }
.resume { margin-top: 1rem; border: 1px solid var(--line); border-radius: 10px; padding: .85rem; font-size: .82rem; }
.resume strong { display: block; margin-bottom: .5rem; }
.resume ul { list-style: none; padding: 0; margin: 0 0 .5rem; display: grid; gap: .35rem; }
.resume li { display: flex; justify-content: space-between; align-items: center; gap: .8rem; color: var(--muted); }
.resume button { background: none; border: 0; color: #ff8080; cursor: pointer; font: inherit; }
.resume small { color: var(--muted); }
.status { margin-top: 1rem; }
.status.error .status-line span { color: #ff8080; }
.status-line { margin-bottom: .55rem; font-size: .8rem; }
.actions { margin-top: 1.2rem; }
.actions span { font-size: .78rem; }
@media (max-width: 560px) { .heading, .actions { align-items: stretch; flex-direction: column; } }
</style>
