// Downloads the face-api.js weights the app needs into /public/models.
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";

const BASE = "https://cdn.jsdelivr.net/gh/justadudewhohacks/face-api.js@0.22.2/weights";
const FILES = [
  "tiny_face_detector_model-weights_manifest.json",
  "tiny_face_detector_model-shard1",
  "face_landmark_68_model-weights_manifest.json",
  "face_landmark_68_model-shard1",
  "face_recognition_model-weights_manifest.json",
  "face_recognition_model-shard1",
  "face_recognition_model-shard2",
];
const out = path.join(import.meta.dirname, "..", "public", "models");
await mkdir(out, { recursive: true });
await Promise.all(
  FILES.map(async (file) => {
    const res = await fetch(`${BASE}/${file}`);
    if (!res.ok) throw new Error(`${file}: HTTP ${res.status}`);
    const body = Buffer.from(await res.arrayBuffer());
    await writeFile(path.join(out, file), body);
    console.log(`${file} (${(body.length / 1024).toFixed(0)} kB)`);
  }),
);
