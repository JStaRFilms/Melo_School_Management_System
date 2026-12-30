// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { getFunctionName } from "convex/server";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import LearningTopicsPage from "../app/(portal)/learning/topics/page";
import { TopicPage } from "../app/(portal)/learning/topics/[topicId]/topic-page";

const mocks = vi.hoisted(() => ({
  useQuery: vi.fn(), requestUpload: vi.fn(), finalizeUpload: vi.fn(), params: new URLSearchParams("studentId=child"),
}));
vi.mock("next/navigation", () => ({ useSearchParams: () => mocks.params }));
vi.mock("convex/react", () => ({
  useQuery: mocks.useQuery,
  useMutation: (ref: Parameters<typeof getFunctionName>[0]) => getFunctionName(ref).endsWith(":finalizePortalSupplementalUpload")
    ? mocks.finalizeUpload : mocks.requestUpload,
}));

const topic = { _id: "fractions", title: "Equivalent fractions", summary: "Compare two fractions.", subjectName: "Mathematics", level: "Primary 4" };
const topicData = {
  topic, className: "Primary 4 A", classId: "class", canUploadSupplemental: false,
  approvedMaterials: [{
    _id: "worksheet", title: "Fraction strips", sourceType: "file_upload", description: "A printable worksheet.",
    sourceProof: { originalFileState: "available", originalFileUrl: "/api/materials/worksheet?studentId=child", extractedTextPreview: "Fold the paper in half." },
  }],
};

beforeEach(() => { vi.resetAllMocks(); });
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

it("filters the catalog without losing the selected child on topic links", () => {
  mocks.useQuery.mockReturnValue({ className: "Primary 4 A", topics: [
    topic, { _id: "plants", title: "Parts of a plant", subjectName: "Science", level: "Primary 4" },
  ] });
  render(<LearningTopicsPage />);
  expect(screen.getByText("Approved topics for Primary 4 A.")).toBeVisible();
  const search = screen.getByRole("textbox", { name: "Search topics" });
  fireEvent.change(search, { target: { value: "mathematics" } });
  expect(screen.getByRole("link", { name: /Equivalent fractions/ })).toHaveAttribute("href", "/learning/topics/fractions?studentId=child");
  expect(screen.queryByRole("link", { name: /Parts of a plant/ })).not.toBeInTheDocument();
  expect(screen.getByRole("status")).toHaveTextContent("1 of 2 topics");
  fireEvent.change(search, { target: { value: "no match" } });
  fireEvent.click(screen.getByRole("button", { name: "Clear search" }));
  expect(screen.getByRole("link", { name: /Parts of a plant/ })).toBeVisible();
});

it("keeps approved materials and the scoped return link available when uploads are disabled", () => {
  mocks.useQuery.mockReturnValue(topicData);
  render(<TopicPage topicId="fractions" />);
  expect(screen.getByRole("heading", { level: 1, name: "Equivalent fractions" })).toBeVisible();
  expect(screen.getByText("Primary 4 · Primary 4 A")).toBeVisible();
  expect(screen.getByText("Compare two fractions.")).toBeVisible();
  expect(screen.getByRole("link", { name: "Back to topics" })).toHaveAttribute("href", "/learning/topics?studentId=child");
  expect(screen.getByRole("link", { name: "Open original file" })).toHaveAttribute("href", "/api/materials/worksheet?studentId=child");
  fireEvent.click(screen.getByText("Read text preview"));
  expect(screen.getByText("Fold the paper in half.")).toBeVisible();
  expect(screen.getByRole("status")).toHaveTextContent("Uploads are currently unavailable.");
  expect(screen.getByText(/Your upload must be reviewed before it appears/)).toBeVisible();
  expect(screen.queryByRole("textbox", { name: "Resource title" })).not.toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Submit for review" })).toBeDisabled();
  expect(mocks.requestUpload).not.toHaveBeenCalled();
});

it("retains the file and details after a failed finalization and clears them only after confirmation", async () => {
  mocks.useQuery.mockReturnValue({ ...topicData, canUploadSupplemental: true });
  mocks.requestUpload.mockResolvedValue({ materialId: "upload", uploadUrl: "https://example.test/upload" });
  const fetchUpload = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ storageId: "stored" }) });
  vi.stubGlobal("fetch", fetchUpload);
  const confirmation = Promise.withResolvers<{ materialId: string; processingStatus: string }>();
  mocks.finalizeUpload.mockRejectedValueOnce(new Error("Disconnected")).mockReturnValueOnce(confirmation.promise);
  render(<TopicPage topicId="fractions" />);

  const title = screen.getByRole("textbox", { name: "Resource title" });
  const file = new File(["worksheet"], "practice.txt", { type: "text/plain" });
  fireEvent.change(title, { target: { value: "Practice at home" } });
  fireEvent.change(screen.getByLabelText("PDF or text file (up to 12 MB)"), { target: { files: [file] } });
  fireEvent.click(screen.getByRole("button", { name: "Submit for review" }));
  expect(await screen.findByRole("alert")).toHaveTextContent("We couldn’t confirm your submission.");
  expect(title).toHaveValue("Practice at home");

  fireEvent.click(screen.getByRole("button", { name: "Submit for review" }));
  await waitFor(() => expect(mocks.finalizeUpload).toHaveBeenCalledTimes(2));
  expect(mocks.finalizeUpload).toHaveBeenLastCalledWith({ materialId: "upload", storageId: "stored", studentId: "child" });
  expect(fetchUpload).toHaveBeenLastCalledWith("https://example.test/upload", { method: "POST", body: file });
  expect(screen.getByRole("button", { name: "Submitting…" })).toBeDisabled();
  expect(screen.queryByText("Resource submitted for review.")).not.toBeInTheDocument();

  await act(async () => { confirmation.resolve({ materialId: "upload", processingStatus: "queued" }); });
  expect(screen.getByRole("status")).toHaveTextContent("Resource submitted for review.");
  expect(title).toHaveValue("");
});
