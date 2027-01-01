// Browser only. face-api.js is large, so it loads on first use.
type FaceApi = typeof import("face-api.js");

const MODEL_SOURCES = [
  "/models",
  "https://cdn.jsdelivr.net/gh/justadudewhohacks/face-api.js@0.22.2/weights",
];

let loading: Promise<FaceApi> | null = null;

const MODEL_FILES = [
  "tiny_face_detector_model-weights_manifest.json",
  "tiny_face_detector_model-shard1",
  "face_landmark_68_model-weights_manifest.json",
  "face_landmark_68_model-shard1",
  "face_recognition_model-weights_manifest.json",
  "face_recognition_model-shard1",
  "face_recognition_model-shard2",
];

/** Downloads the face check into the browser's own store while the worker types. It starts nothing yet. True when it has everything. */
export async function fetchFaceFilesEarly(): Promise<boolean> {
  const files = MODEL_FILES.map(async (file) => {
    const response = await fetch(`${MODEL_SOURCES[0]}/${file}`, { priority: "low" });
    await response.arrayBuffer();
    return response.ok;
  });
  return Promise.all([import("face-api.js").then(() => true), ...files]).then((all) => all.every(Boolean), () => false);
}

export function loadFaceApi(): Promise<FaceApi> {
  loading ??= (async () => {
    const faceapi = await import("face-api.js");
    let lastError: unknown;
    for (const source of MODEL_SOURCES) {
      try {
        await Promise.all([
          faceapi.nets.tinyFaceDetector.loadFromUri(source),
          faceapi.nets.faceLandmark68Net.loadFromUri(source),
          faceapi.nets.faceRecognitionNet.loadFromUri(source),
        ]);
        return faceapi;
      } catch (e) {
        lastError = e;
      }
    }
    throw lastError;
  })().catch((e) => {
    loading = null; // allow a retry
    throw e;
  });
  return loading;
}

const detectorOptions = (faceapi: FaceApi) =>
  new faceapi.TinyFaceDetectorOptions({ inputSize: 320, scoreThreshold: 0.5 });

export type FaceCount = "none" | "too-far" | "one" | "many";

/** Quick check used while the live preview runs. */
export async function lookForFace(faceapi: FaceApi, video: HTMLVideoElement): Promise<FaceCount> {
  const faces = await faceapi.detectAllFaces(video, detectorOptions(faceapi));
  if (faces.length === 0) return "none";
  const nearest = Math.max(...faces.map((f) => f.box.width));
  if (nearest < video.videoWidth * 0.18) return "too-far";
  const large = faces.filter((f) => f.box.width > nearest * 0.6);
  return large.length > 1 ? "many" : "one";
}

export type Capture = { photo: Blob; descriptor: number[] | null };

/** Takes one still and reads the descriptor from that same image. */
export async function captureFace(faceapi: FaceApi | null, video: HTMLVideoElement): Promise<Capture> {
  const scale = Math.min(1, 640 / Math.max(video.videoWidth, video.videoHeight));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(video.videoWidth * scale);
  canvas.height = Math.round(video.videoHeight * scale);
  canvas.getContext("2d")!.drawImage(video, 0, 0, canvas.width, canvas.height);

  let descriptor: number[] | null = null;
  if (faceapi) {
    const faces = await faceapi
      .detectAllFaces(canvas, detectorOptions(faceapi))
      .withFaceLandmarks()
      .withFaceDescriptors();
    // Workmates may be in the background: the nearest face is the worker's.
    const nearest = faces.sort((a, b) => b.detection.box.area - a.detection.box.area)[0];
    descriptor = nearest ? Array.from(nearest.descriptor) : null;
  }
  const photo = await new Promise<Blob>((resolve, reject) =>
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("Could not save the photo"))), "image/jpeg", 0.85),
  );
  return { photo, descriptor };
}
