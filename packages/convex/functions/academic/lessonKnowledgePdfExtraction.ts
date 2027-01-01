"use node";

import mammoth from "mammoth";
import JSZip from "jszip";
import { Writable } from "node:stream";
import { pipeline } from "node:stream/promises";
import type { PDFPageProxy, TextContent, TextItem } from "pdfjs-dist/types/src/display/api";
import {
  MAX_KNOWLEDGE_MATERIAL_PDF_PAGES,
  assertPdfPageSelectionWithinLimit,
  isKnowledgeMaterialImageContentType,
  isLikelyReadableKnowledgeMaterialText,
  normalizeKnowledgeMaterialContentType,
  normalizeKnowledgeMaterialText,
} from "./lessonKnowledgeIngestionHelpers";

const DEFAULT_PDF_PARSE_TIMEOUT_MS = 20_000;
const DEFAULT_PDF_PAGE_TEXT_TIMEOUT_MS = 3_000;
const DEFAULT_OFFICE_PARSE_TIMEOUT_MS = 15_000;
const MAX_OFFICE_ZIP_ENTRIES = 2_000;
const MAX_OFFICE_TOTAL_UNCOMPRESSED_BYTES = 25 * 1024 * 1024;
const MAX_DOCX_DOCUMENT_XML_BYTES = 8 * 1024 * 1024;
const MAX_PPTX_SLIDES = 150;
const MAX_PPTX_SLIDE_XML_BYTES = 1024 * 1024;
const MAX_PPTX_TOTAL_SLIDE_XML_BYTES = 8 * 1024 * 1024;

type PdfJsModule = typeof import("pdfjs-dist/legacy/build/pdf.mjs");
type PdfWorkerModule = { WorkerMessageHandler: unknown };
let pdfJsModulePromise: Promise<PdfJsModule> | null = null;
let pdfJsWorkerModulePromise: Promise<PdfWorkerModule> | null = null;

function ensurePdfJsGlobals() {
  const globalPdfJs = globalThis as typeof globalThis & {
    DOMMatrix?: typeof DOMMatrix;
    ImageData?: typeof ImageData;
    Path2D?: typeof Path2D;
  };
  if (!globalPdfJs.DOMMatrix) globalPdfJs.DOMMatrix = class DOMMatrix {} as unknown as typeof DOMMatrix;
  if (!globalPdfJs.ImageData) globalPdfJs.ImageData = class ImageData {} as unknown as typeof ImageData;
  if (!globalPdfJs.Path2D) globalPdfJs.Path2D = class Path2D {} as unknown as typeof Path2D;
}

async function ensurePdfJsWorkerHandler() {
  // @ts-expect-error pdfjs-dist does not ship type declarations for the worker bundle.
  pdfJsWorkerModulePromise ??= import("pdfjs-dist/legacy/build/pdf.worker.mjs");
  const workerModule = await pdfJsWorkerModulePromise;
  const globalPdfJs = globalThis as typeof globalThis & { pdfjsWorker?: { WorkerMessageHandler?: PdfWorkerModule["WorkerMessageHandler"] } };
  globalPdfJs.pdfjsWorker ??= {};
  globalPdfJs.pdfjsWorker.WorkerMessageHandler ??= workerModule.WorkerMessageHandler;
}

async function getPdfJsModule() {
  ensurePdfJsGlobals();
  await ensurePdfJsWorkerHandler();
  pdfJsModulePromise ??= import("pdfjs-dist/legacy/build/pdf.mjs");
  return pdfJsModulePromise;
}

type TextQuality = {
  normalizedText: string;
  letters: number;
  words: number;
  readable: boolean;
  adequate: boolean;
};

type PdfParserOutcome =
  | { kind: "success"; text: string; pages: Array<{ pageNumber: number; text: string }>; quality: TextQuality; pageCount: number; truncated: boolean }
  | { kind: "page_limit"; pageCount: number; maxPdfPages: number }
  | { kind: "error"; pageCount: number; errorMessage: string };

export type KnowledgeMaterialTextExtractionResult = {
  status: "ready" | "ocr_needed" | "failed";
  text: string;
  pages?: Array<{ pageNumber: number; text: string }>;
  pageCount?: number;
  errorMessage: string | null;
  extractionPath: "parser" | "plain_text" | "docx" | "pptx" | "image" | "none";
  fallbackReason:
    | "none"
    | "parser_error"
    | "scanned_or_problematic"
    | "unreadable_text"
    | "insufficient_text"
    | "ocr_required_for_image";
};

export type KnowledgeMaterialTextExtractionOptions = {
  contentType?: string | null;
  pdfParseTimeoutMs?: number;
  selectedPageNumbers?: number[];
  maxPdfPages?: number;
  /** @deprecated OpenRouter PDF OCR is no longer used; retained for test/backward-call compatibility. */
  openRouterApiKey?: string | null;
  /** @deprecated OpenRouter PDF OCR is no longer used; retained for test/backward-call compatibility. */
  fetchImpl?: typeof fetch;
  /** @deprecated OpenRouter PDF OCR is no longer used; retained for test/backward-call compatibility. */
  openRouterTimeoutMs?: number;
};

function isPdfLikeBuffer(buffer: Buffer, contentType?: string | null) {
  const normalizedContentType = normalizeKnowledgeMaterialContentType(contentType);
  return normalizedContentType?.includes("pdf") || buffer.subarray(0, 5).toString("latin1") === "%PDF-";
}

function isDocxContentType(contentType?: string | null) {
  return normalizeKnowledgeMaterialContentType(contentType) === "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
}

function isPptxContentType(contentType?: string | null) {
  return normalizeKnowledgeMaterialContentType(contentType) === "application/vnd.openxmlformats-officedocument.presentationml.presentation";
}

function isZipLikeBuffer(buffer: Buffer) {
  return buffer.subarray(0, 2).toString("latin1") === "PK";
}

function isMarkdownOrTextContentType(contentType?: string | null) {
  const normalized = normalizeKnowledgeMaterialContentType(contentType);
  return Boolean(normalized && normalized.startsWith("text/"));
}

function evaluateTextQuality(value: string): TextQuality {
  const normalizedText = normalizeKnowledgeMaterialText(value);
  const letters = (normalizedText.match(/[A-Za-z]/g) ?? []).length;
  const words = normalizedText ? normalizedText.split(/\s+/).length : 0;
  const readable = isLikelyReadableKnowledgeMaterialText(normalizedText);
  const adequate = readable && (words >= 20 || letters >= 120);

  return { normalizedText, letters, words, readable, adequate };
}

function getTextFromContent(textContent: TextContent) {
  const parts = textContent.items
    .map((item: TextContent["items"][number]) => {
      if (typeof item !== "object" || item === null || !("str" in item)) {
        return "";
      }

      const text = (item as { str?: unknown }).str;
      return typeof text === "string" ? text : "";
    })
    .filter((part) => part.length > 0);

  return normalizeKnowledgeMaterialText(parts.join(" "));
}

function withTimeout<T>(promise: Promise<T>, timeoutMs: number, onTimeout: () => void, timeoutMessage: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      try {
        onTimeout();
      } catch {
        // Ignore cleanup errors and surface the timeout below.
      }
      reject(new Error(timeoutMessage));
    }, timeoutMs);

    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error) => {
        clearTimeout(timer);
        reject(error);
      }
    );
  });
}

async function getPdfLayoutText(page: PDFPageProxy, limit: number) {
  const reader = page.streamTextContent().getReader();
  let result = "";
  let previous: TextItem | undefined;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) return { text: result.trim(), truncated: false };
      const { items }: TextContent = value;
      for (const item of items) {
        if (!("str" in item)) continue;
        if (previous && !previous.hasEOL) {
          const sameLine = Math.abs(item.transform[5] - previous.transform[5]) < Math.max(2, previous.height / 2);
          const gap = item.transform[4] - previous.transform[4] - previous.width;
          result += sameLine ? (gap > Math.max(8, previous.height) ? "\t" : " ") : "\n";
        }
        result += item.str + (item.hasEOL ? "\n" : "");
        if (result.length > limit) {
          await reader.cancel();
          return { text: result.slice(0, limit).trim(), truncated: true };
        }
        previous = item;
      }
    }
  } finally {
    reader.releaseLock();
  }
}

async function parsePdfBuffer(buffer: Buffer, options: {
  timeoutMs: number;
  selectedPageNumbers?: number[];
  maxPdfPages?: number;
  layoutTextLimit?: number;
}): Promise<PdfParserOutcome> {
  const { getDocument } = await getPdfJsModule();
  const loadingTask = getDocument({
    data: new Uint8Array(buffer),
    ...(options.layoutTextLimit !== undefined && { isEvalSupported: false, stopAtErrors: true, verbosity: 0 }),
  });
  const timeoutMs = options.timeoutMs;
  const startedAt = Date.now();

  function remainingTimeoutMs() {
    return Math.max(1, timeoutMs - (Date.now() - startedAt));
  }

  try {
    const documentProxy = await withTimeout(
      loadingTask.promise,
      remainingTimeoutMs(),
      () => {
        void loadingTask.destroy();
      },
      "PDF parsing timed out"
    );

    const pageCount = documentProxy.numPages;
    const maxPdfPages = Math.min(
      MAX_KNOWLEDGE_MATERIAL_PDF_PAGES,
      options.maxPdfPages ?? MAX_KNOWLEDGE_MATERIAL_PDF_PAGES,
    );
    const selectedPageNumbers = options.selectedPageNumbers?.length ? Array.from(new Set(options.selectedPageNumbers)).sort((a, b) => a - b) : undefined;
    if (selectedPageNumbers) {
      assertPdfPageSelectionWithinLimit({
        selectedPageNumbers,
        maxPageCount: pageCount,
        maxSelectedPageCount: maxPdfPages,
      });
    }
    if (!selectedPageNumbers && pageCount > maxPdfPages) {
      return { kind: "page_limit", pageCount, maxPdfPages };
    }

    const pageTexts: string[] = [];
    const pages: Array<{ pageNumber: number; text: string }> = [];
    const pagesToRead = selectedPageNumbers ?? Array.from({ length: pageCount }, (_, index) => index + 1);
    const failedPageNumbers: number[] = [];
    let truncated = false;
    let remainingChars = options.layoutTextLimit;
    for (const pageNumber of pagesToRead) {
      if (remainingTimeoutMs() <= 1) {
        return {
          kind: "error",
          pageCount,
          errorMessage: `PDF parsing timed out before all ${pagesToRead.length} selected pages were processed.`,
        };
      }

      try {
        const page = await withTimeout(
          documentProxy.getPage(pageNumber),
          Math.min(DEFAULT_PDF_PAGE_TEXT_TIMEOUT_MS, remainingTimeoutMs()),
          () => undefined,
          `PDF page ${pageNumber} loading timed out`
        );
        const layout = await withTimeout(
          remainingChars === undefined
            ? page.getTextContent().then((content) => ({ text: getTextFromContent(content), truncated: false }))
            : getPdfLayoutText(page, remainingChars),
          Math.min(DEFAULT_PDF_PAGE_TEXT_TIMEOUT_MS, remainingTimeoutMs()),
          () => undefined,
          `PDF page ${pageNumber} text extraction timed out`
        );
        if (layout.text) {
          pageTexts.push(layout.text);
          pages.push({ pageNumber, text: layout.text });
          if (remainingChars !== undefined) remainingChars -= layout.text.length;
        }
        if (layout.truncated) { truncated = true; break; }
      } catch {
        failedPageNumbers.push(pageNumber);
      }
    }

    if (failedPageNumbers.length > 0) {
      return {
        kind: "error",
        pageCount,
        errorMessage: `PDF text extraction failed for page${failedPageNumbers.length === 1 ? "" : "s"} ${failedPageNumbers.join(", ")}.`,
      };
    }

    const quality = evaluateTextQuality(pageTexts.join("\n\n"));
    return { kind: "success", text: quality.normalizedText, pages, quality, pageCount, truncated };
  } catch (error) {
    const message = error instanceof Error ? error.message : "PDF parsing failed";
    return { kind: "error", pageCount: 0, errorMessage: message };
  } finally {
    await loadingTask.destroy().catch(() => undefined);
  }
}

type ZipEntryWithPrivateData = JSZip.JSZipObject & {
  _data?: {
    compressedSize?: number;
    uncompressedSize?: number;
  };
};

function getZipEntryUncompressedSize(entry: JSZip.JSZipObject) {
  const size = (entry as ZipEntryWithPrivateData)._data?.uncompressedSize;
  return typeof size === "number" && Number.isFinite(size) ? size : null;
}

async function loadBoundedOfficeZip(buffer: Buffer) {
  if (!isZipLikeBuffer(buffer)) {
    throw new Error("Office document is not a valid ZIP-based DOCX/PPTX file.");
  }

  const zip = await withTimeout(
    JSZip.loadAsync(buffer),
    DEFAULT_OFFICE_PARSE_TIMEOUT_MS,
    () => undefined,
    "Office document parsing timed out"
  );
  const entries = Object.values(zip.files).filter((entry) => !entry.dir);
  if (entries.length > MAX_OFFICE_ZIP_ENTRIES) {
    throw new Error("Office document contains too many internal files to process safely.");
  }

  const knownTotalUncompressedBytes = entries.reduce((sum, entry) => sum + (getZipEntryUncompressedSize(entry) ?? 0), 0);
  if (knownTotalUncompressedBytes > MAX_OFFICE_TOTAL_UNCOMPRESSED_BYTES) {
    throw new Error("Office document expands beyond the safe processing limit.");
  }

  return zip;
}

async function extractDocxText(buffer: Buffer) {
  const zip = await loadBoundedOfficeZip(buffer);
  const documentEntry = zip.files["word/document.xml"];
  const documentXmlBytes = documentEntry ? getZipEntryUncompressedSize(documentEntry) : null;
  if (!documentEntry || (documentXmlBytes !== null && documentXmlBytes > MAX_DOCX_DOCUMENT_XML_BYTES)) {
    throw new Error("DOCX document body is missing or too large to process safely.");
  }

  const result = await withTimeout(
    mammoth.extractRawText({ buffer }),
    DEFAULT_OFFICE_PARSE_TIMEOUT_MS,
    () => undefined,
    "DOCX text extraction timed out"
  );
  return normalizeKnowledgeMaterialText(result.value);
}

/** Preserve only structural tags, never HTML attributes, links or images. The result is model input, not markup for the UI. */
async function extractDocxLayout(buffer: Buffer) {
  const deadline = Date.now() + DEFAULT_OFFICE_PARSE_TIMEOUT_MS;
  const zip = await loadBoundedOfficeZip(buffer);
  const document = zip.files["word/document.xml"];
  const manifest = zip.files["[Content_Types].xml"];
  if (!document || !manifest) throw new Error("Missing DOCX document parts");

  // Check actual inflated bytes, not just sizes declared by the archive.
  const remaining = () => Math.max(1, deadline - Date.now());
  const signal = AbortSignal.timeout(remaining());
  let total = 0;
  for (const entry of Object.values(zip.files)) {
    if (entry.dir) continue;
    let size = 0;
    const limit = entry === document ? MAX_DOCX_DOCUMENT_XML_BYTES : MAX_OFFICE_TOTAL_UNCOMPRESSED_BYTES;
    await pipeline(entry.nodeStream(), new Writable({
      write(chunk: Buffer, _encoding, done) {
        total += chunk.length;
        size += chunk.length;
        done(total > MAX_OFFICE_TOTAL_UNCOMPRESSED_BYTES || size > limit ? new Error("Expanded DOCX limit exceeded") : undefined);
      },
    }), { signal });
  }

  const contentTypes = await withTimeout(manifest.async("string"), remaining(), () => undefined, "DOCX manifest timed out");
  if (!contentTypes.includes("application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml")) {
    throw new Error("File is not a DOCX document");
  }
  const { value } = await withTimeout(mammoth.convertToHtml({ buffer }, {
    includeEmbeddedStyleMap: false,
    externalFileAccess: false,
    convertImage: mammoth.images.imgElement(async () => ({ src: "" })),
  }), remaining(), () => undefined, "DOCX text extraction timed out");
  return decodeXmlEntities(value
    .replace(/<h[1-6]\b[^>]*>/gi, "\n# ")
    .replace(/<li\b[^>]*>/gi, "\n- ")
    .replace(/<br\s*\/?>|<\/(?:p|h[1-6]|tr)>/gi, "\n")
    .replace(/<\/(?:td|th)>/gi, "\t")
    .replace(/<[^>]*>/g, ""))
    .replace(/\n+\t/g, "\t")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

export async function extractInstructionTemplateLayout(buffer: Buffer, format: "docx" | "pdf", maxPdfPages: number, maxText: number) {
  if (format === "docx") {
    const fullText = await extractDocxLayout(buffer);
    const text = fullText.slice(0, maxText);
    // Blank forms contain headings more often than full sentences.
    return { kind: "text" as const, text: isLikelyReadableKnowledgeMaterialText(text) ? text : "", missingPages: false, truncated: fullText.length > maxText };
  }
  const pdf = await parsePdfBuffer(buffer, { timeoutMs: 12_000, maxPdfPages, layoutTextLimit: maxText });
  if (pdf.kind === "page_limit") return { kind: "page_limit" as const };
  if (pdf.kind === "error") return { kind: "parse_error" as const };
  const text = pdf.quality.readable ? pdf.pages.map(({ pageNumber, text }) => `[Page ${pageNumber}]\n${text}`).join("\n\n") : "";
  return {
    kind: "text" as const,
    text: text.slice(0, maxText),
    missingPages: !pdf.truncated && pdf.pages.length < pdf.pageCount,
    truncated: pdf.truncated || text.length > maxText,
  };
}

function decodeXmlEntities(value: string) {
  return value
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'");
}

function getSortedPptxSlideEntries(zip: JSZip) {
  return Object.keys(zip.files)
    .filter((name) => /^ppt\/slides\/slide\d+\.xml$/i.test(name))
    .sort((a, b) => {
      const aNum = Number(a.match(/slide(\d+)\.xml/i)?.[1] ?? 0);
      const bNum = Number(b.match(/slide(\d+)\.xml/i)?.[1] ?? 0);
      return aNum - bNum;
    });
}

function getXmlAttribute(tag: string, attributeName: string) {
  const escapedName = attributeName.replace(/[-/\\^$*+?.()|[\]{}]/g, "\\$&");
  return tag.match(new RegExp(`\\b${escapedName}="([^"]+)"`))?.[1] ?? null;
}

function normalizePptxSlideTarget(target: string) {
  const withoutLeadingSlash = target.replace(/^\/+/, "");
  if (withoutLeadingSlash.startsWith("ppt/")) {
    return withoutLeadingSlash;
  }

  return `ppt/${withoutLeadingSlash.replace(/^\.\.\//, "")}`;
}

async function getOrderedPptxSlideEntries(zip: JSZip) {
  const presentationEntry = zip.files["ppt/presentation.xml"];
  const relationshipsEntry =
    zip.files["ppt/_rels/presentation.xml.rels"] ?? zip.files["ppt/presentation.xml.rels"];

  if (!presentationEntry || !relationshipsEntry) {
    return getSortedPptxSlideEntries(zip);
  }

  const [presentationXml, relationshipsXml] = await Promise.all([
    presentationEntry.async("string"),
    relationshipsEntry.async("string"),
  ]);
  const relationshipTargets = new Map<string, string>();
  for (const match of relationshipsXml.matchAll(/<Relationship\b[^>]*>/g)) {
    const tag = match[0];
    const id = getXmlAttribute(tag, "Id");
    const target = getXmlAttribute(tag, "Target");
    if (id && target) {
      relationshipTargets.set(id, normalizePptxSlideTarget(target));
    }
  }

  const orderedSlides: string[] = [];
  for (const match of presentationXml.matchAll(/<p:sldId\b[^>]*>/g)) {
    const slidePath = relationshipTargets.get(getXmlAttribute(match[0], "r:id") ?? "");
    if (slidePath && zip.files[slidePath]) {
      orderedSlides.push(slidePath);
    }
  }

  return orderedSlides.length > 0 ? orderedSlides : getSortedPptxSlideEntries(zip);
}

async function extractPptxPages(buffer: Buffer) {
  const startedAt = Date.now();
  const remainingTimeoutMs = () => Math.max(0, DEFAULT_OFFICE_PARSE_TIMEOUT_MS - (Date.now() - startedAt));
  const zip = await loadBoundedOfficeZip(buffer);
  const slideEntries = await withTimeout(
    getOrderedPptxSlideEntries(zip),
    remainingTimeoutMs(),
    () => undefined,
    "PPTX presentation order extraction timed out"
  );

  if (slideEntries.length > MAX_PPTX_SLIDES) {
    throw new Error(`PPTX contains more than ${MAX_PPTX_SLIDES} slides and is too large to process safely.`);
  }

  const totalSlideXmlBytes = slideEntries.reduce((sum, entryName) => {
    const size = getZipEntryUncompressedSize(zip.files[entryName]);
    return sum + (size ?? 0);
  }, 0);
  if (totalSlideXmlBytes > MAX_PPTX_TOTAL_SLIDE_XML_BYTES) {
    throw new Error("PPTX slide text XML expands beyond the safe processing limit.");
  }

  const pages: Array<{ pageNumber: number; text: string }> = [];
  for (const [index, entryName] of slideEntries.entries()) {
    const entry = zip.files[entryName];
    const entrySize = getZipEntryUncompressedSize(entry);
    if (entrySize !== null && entrySize > MAX_PPTX_SLIDE_XML_BYTES) {
      throw new Error("A PPTX slide is too large to process safely.");
    }

    const xml = await withTimeout(
      entry.async("string"),
      remainingTimeoutMs(),
      () => undefined,
      "PPTX slide extraction timed out"
    );
    const texts = Array.from(xml.matchAll(/<a:t>([\s\S]*?)<\/a:t>/g), (match) => decodeXmlEntities(match[1] ?? ""));
    const text = normalizeKnowledgeMaterialText(texts.join(" "));
    if (text) {
      pages.push({ pageNumber: index + 1, text });
    }
  }

  return pages;
}

function buildResult(args: KnowledgeMaterialTextExtractionResult): KnowledgeMaterialTextExtractionResult {
  return args;
}

function buildTextFileResult(text: string, extractionPath: "plain_text" | "docx" | "pptx") {
  const quality = evaluateTextQuality(text);
  if (quality.adequate) {
    return buildResult({
      status: "ready",
      text: quality.normalizedText,
      errorMessage: null,
      extractionPath,
      fallbackReason: "none",
    });
  }

  return buildResult({
    status: "failed",
    text: quality.normalizedText,
    errorMessage: quality.normalizedText
      ? "The uploaded file contained unreadable or insufficient text to index."
      : "The uploaded file did not contain enough readable text to index.",
    extractionPath,
    fallbackReason: quality.readable ? "insufficient_text" : "unreadable_text",
  });
}

function buildOcrNeededResult(args: {
  fallbackReason: KnowledgeMaterialTextExtractionResult["fallbackReason"];
  status: "ocr_needed" | "failed";
  pageCount?: number;
  errorMessage?: string;
}) {
  const errorMessage =
    args.errorMessage ??
    (args.fallbackReason === "scanned_or_problematic"
      ? "This PDF appears scanned or image-only. Provider-backed OCR is needed before it can be indexed."
      : args.fallbackReason === "unreadable_text"
        ? "The PDF text was unreadable after native extraction. Provider-backed OCR is needed before it can be indexed."
        : args.fallbackReason === "ocr_required_for_image"
          ? "Images require provider-backed OCR before they can be indexed."
          : "Native PDF parsing failed. Provider-backed OCR is needed before this PDF can be indexed.");

  return buildResult({
    status: args.status,
    text: "",
    ...(args.pageCount !== undefined ? { pageCount: args.pageCount } : {}),
    errorMessage,
    extractionPath: args.fallbackReason === "ocr_required_for_image" ? "image" : "none",
    fallbackReason: args.fallbackReason,
  });
}

export async function extractReadableTextFromBuffer(
  buffer: Buffer,
  options: KnowledgeMaterialTextExtractionOptions = {}
): Promise<KnowledgeMaterialTextExtractionResult> {
  const contentType = normalizeKnowledgeMaterialContentType(options.contentType);

  if (isKnowledgeMaterialImageContentType(contentType)) {
    return buildOcrNeededResult({
      fallbackReason: "ocr_required_for_image",
      status: "ocr_needed",
    });
  }

  if (isDocxContentType(contentType)) {
    return buildTextFileResult(await extractDocxText(buffer), "docx");
  }

  if (isPptxContentType(contentType)) {
    const pages = await extractPptxPages(buffer);
    const text = pages.map((page) => page.text).join("\n\n");
    const result = buildTextFileResult(text, "pptx");
    return result.status === "ready"
      ? { ...result, pages, pageCount: pages.length }
      : { ...result, pageCount: pages.length };
  }

  if (!isPdfLikeBuffer(buffer, contentType)) {
    if (!isMarkdownOrTextContentType(contentType)) {
      const decoded = new TextDecoder().decode(buffer);
      return buildTextFileResult(decoded, "plain_text");
    }

    const decoded = new TextDecoder().decode(buffer);
    return buildTextFileResult(decoded, "plain_text");
  }

  const parserResult = await parsePdfBuffer(buffer, {
    timeoutMs: options.pdfParseTimeoutMs ?? DEFAULT_PDF_PARSE_TIMEOUT_MS,
    selectedPageNumbers: options.selectedPageNumbers,
    maxPdfPages: options.maxPdfPages,
  });

  if (parserResult.kind === "page_limit") {
    return buildResult({
      status: "failed",
      text: "",
      errorMessage: `This PDF has ${parserResult.pageCount} pages. Choose a range containing at most ${parserResult.maxPdfPages} pages and upload it again.`,
      extractionPath: "none",
      fallbackReason: "insufficient_text",
      pageCount: parserResult.pageCount,
    });
  }

  if (parserResult.kind === "error") {
    return buildOcrNeededResult({
      fallbackReason: "parser_error",
      status: "ocr_needed",
      pageCount: parserResult.pageCount,
      errorMessage: parserResult.errorMessage,
    });
  }

  const quality = parserResult.quality;
  if (quality.adequate) {
    return buildResult({
      status: "ready",
      text: quality.normalizedText,
      pages: parserResult.pages,
      pageCount: parserResult.pageCount,
      errorMessage: null,
      extractionPath: "parser",
      fallbackReason: "none",
    });
  }

  const fallbackReason: KnowledgeMaterialTextExtractionResult["fallbackReason"] =
    quality.normalizedText.length === 0
      ? "scanned_or_problematic"
      : !quality.readable
        ? "unreadable_text"
        : "scanned_or_problematic";

  return buildOcrNeededResult({
    fallbackReason,
    status: "ocr_needed",
    pageCount: parserResult.pageCount,
  });
}
