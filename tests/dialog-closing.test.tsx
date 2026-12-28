// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";

afterEach(cleanup);

test("closing a dialog tells its owner once", async () => {
  const onOpenChange = vi.fn();
  render(<Dialog open onOpenChange={onOpenChange}><DialogContent><DialogTitle>Edit</DialogTitle></DialogContent></Dialog>);
  fireEvent.click(screen.getByRole("button", { name: "Close" }));
  await waitFor(() => expect(onOpenChange).toHaveBeenCalledOnce());
  expect(onOpenChange).toHaveBeenCalledWith(false, expect.anything());
});

test("a dialog whose owner keeps it open comes back", async () => {
  const onOpenChange = vi.fn();
  render(<Dialog open onOpenChange={onOpenChange}><DialogContent><DialogTitle>Edit</DialogTitle></DialogContent></Dialog>);
  fireEvent.click(screen.getByRole("button", { name: "Close" }));
  await waitFor(() => expect(onOpenChange).toHaveBeenCalledOnce());
  expect(await screen.findByRole("dialog")).toBeTruthy();
});
