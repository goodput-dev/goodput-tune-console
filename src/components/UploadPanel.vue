<script setup lang="ts">
import {computed, ref} from "vue";
import {uploadFile, type DataAssetKind} from "../lib/api";

const kind = ref<DataAssetKind>("training_full");
const file = ref<File>();
const completed = ref(0);
const status = ref<"idle" | "uploading" | "validating" | "error">("idle");
const message = ref("");

const percent = computed(() =>
  file.value?.size ? Math.round((completed.value / file.value.size) * 100) : 0,
);
const isSeed = computed(() => kind.value.endsWith("_seed"));

function choose(event: Event) {
  file.value = (event.target as HTMLInputElement).files?.[0];
  completed.value = 0;
  status.value = "idle";
  message.value = "";
}

async function start() {
  if (!file.value) return;
  status.value = "uploading";
  try {
    await uploadFile(file.value, kind.value, (done) => { completed.value = done; });
    status.value = "validating";
    message.value = "Upload sealed. Durable validation is now running.";
  } catch (error) {
    status.value = "error";
    message.value = error instanceof Error ? error.message : "Upload failed";
  }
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

    <div v-if="status !== 'idle'" class="status">
      <div class="status-line">
        <span>{{ status === "uploading" ? `Uploading part data · ${percent}%` : message }}</span>
        <strong v-if="status === 'uploading'">{{ percent }}%</strong>
      </div>
      <div v-if="status === 'uploading'" class="progress"><span :style="{width: `${percent}%`}"></span></div>
    </div>

    <div class="actions">
      <span class="muted">Closing this tab will not discard accepted parts.</span>
      <button class="button" :disabled="!file || status === 'uploading'" @click="start">
        {{ status === "uploading" ? "Uploading…" : "Start upload" }}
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
.status { margin-top: 1rem; }
.status-line { margin-bottom: .55rem; font-size: .8rem; }
.actions { margin-top: 1.2rem; }
.actions span { font-size: .78rem; }
@media (max-width: 560px) { .heading, .actions { align-items: stretch; flex-direction: column; } }
</style>
