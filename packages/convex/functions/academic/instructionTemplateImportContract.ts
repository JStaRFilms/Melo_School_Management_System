import { v, type Infer } from "convex/values";
import {
  instructionTemplateFormatHintValidator,
  instructionTemplateObjectiveMinimumsInputValidator,
  instructionTemplateOutputTypeValidator,
} from "./lessonKnowledgeTemplatesHelpers";

// Leave room for Convex's JSON/base64 envelope. No storage upload is needed.
export const MAX_TEMPLATE_IMPORT_FILE_KB = 700;
export const MAX_TEMPLATE_IMPORT_BYTES = MAX_TEMPLATE_IMPORT_FILE_KB * 1024;
export const MAX_TEMPLATE_IMPORT_PDF_PAGES = 15;
export const MAX_TEMPLATE_IMPORT_TEXT_CHARS = 16_000;

export const templateImportMime = {
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  pdf: "application/pdf",
} as const;

const nullableString = v.union(v.string(), v.null());
export const templateImportProposal = v.object({
  suggestedTitle: v.string(),
  outputType: instructionTemplateOutputTypeValidator,
  suggestedApplicability: v.object({ subject: nullableString, level: nullableString }),
  objectiveMinimums: instructionTemplateObjectiveMinimumsInputValidator,
  sections: v.array(v.object({
    id: v.string(),
    label: v.string(),
    required: v.boolean(),
    guidance: nullableString,
    formatHint: v.union(instructionTemplateFormatHintValidator, v.null()),
    minimumWordCount: v.union(v.number(), v.null()),
  })),
  confidence: v.number(),
  warnings: v.array(v.string()),
  unmappedNotes: v.array(v.string()),
});
export type TemplateImportProposal = Infer<typeof templateImportProposal>;

export const templateImportMessages = {
  forbidden: "You don’t have permission to import templates for this school.",
  rate_limit: "Too many imports. Wait a few minutes and try again.",
  file_type: "Choose a Word (.docx) or PDF file that matches its file extension.",
  file_size: `Choose a file up to ${MAX_TEMPLATE_IMPORT_FILE_KB} KB.`,
  empty_file: "This file is empty. Choose a document with section headings.",
  page_limit: `This PDF has more than ${MAX_TEMPLATE_IMPORT_PDF_PAGES} pages. Save just the template pages and try again.`,
  unreadable_pdf: "This PDF has too little selectable text. If it’s a scan, try a Word copy or a PDF with selectable text.",
  unreadable_docx: "This Word file has too little readable text. Choose a document with section headings.",
  parse_error: "Melo couldn’t read this file. Open it, save an unlocked copy, and try again.",
  no_structure: "Melo couldn’t identify any sections. Try a blank copy of your format, or start from scratch.",
  provider_unavailable: "Document import is unavailable right now. Try again later or start from scratch.",
  generation_failed: "Melo couldn’t prepare a draft. Try again or start from scratch.",
} as const;

export const templateImportFailure = v.union(
  v.literal("file_type"), v.literal("file_size"), v.literal("empty_file"), v.literal("page_limit"),
  v.literal("unreadable_pdf"), v.literal("unreadable_docx"), v.literal("parse_error"), v.literal("no_structure"),
  v.literal("provider_unavailable"), v.literal("generation_failed"),
);
export type TemplateImportFailure = Infer<typeof templateImportFailure>;

export function templateImportFileFormat(extension: string, mime: string) {
  if (extension !== "pdf" && extension !== "docx") return null;
  // Some browsers omit the MIME type for a local file. The server verifies the signature either way.
  return !mime || mime === templateImportMime[extension] ? extension : null;
}
