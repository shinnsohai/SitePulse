"use client";

import { useEffect, useRef } from "react";

type Point = { x: number; y: number };
/** Gives the drawing as a PNG. */
export type TakeSignature = () => Promise<Blob | null>;

const INK = "#101828";
/** A tap or a dot is not a signature. In CSS pixels. */
const SHORTEST = 60;
const MARGIN = 8;
const MAX_WIDTH = 900;

const lengthOf = (strokes: Point[][]) =>
  strokes.reduce((sum, s) => sum + s.reduce((n, p, i) => (i === 0 ? n : n + Math.hypot(p.x - s[i - 1].x, p.y - s[i - 1].y)), 0), 0);

function paint(context: CanvasRenderingContext2D, strokes: Point[][]) {
  context.strokeStyle = INK;
  context.fillStyle = INK;
  context.lineWidth = 2.5;
  context.lineCap = "round";
  context.lineJoin = "round";
  for (const points of strokes) {
    context.beginPath();
    if (points.length === 1) {
      context.arc(points[0].x, points[0].y, 1.5, 0, 2 * Math.PI);
      context.fill();
      continue;
    }
    context.moveTo(points[0].x, points[0].y);
    // Curves through the middle of each step look like a pen, not like corners.
    for (let i = 1; i < points.length - 1; i++) {
      const [a, b] = [points[i], points[i + 1]];
      context.quadraticCurveTo(a.x, a.y, (a.x + b.x) / 2, (a.y + b.y) / 2);
    }
    const last = points[points.length - 1];
    context.lineTo(last.x, last.y);
    context.stroke();
  }
}

/** Only the part with ink, on a clear background, so that it fits any cell of a timecard. */
function toPng(strokes: Point[][]): Promise<Blob | null> {
  const all = strokes.flat();
  const left = Math.min(...all.map((p) => p.x)) - MARGIN;
  const top = Math.min(...all.map((p) => p.y)) - MARGIN;
  const width = Math.max(...all.map((p) => p.x)) + MARGIN - left;
  const height = Math.max(...all.map((p) => p.y)) + MARGIN - top;
  const scale = Math.min(2, MAX_WIDTH / Math.max(width, height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.ceil(width * scale);
  canvas.height = Math.ceil(height * scale);
  const context = canvas.getContext("2d");
  if (!context) return Promise.resolve(null);
  context.scale(scale, scale);
  context.translate(-left, -top);
  paint(context, strokes);
  return new Promise((done) => canvas.toBlob(done, "image/png"));
}

/** A box to sign in with a finger, a pen or the mouse. Change its key to clear it. `onChange` gets null while there is no signature yet. */
export function SignaturePad({ label, onChange }: { label: string; onChange: (take: TakeSignature | null) => void }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const strokes = useRef<Point[][]>([]);
  const drawing = useRef<number | null>(null);

  const redraw = () => {
    const c = canvas.current;
    const context = c?.getContext("2d");
    if (!c || !context) return;
    const sharp = window.devicePixelRatio || 1;
    const { width, height } = c.getBoundingClientRect();
    c.width = Math.round(width * sharp);
    c.height = Math.round(height * sharp);
    context.scale(sharp, sharp);
    paint(context, strokes.current);
  };
  // Turning the phone changes the size, which wipes a canvas.
  useEffect(() => {
    window.addEventListener("resize", redraw);
    redraw();
    return () => window.removeEventListener("resize", redraw);
  }, []);

  const at = (e: React.PointerEvent): Point => {
    const box = e.currentTarget.getBoundingClientRect();
    return { x: e.clientX - box.left, y: e.clientY - box.top };
  };
  const stop = (e: React.PointerEvent) => {
    if (drawing.current !== e.pointerId) return;
    drawing.current = null;
    const done = strokes.current;
    onChange(lengthOf(done) >= SHORTEST ? () => toPng(done) : null);
  };

  return (
    <canvas
      ref={canvas}
      role="img"
      aria-label={label}
      // Without touch-none the page would scroll instead of drawing.
      className="h-48 w-full touch-none rounded-xl border-2 border-dashed border-input bg-white select-none"
      onPointerDown={(e) => {
        if (drawing.current !== null || (e.pointerType === "mouse" && e.button !== 0)) return;
        e.currentTarget.setPointerCapture?.(e.pointerId);
        drawing.current = e.pointerId;
        strokes.current = [...strokes.current, [at(e)]];
        redraw();
      }}
      onPointerMove={(e) => {
        if (drawing.current !== e.pointerId) return;
        strokes.current.at(-1)?.push(at(e));
        redraw();
      }}
      onPointerUp={stop}
      onPointerCancel={stop}
    />
  );
}
