import { jsonSchema, type JSONSchema7 } from "ai";
import {
  normalizeInstructionTemplateObjectiveMinimums,
  normalizeInstructionTemplateSections,
  toTemplateSearchKey,
} from "./lessonKnowledgeTemplatesHelpers";
import type { TemplateImportProposal } from "./instructionTemplateImportContract";

const outputTypes = ["lesson_plan", "student_note", "assignment"] as const;
const formatHints = ["paragraph", "bullets", "numbered", "steps", "mixed"] as const;
const maxSections = 24;
const maxNotes = 8;
const labelLength = 100;
const noteLength = 260;
const maxWords = 2_000;

const sectionProperties = {
  label: { type: "string", maxLength: labelLength },
  sourceHeading: { type: "string", maxLength: noteLength },
  required: { type: "boolean" },
  minWords: { type: ["integer", "null"], minimum: 1, maximum: maxWords },
  guidance: { type: ["string", "null"], maxLength: noteLength },
  formatHint: { enum: [...formatHints, null] },
} satisfies Record<string, JSONSchema7>;
const applicabilityProperties = {
  subject: { type: ["string", "null"], maxLength: labelLength },
  level: { type: ["string", "null"], maxLength: labelLength },
} satisfies Record<string, JSONSchema7>;
const notes = { type: "array", maxItems: maxNotes, items: { type: "string", maxLength: noteLength } } satisfies JSONSchema7;
const proposalProperties = {
  suggestedTitle: { type: "string", maxLength: labelLength },
  outputType: { enum: [...outputTypes] },
  suggestedApplicability: { type: "object", additionalProperties: false, required: Object.keys(applicabilityProperties), properties: applicabilityProperties },
  minObjectives: { type: ["integer", "null"], minimum: 1, maximum: 20 },
  sections: { type: "array", maxItems: maxSections, items: {
    type: "object", additionalProperties: false, required: Object.keys(sectionProperties), properties: sectionProperties,
  } },
  confidence: { type: "number", minimum: 0, maximum: 1 },
  warnings: notes,
  unmappedNotes: notes,
} satisfies Record<string, JSONSchema7>;

export const templateAnalysisSchema = jsonSchema({
  type: "object", additionalProperties: false, required: Object.keys(proposalProperties), properties: proposalProperties,
});

function invalid(): never {
  throw new Error("Invalid template import proposal");
}

function object(value: unknown, fields: object): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value) ||
    Object.keys(value).length !== Object.keys(fields).length ||
    !Object.keys(fields).every((key) => Object.hasOwn(value, key))) invalid();
  // The key check above narrows the shape; values remain unknown until validated.
  return value as Record<string, unknown>;
}

function text(value: unknown, maxLength: number) {
  if (typeof value !== "string" || value.length > maxLength || !value.trim()) invalid();
  return value.trim().replace(/\s+/g, " ");
}

function optionalText(value: unknown, maxLength: number) {
  return value === null ? null : text(value, maxLength);
}

function optionalCount(value: unknown, max: number) {
  if (value === null) return null;
  if (typeof value !== "number" || !Number.isInteger(value) || value < 1 || value > max) invalid();
  return value;
}

function noteList(value: unknown) {
  if (!Array.isArray(value) || value.length > maxNotes) invalid();
  return [...new Set(value.map((item) => text(item, noteLength)))];
}

function headingKey(value: string) {
  return value.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
}

/** Validate provider output at runtime, even when the provider promises to enforce the schema. */
export function normalizeTemplateImportProposal(value: unknown, sourceText: string, extractionWarnings: string[]): TemplateImportProposal | null {
  const data = object(value, proposalProperties);
  const suggestedTitle = text(data.suggestedTitle, labelLength);
  const outputType = outputTypes.find((type) => type === data.outputType) ?? invalid();
  const applicability = object(data.suggestedApplicability, applicabilityProperties);
  const suggestedApplicability = {
    subject: optionalText(applicability.subject, labelLength),
    level: optionalText(applicability.level, labelLength),
  };
  const confidence = data.confidence;
  if (typeof confidence !== "number" || !Number.isFinite(confidence) || confidence < 0 || confidence > 1) invalid();
  const minObjectives = optionalCount(data.minObjectives, 20);
  const warnings = [...extractionWarnings, ...noteList(data.warnings)];
  const unmappedNotes = noteList(data.unmappedNotes);
  if (!Array.isArray(data.sections) || data.sections.length > maxSections) invalid();
  const sourceLines = sourceText.split(/[\r\n\t]+/).map((line) => ` ${headingKey(line)} `);
  const labels = new Set<string>();
  const mappedHeadings = new Set<string>();
  let duplicates = false;
  let unsupported = false;
  const sections = data.sections.flatMap((item) => {
    const section = object(item, sectionProperties);
    const label = text(section.label, labelLength);
    const heading = headingKey(text(section.sourceHeading, noteLength));
    const minWords = optionalCount(section.minWords, maxWords);
    const guidance = optionalText(section.guidance, noteLength);
    const formatHint = section.formatHint === null ? null : formatHints.find((hint) => hint === section.formatHint) ?? invalid();
    if (typeof section.required !== "boolean") invalid();
    if (!heading || !sourceLines.some((line) => line.includes(` ${heading} `))) { unsupported = true; return []; }
    const key = toTemplateSearchKey(label);
    if (labels.has(key) || mappedHeadings.has(heading)) { duplicates = true; return []; }
    labels.add(key);
    mappedHeadings.add(heading);
    return [{ label, required: section.required, minimumWordCount: minWords, guidance, formatHint }];
  });
  if (sections.length === 0) return null;
  if (duplicates) warnings.push("Repeated section labels were combined. Check whether any should be separate.");
  if (unsupported) warnings.push("Some suggestions didn’t match the document and were left out. Check for missing sections.");
  if (confidence < 0.7) warnings.push("Melo wasn’t sure about this structure. Compare the sections with your document.");
  if (!sections.some((section) => section.required)) {
    sections[0].required = true;
    warnings.push("The document didn’t identify a required section. The first section is marked required; change it if needed.");
  }
  if (sections.some((section) => section.required && section.minimumWordCount === null)) {
    for (const section of sections) if (section.required) section.minimumWordCount ??= 1;
    warnings.push("Required sections without a stated word count use a minimum of 1 word. Review these limits.");
  }
  const { sectionDefinitions, requiredSectionIds } = normalizeInstructionTemplateSections({ outputType, sections });
  return {
    suggestedTitle, outputType, suggestedApplicability, confidence, warnings: [...new Set(warnings)], unmappedNotes,
    objectiveMinimums: normalizeInstructionTemplateObjectiveMinimums({
      objectiveMinimums: { minimumObjectives: minObjectives ?? 1, minimumSourceMaterials: 0, minimumSections: requiredSectionIds.length },
      requiredSectionCount: requiredSectionIds.length,
    }),
    sections: sectionDefinitions.map(({ id, label, required, minimumWordCount, guidance, formatHint }) => ({
      id, label, required, minimumWordCount: minimumWordCount ?? null, guidance: guidance ?? null, formatHint: formatHint ?? null,
    })),
  };
}
