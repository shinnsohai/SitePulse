// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { SignaturePad } from "@/components/signature-pad";

beforeEach(() => {
  // jsdom cannot draw. Any canvas call is accepted.
  const context = new Proxy({}, { get: () => () => {}, set: () => true });
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(context as never);
  vi.spyOn(HTMLCanvasElement.prototype, "toBlob").mockImplementation(function (this: HTMLCanvasElement, done) {
    done(new Blob([`${this.width}x${this.height}`], { type: "image/png" }));
  });
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

function draw(box: HTMLElement, points: [number, number][]) {
  const at = ([clientX, clientY]: [number, number]) => ({ clientX, clientY, pointerId: 1, button: 0 });
  fireEvent.pointerDown(box, at(points[0]));
  for (const p of points.slice(1)) fireEvent.pointerMove(box, at(p));
  fireEvent.pointerUp(box, at(points[points.length - 1]));
}

it("accepts a signature, but not a tap", async () => {
  const onChange = vi.fn();
  render(<SignaturePad label="Box for your e-sign" onChange={onChange} />);
  const box = screen.getByRole("img", { name: "Box for your e-sign" });
  draw(box, [[20, 20], [22, 21]]);
  expect(onChange).toHaveBeenLastCalledWith(null);
  draw(box, [[20, 20], [120, 60]]);
  const take = onChange.mock.lastCall?.[0];
  // Only the part with ink: 100 x 40 and a margin of 8 on each side, twice as sharp.
  expect(await (await take()).text()).toBe("232x112");
});
