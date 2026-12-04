import type { ExceptionFrame, SanitizedException, SanitizedExceptionPayload } from "./types";

const secretToken = /\b(?:(?:phc|phx|sk|pk|re|whsec)_[\w.-]+|eyJ[\w-]+(?:\.[\w-]+){0,2})/gi;
const email = /[\w.+%'-]+@[\w.-]+\.[a-z]{2,}/gi;
const phone = /(?<!\w)(?:\+?\d[\s.-]?)?(?:\(\d{2,4}\)|\d)[\d .-]{5,}\d(?!\w)/g;
const sensitiveField = /\b(?:authorization|(?:set[-_ ]?)?cookies?|headers|body|student_?name|guardian_?name|grades|payment_?payload|prompt|token_?identifier|password)\b["']?\s*[:=]/i;
const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

function scrubText(text: string): string {
  return text.replace(/(?:\b(?:https?|file):)?\/\/[^\s<>"']+/gi, "[url]")
    .replace(/\?[^\s<>"')]+/g, "?[redacted]")
    .replace(/\b(?:Bearer|Basic)[ \t]+[\w./+\-=]+/gi, "[redacted]")
    .replace(secretToken, "[redacted]")
    .replace(email, "[redacted]")
    .replace(phone, "[redacted]");
}

export function redactSensitiveText(text: string, maxLength = 500): string {
  // Free-text dumps can contain unlabelled data alongside the sensitive field.
  const redacted = text.length > 16_384 || sensitiveField.test(text) ? "[redacted]" : scrubText(text);
  return redacted.slice(0, Math.max(0, maxLength)).replace(/[\uD800-\uDBFF]$/, "");
}

export function sanitizeRouteTemplate(rawUrlOrPath: string): string {
  if (rawUrlOrPath.length > 4_096) return "/:id";
  const path = rawUrlOrPath.trim().split(/[?#]/, 1)[0]
    .replace(/^(?:[a-z][a-z\d+.-]*:)?\/\/[^/\\]*/i, "");
  const segments = path.split("/").filter(Boolean).map((part) => {
    try {
      const segment = decodeURIComponent(part);
      if (!/^[a-z_][\w.-]{0,79}$/i.test(segment) || uuid.test(segment) ||
          /^[a-f\d]{8,}$/i.test(segment) || /^[a-z\d]{16,}$/i.test(segment) ||
          /^(?:[a-z\d]+[-_.]){3,}[a-z\d]+$/i.test(segment) ||
          redactSensitiveText(segment, 80) !== segment) return ":id";
      return segment;
    } catch {
      return ":id";
    }
  });
  return `/${segments.slice(0, 20).join("/")}`;
}

export function asRecord(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === "object" ? value as Record<string, unknown> : undefined;
}

export function safeLabel(value: unknown): string | undefined {
  if (typeof value !== "string" || !/^[\w.$:/-]{1,120}$/.test(value)) return;
  if (scrubText(value) === value) return value;
}

export function safeCorrelationId(value: unknown): string | undefined {
  // Request IDs and digests can be long numeric strings. They are opaque correlation IDs,
  // not free text, and must come from the framework or a trusted caller.
  if (typeof value === "string" && /^[\w.-]{1,100}$/.test(value) &&
      !/^(?:(?:phc|phx|sk|pk|re|whsec)_|eyJ)/i.test(value)) return value;
}

const convexWirePrefix = /^\[CONVEX [QMA]\([^\n)]+\)\]\s+(?:\[Request ID: [^\n\]]+\]\s+)?(?:Server Error\s+)?Uncaught ConvexError:\s*([\s\S]+)$/;

function parseSerializedConvexError(rawType: string, rawMessage: string) {
  const wireMatch = rawMessage.trimStart().match(convexWirePrefix);
  const candidate = wireMatch ? wireMatch[1].trim() : rawType === "ConvexError" ? rawMessage.trim() : undefined;
  if (!candidate) return;

  const tryParse = (input: string) => {
    try {
      const parsed: unknown = JSON.parse(input);
      const parsedRecord = asRecord(parsed);
      if (parsedRecord) {
        return {
          type: "ConvexError",
          details: parsedRecord,
          message: typeof parsedRecord.message === "string" ? parsedRecord.message : "Convex error",
        };
      }
      if (typeof parsed === "string") {
        return { type: "ConvexError", details: undefined, message: parsed };
      }
    } catch {
      // Fall through to trimmed line/object extraction.
    }
    return undefined;
  };

  if (candidate.startsWith("{") || candidate.startsWith('"')) {
    const direct = tryParse(candidate);
    if (direct) return direct;
    const firstLine = candidate.split("\n", 1)[0].trim();
    const fromLine = tryParse(firstLine);
    if (fromLine) return fromLine;
    const closingBrace = candidate.lastIndexOf("}");
    if (candidate.startsWith("{") && closingBrace > 0) {
      const fromSlice = tryParse(candidate.slice(0, closingBrace + 1));
      if (fromSlice) return fromSlice;
    }
  }
  if (wireMatch) {
    return { type: "ConvexError", details: undefined, message: candidate.split("\n", 1)[0].trim() };
  }
}

export function readError(error: unknown) {
  const fields = asRecord(error);
  const data = fields?.data;
  const directDetails = asRecord(data);
  const rawType = typeof fields?.name === "string" ? fields.name : "Error";
  const rawMessage = typeof fields?.message === "string" ? fields.message : typeof error === "string" ? error : undefined;

  if (rawType === "ConvexError" && directDetails) {
    // Convex serializes object data into Error.message. Never emit that serialized object.
    return {
      fields,
      details: directDetails,
      type: rawType,
      message: typeof directDetails.message === "string" ? directDetails.message : "Convex error",
      rawMessage,
    };
  }
  if (rawType === "ConvexError" && typeof data === "string") {
    return { fields, details: undefined, type: rawType, message: data, rawMessage };
  }
  if (rawMessage) {
    const serialized = parseSerializedConvexError(rawType, rawMessage);
    if (serialized) {
      return { fields, ...serialized, rawMessage };
    }
  }
  return {
    fields,
    details: directDetails,
    type: rawType,
    message: rawMessage ?? "Unknown error",
    rawMessage,
  };
}

export function fingerprintText(text: string): string {
  // Synchronous non-crypto 64-bit FNV-1a fingerprint for local-only deduplication keys.
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b1;
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    h1 = Math.imul(h1 ^ code, 0x01000193);
    h2 = Math.imul(h2 ^ (code + i), 0x85ebca6b);
  }
  return `${(h1 >>> 0).toString(16).padStart(8, "0")}${(h2 >>> 0).toString(16).padStart(8, "0")}`;
}

export function dedupFingerprint(error: unknown): string {
  const fields = asRecord(error);
  if (fields && fields.data !== undefined) {
    try {
      return fingerprintText(`data:${JSON.stringify(fields.data)}`);
    } catch {
      return fingerprintText(`data:${String(fields.data)}`);
    }
  }
  const rawMessage = typeof fields?.message === "string" && fields.message.length > 0 ? fields.message : undefined;
  if (rawMessage) return fingerprintText(rawMessage);
  if (fields) {
    try {
      return fingerprintText(JSON.stringify(fields));
    } catch {
      return fingerprintText(String(error));
    }
  }
  return fingerprintText(String(error));
}

function stripStackHeader(errorStack: string, rawName?: string, rawMessage?: string): string {
  if (rawName && rawMessage) {
    const fullHeader = `${rawName}: ${rawMessage}`;
    if (errorStack.startsWith(fullHeader)) {
      return errorStack.slice(fullHeader.length).replace(/^\r?\n/, "");
    }
  }
  if (rawMessage && errorStack.startsWith(rawMessage)) {
    return errorStack.slice(rawMessage.length).replace(/^\r?\n/, "");
  }
  if (!/^(?:\s*at\s|[^@\s]*@)/.test(errorStack)) {
    const newline = errorStack.indexOf("\n");
    return newline === -1 ? "" : errorStack.slice(newline + 1);
  }
  return errorStack;
}

const browserFrameRoot = /\/_next\/static\//;
const nodeFrameRoot = /(?:\/_next\/static\/|\.next\/server\/|\/(?:apps|packages|node_modules)\/|^node:)/;

function sanitizeFrame(input: unknown, platform: ExceptionFrame["platform"]): ExceptionFrame | undefined {
  const frame = asRecord(input);
  if (typeof frame?.filename !== "string") return;
  const path = frame.filename.split(/[?#]/, 1)[0].replace(/\\/g, "/");
  // Reject bare or arbitrary paths (for example forged frame lines inside Error.message).
  const allowedRoot = platform === "web:javascript" ? browserFrameRoot : nodeFrameRoot;
  if (!allowedRoot.test(path)) return;
  const basename = path.split("/").at(-1);
  if (!basename || !/^[\w$.-]+\.(?:[cm]?[jt]sx?)$/i.test(basename) ||
      redactSensitiveText(basename, 200) !== basename) return;
  // Keep the build-relative Next path for source-map matching, never the origin or home path.
  const buildPath = path.match(/(?:\/_next\/static\/|\.next\/server\/)[\w$./%()[\]-]+$/)?.[0];
  const position = (value: unknown) => typeof value === "number" && Number.isSafeInteger(value) && value >= 0
    ? value : undefined;
  return {
    platform,
    filename: buildPath && !/(?:@|%40|\.\.\/)/i.test(buildPath) ? buildPath : basename,
    function: safeLabel(frame.function),
    lineno: position(frame.lineno),
    colno: position(frame.colno),
    chunk_id: typeof frame.chunk_id === "string" && uuid.test(frame.chunk_id) ? frame.chunk_id : undefined,
  };
}

export function exceptionStack(
  errorStack: unknown,
  platform: ExceptionFrame["platform"],
  rawName?: string,
  rawMessage?: string,
) {
  if (typeof errorStack !== "string") return;
  const body = stripStackHeader(errorStack, rawName, rawMessage);
  if (!body) return;
  const frames = body.split("\n", 40).flatMap((line) => {
    if (line.length > 2_048) return [];
    const parsed = line.trim().match(/^(?:at\s+(?:(.*?)\s+\()?|([^@]*)@)([^()]+?):(\d+):(\d+)\)?$/);
    if (!parsed) return [];
    const frame = sanitizeFrame({
      function: parsed[1] || parsed[2], filename: parsed[3], lineno: Number(parsed[4]), colno: Number(parsed[5]),
    }, platform);
    return frame ? [frame] : [];
  }).slice(0, 20);
  if (!frames.length) return;
  return {
    stacktrace: { type: "raw" as const, frames: [...frames].reverse() },
    text: frames.map((frame) => `    at ${frame.function ?? "<anonymous>"} (${frame.filename}:${frame.lineno}:${frame.colno})`).join("\n"),
  };
}

export function errorForSdk(event: SanitizedExceptionPayload, originalError: unknown): Error {
  const error = new Error(event.$exception_message);
  error.name = event.$exception_type;
  const original = asRecord(originalError);
  const stack = original?.stack;
  const rawName = typeof original?.name === "string" ? original.name : undefined;
  const rawMessage = typeof original?.message === "string" ? original.message : undefined;
  // The SDK resolves debug IDs against the original filenames. Only sanitized frames leave its send hook.
  const body = typeof stack === "string" ? stripStackHeader(stack, rawName, rawMessage) : "";
  const frames = body && event.$exception_stacktrace
    ? body.split("\n", 40).filter((line) => line.length <= 2_048 && /^(?:\s*at\s|[^@\s]*@).+:\d+:\d+\)?$/.test(line))
    : [];
  error.stack = [`${error.name}: ${error.message}`, ...frames].join("\n");
  return error;
}

export function sdkExceptionList(
  input: unknown,
  primary: SanitizedException,
  platform: ExceptionFrame["platform"],
  rawMessage?: string,
): SanitizedException[] {
  // Match the SDK schema, but never copy causes, local variables, context lines or arbitrary keys.
  const exception = Array.isArray(input) ? asRecord(input[0]) : undefined;
  const trace = asRecord(exception?.stacktrace);
  const messageText = typeof rawMessage === "string" && rawMessage.length > 0 ? rawMessage : undefined;
  const frames = Array.isArray(trace?.frames)
    ? trace.frames.slice(-20).flatMap((entry: unknown) => {
      const rawFilename = asRecord(entry)?.filename;
      if (messageText && typeof rawFilename === "string" && rawFilename && messageText.includes(rawFilename)) {
        return [];
      }
      const frame = sanitizeFrame(entry, platform);
      return frame ? [frame] : [];
    })
    : [];
  return [frames.length ? { ...primary, stacktrace: { type: "raw", frames } } : primary];
}
