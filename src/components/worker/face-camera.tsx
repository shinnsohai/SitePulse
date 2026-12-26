"use client";

import { Camera, LoaderCircle, RefreshCw } from "lucide-react";
import { useEffect, useEffectEvent, useRef, useState } from "react";
import { type Capture, captureFace, type FaceCount, loadFaceApi, lookForFace } from "@/lib/face-client";
import { useTranslator } from "@/lib/i18n/client";
import type { Phrase } from "@/lib/i18n/phrases";
import { cn } from "@/lib/utils";

type Props = {
  /** enroll: the worker taps to capture. verify: captures once the face is steady. */
  mode: "enroll" | "verify";
  onCapture: (capture: Capture) => void;
};

type Status = "starting" | FaceCount | "capturing" | "no-models" | "error";

const HINT: Record<Exclude<Status, "error">, Phrase> = {
  starting: "Starting camera…",
  none: "Put your face in the circle",
  "too-far": "Move closer",
  one: "Hold still",
  many: "Only one person, please",
  capturing: "Checking…",
  "no-models": "Face check could not load",
};

const STEADY_FRAMES = 3;
const MANUAL_AFTER_MS = 10_000;

function cameraError(e: unknown): Phrase {
  const name = e instanceof DOMException ? e.name : "";
  if (name === "NotAllowedError")
    return "Camera is blocked. Allow the camera for this site in your browser settings, then try again.";
  if (name === "NotFoundError") return "No camera was found on this device.";
  if (name === "NotReadableError") return "Another app is using the camera. Close it, then try again.";
  if (!navigator.mediaDevices) return "The camera only works on a secure (https) address.";
  return "The camera could not start. Try again.";
}

export function FaceCamera({ mode, onCapture }: Props) {
  const { t } = useTranslator();
  const videoRef = useRef<HTMLVideoElement>(null);
  const busy = useRef(false);
  const mounted = useRef(true);
  const [attempt, setAttempt] = useState(0);
  const [status, setStatus] = useState<Status>("starting");
  const [error, setError] = useState<Phrase>("The camera could not start. Try again.");
  const [allowManual, setAllowManual] = useState(false);

  async function capture() {
    const video = videoRef.current;
    if (!video || busy.current) return;
    busy.current = true;
    setStatus("capturing");
    try {
      const faceapi = await loadFaceApi().catch(() => null);
      const result = await captureFace(faceapi, video);
      if (!mounted.current) return; // cancelled meanwhile: a late scan must not count
      if (mode === "enroll" && !result.descriptor) setStatus("none");
      else onCapture(result);
    } catch {
      setError("The photo could not be taken. Try again.");
      setStatus("error");
    } finally {
      busy.current = false;
    }
  }
  const autoCapture = useEffectEvent(() => void capture());

  useEffect(() => {
    let stopped = false;
    mounted.current = true;
    let stream: MediaStream | undefined;
    const manualTimer = setTimeout(() => setAllowManual(true), MANUAL_AFTER_MS);

    async function run() {
      const video = videoRef.current;
      if (!video) return;
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          audio: false,
          video: { facingMode: "user", width: { ideal: 640 }, height: { ideal: 640 } },
        });
        if (stopped) return stream.getTracks().forEach((t) => t.stop());
        video.srcObject = stream;
        await video.play();
      } catch (e) {
        if (stopped) return;
        setError(cameraError(e));
        setStatus("error");
        return;
      }

      let faceapi;
      try {
        faceapi = await loadFaceApi();
      } catch {
        if (stopped) return;
        if (mode === "verify") {
          setAllowManual(true);
          setStatus("no-models");
        } else {
          setError("Face check could not load. Check your connection, then try again.");
          setStatus("error");
        }
        return;
      }

      let steady = 0;
      while (!stopped) {
        if (!busy.current && video.videoWidth > 0) {
          const seen = await lookForFace(faceapi, video);
          if (stopped) return;
          if (!busy.current) {
            setStatus(seen);
            steady = seen === "one" ? steady + 1 : 0;
            if (mode === "verify" && steady >= STEADY_FRAMES) {
              steady = 0;
              autoCapture();
            }
          }
        }
        await new Promise((r) => setTimeout(r, 200));
      }
    }
    void run();

    return () => {
      stopped = true;
      mounted.current = false;
      clearTimeout(manualTimer);
      stream?.getTracks().forEach((t) => t.stop());
    };
  }, [attempt, mode]);

  if (status === "error") {
    return (
      <div className="space-y-4 rounded-xl border-2 border-destructive bg-card p-5 text-center">
        <p role="alert" className="text-lg font-semibold">{t(error)}</p>
        <button
          type="button"
          className="btn-big w-full bg-primary text-primary-foreground"
          onClick={() => {
            setStatus("starting");
            setAllowManual(false);
            setAttempt((n) => n + 1);
          }}
        >
          <RefreshCw aria-hidden /> {t("Try again")}
        </button>
      </div>
    );
  }

  const showButton = mode === "enroll" || allowManual;
  return (
    <div className="space-y-4">
      <div className="relative mx-auto aspect-square w-full max-w-sm overflow-hidden rounded-3xl bg-black">
        <video ref={videoRef} muted playsInline className="size-full -scale-x-100 object-cover" />
        <div
          aria-hidden
          className={cn(
            "absolute inset-[9%] rounded-full border-[6px] shadow-[0_0_0_100vmax_rgb(0_0_0/0.55)] transition-colors",
            status === "one" || status === "capturing" ? "border-go" : "border-white",
          )}
        />
        {(status === "starting" || status === "capturing") && (
          <LoaderCircle aria-hidden className="absolute inset-0 m-auto size-14 animate-spin text-white" />
        )}
      </div>
      <p aria-live="polite" className="text-center font-heading text-2xl font-semibold">
        {t(mode === "enroll" && status === "one" ? "Good. Take the photo" : HINT[status])}
      </p>
      {showButton && (
        <button
          type="button"
          disabled={
            status === "starting" || status === "capturing" || (mode === "enroll" && status !== "one")
          }
          className="btn-big w-full bg-primary text-primary-foreground"
          onClick={() => void capture()}
        >
          <Camera aria-hidden /> {t(mode === "enroll" ? "Take photo" : "Take photo anyway")}
        </button>
      )}
    </div>
  );
}
