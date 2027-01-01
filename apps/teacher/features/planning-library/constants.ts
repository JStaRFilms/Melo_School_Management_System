import { UploadIntent } from "./types";

export const DEFAULT_FILTERS = {
  searchQuery: "",
  visibility: "all" as const,
  reviewStatus: "all" as const,
  sourceType: "all" as const,
  processingStatus: "all" as const,
};

export const PROCESSING_STATUS_HELP = [
  {
    status: "extracting",
    label: "Extracting",
    description: "The file is being read and native text extraction is in progress.",
  },
  {
    status: "ocr_needed",
    label: "OCR needed",
    description: "The file looks scanned or image-heavy, and this workflow cannot read enough text yet.",
  },
  {
    status: "failed",
    label: "Failed",
    description: "Ingestion stopped because the file was unsupported, too weak, or hit a hard limit.",
  },
  {
    status: "ready",
    label: "Ready",
    description: "Text extraction succeeded and the source can be reviewed or selected for planning.",
  },
] as const;

const neutralTone = "border-ui-border bg-ui-surface-subtle text-ui-fg-muted";
const successTone = "border-status-success-border bg-status-success-bg text-status-success-fg";
const warningTone = "border-status-warning-border bg-status-warning-bg text-status-warning-fg";
const errorTone = "border-status-error-border bg-status-error-bg text-status-error-fg";
const infoTone = "border-status-info-border bg-status-info-bg text-status-info-fg";

export function badgeTone(kind: "visible" | "visibility" | "review" | "processing", value: string) {
  if (kind === "visibility") {
    switch (value) {
      case "private_owner":
        return "border-ui-border bg-ui-surface text-ui-fg";
      case "staff_shared":
        return successTone;
      case "student_approved":
        return infoTone;
      case "class_scoped":
        return warningTone;
      default:
        return neutralTone;
    }
  }

  if (kind === "review") {
    switch (value) {
      case "approved":
        return successTone;
      case "pending_review":
      case "draft":
        return warningTone;
      case "rejected":
        return errorTone;
      default:
        return neutralTone;
    }
  }

  if (kind === "processing") {
    switch (value) {
      case "ready":
        return successTone;
      case "extracting":
        return infoTone;
      case "queued":
      case "awaiting_upload":
        return warningTone;
      case "ocr_needed":
      case "failed":
        return errorTone;
      default:
        return neutralTone;
    }
  }

  return value === "yes" ? successTone : neutralTone;
}

export function normalizeFileTitle(fileName: string) {
  return fileName
    .replace(/\.[^.]+$/, "")
    .replace(/[_-]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function formatTimestamp(timestamp: number) {
  return new Date(timestamp).toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
  });
}

export function uploadIntentLabel(intent: UploadIntent) {
  switch (intent) {
    case "private_draft":
      return "Private draft";
    case "request_review":
      return "Request staff review";
    case "staff_shared":
      return "Start as staff shared";
    default:
      return intent;
  }
}

export const MAX_UPLOAD_BYTES = 12 * 1024 * 1024;

export function inferUploadContentType(file: File) {
  const explicitType = file.type.trim().toLowerCase();
  const fileName = file.name.trim().toLowerCase();

  const byExtension = (() => {
    if (fileName.endsWith(".pdf")) return "application/pdf";
    if (fileName.endsWith(".docx")) {
      return "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
    }
    if (fileName.endsWith(".pptx")) {
      return "application/vnd.openxmlformats-officedocument.presentationml.presentation";
    }
    if (fileName.endsWith(".md")) return "text/markdown";
    if (fileName.endsWith(".txt")) return "text/plain";
    if (fileName.endsWith(".png")) return "image/png";
    if (fileName.endsWith(".jpg") || fileName.endsWith(".jpeg")) return "image/jpeg";
    if (fileName.endsWith(".webp")) return "image/webp";
    return null;
  })();

  if (byExtension) {
    return byExtension;
  }

  if (explicitType) {
    return explicitType;
  }

  return "application/octet-stream";
}

export function isSupportedUploadContentType(contentType: string) {
  const c = contentType.toLowerCase();
  return (
    c.startsWith("text/") ||
    c === "application/pdf" ||
    c === "application/x-pdf" ||
    c.endsWith("+pdf") ||
    c === "application/vnd.openxmlformats-officedocument.wordprocessingml.document" ||
    c === "application/vnd.openxmlformats-officedocument.presentationml.presentation" ||
    c === "image/png" ||
    c === "image/jpeg" ||
    c === "image/jpg" ||
    c === "image/webp"
  );
}
export function uploadIntentSuccessMessage(intent: UploadIntent) {
  switch (intent) {
    case "private_draft":
      return "Saved privately. It will stay hidden until you publish it to staff.";
    case "request_review":
      return "Saved privately and flagged for staff review.";
    case "staff_shared":
      return "Uploaded as staff shared.";
    default:
      return "Upload complete.";
  }
}
