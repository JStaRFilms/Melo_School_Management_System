import React from "react";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { SignatureUpload } from "@school/ui";

afterEach(cleanup);

it("validates images, waits for saving and leaves the saved preview in place on failure", async () => {
  const save = vi.fn<[File], Promise<void>>().mockRejectedValue(new Error("Offline"));
  const props = { title: "My signature", signature: { url: "https://example.test/old.png" }, onUpload: save, onRemove: vi.fn() };
  const { container } = render(<SignatureUpload {...props} />);
  const input = container.querySelector("input[type=file]");
  if (!input) throw new Error("Expected a file input");
  fireEvent.change(input, { target: { files: [new File(["text"], "signature.txt", { type: "text/plain" })] } });
  expect(screen.getByRole("alert").textContent).toContain("PNG, JPG or WebP");
  expect(save).not.toHaveBeenCalled();
  const file = new File(["png"], "signature.png", { type: "image/png" });
  fireEvent.change(input, { target: { files: [file] } });
  expect(screen.getByRole("status").textContent).toBe("Saving signature…");
  expect(save).toHaveBeenCalledWith(file);
  await waitFor(() => expect(screen.getByRole("alert").textContent).toContain("Could not save"));
  expect(screen.getByRole("img", { name: "Saved signature" }).getAttribute("src")).toBe(props.signature.url);
});

it("requires confirmation before removing a signature", async () => {
  const remove = vi.fn().mockResolvedValue(undefined);
  render(<SignatureUpload title="Class teacher signature" signature={{ url: "https://example.test/sig.png" }} onUpload={vi.fn()} onRemove={remove} />);
  fireEvent.click(screen.getByRole("button", { name: "Remove signature" }));
  expect(remove).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
  expect(screen.queryByText("Remove the signature from future reports?")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Remove signature" }));
  fireEvent.click(screen.getByRole("button", { name: "Remove signature" }));
  await waitFor(() => expect(screen.queryByRole("status")).toBeNull());
  expect(remove).toHaveBeenCalledTimes(1);
});
