import { convexTest } from "convex-test";
import JSZip from "jszip";
import { PDFDocument } from "pdf-lib";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { api } from "../../../_generated/api";
import rateLimiterSchema from "../../../node_modules/@convex-dev/rate-limiter/src/component/schema";
import schema from "../../../schema";
import {
  MAX_TEMPLATE_IMPORT_BYTES, MAX_TEMPLATE_IMPORT_PDF_PAGES, MAX_TEMPLATE_IMPORT_TEXT_CHARS, templateImportMime,
} from "../instructionTemplateImportContract";
import { seedReviewedTenantOperatorWithCapabilities } from "./securityFixtures";

const mocks = vi.hoisted(() => ({ generate: vi.fn(), report: vi.fn() }));
vi.mock("ai", async (original) => ({ ...await original<typeof import("ai")>(), generateText: mocks.generate }));
vi.mock("@school/observability/convex", () => ({ reportConvexError: mocks.report }));

const root = new URL("../../../", import.meta.url).pathname;
const modules = Object.fromEntries(Object.entries(import.meta.glob(["../../../**/*.ts", "!../../../**/*.test.ts"]))
  .map(([path, module]) => [`./${new URL(path, import.meta.url).pathname.slice(root.length)}`, module]));
const rateModules = import.meta.glob("../../../node_modules/@convex-dev/rate-limiter/src/component/**/*.ts");
const analyze = api.functions.academic.instructionTemplateImportActions.analyze;
const dates = { createdAt: 1, updatedAt: 1 };
const headings = ["Previous Knowledge", "Behavioural Objectives", "Teaching Aids", "Introduction", "Presentation Step 1", "Presentation Step 2", "Evaluation", "Conclusion", "Assignment"];
const privateText = "Example content that must not appear in logs";
const section = (label: string) => ({ label, sourceHeading: label, required: true, minWords: null, guidance: null, formatHint: null });
const modelResult = {
  output: {
    suggestedTitle: "School lesson format", outputType: "lesson_plan", suggestedApplicability: { subject: null, level: "JSS 2" },
    minObjectives: 2, confidence: 0.6, warnings: ["Check the order of the presentation steps."], unmappedNotes: ["The format includes a signature box."],
    sections: [...headings.map(section), section("  Teaching  Aids  "), section("Made up heading")],
  },
  usage: { inputTokens: 140, outputTokens: 130 },
};

beforeEach(() => {
  vi.stubEnv("OPENROUTER_API_KEY", "test-provider-never-called");
  mocks.generate.mockReset().mockResolvedValue(modelResult);
  mocks.report.mockReset();
});
afterEach(() => { vi.unstubAllEnvs(); });

async function fixture() {
  const t = convexTest(schema, modules);
  t.registerComponent("rateLimiter", rateLimiterSchema, rateModules);
  const { schoolId, otherSchoolId } = await t.run(async (ctx) => ({
    schoolId: await ctx.db.insert("schools", { name: "School A", slug: "school-a", status: "active", ...dates }),
    otherSchoolId: await ctx.db.insert("schools", { name: "School B", slug: "school-b", status: "active", ...dates }),
  }));
  async function actor(subject: string, school = schoolId, allowed = true, role: "admin" | "teacher" = "admin") {
    const issuer = "https://legacy-auth.test";
    const tokenIdentifier = `${issuer}|${subject}`;
    const seeded = await t.run((ctx) => seedReviewedTenantOperatorWithCapabilities(ctx, [school], tokenIdentifier, allowed ? ["academic.curriculum.manage"] : [], { role }));
    return { ...seeded.memberships[0], session: t.withIdentity({ subject, issuer, tokenIdentifier }) };
  }
  const records = () => t.run(async (ctx) => ({
    templates: await ctx.db.query("instructionTemplates").take(5),
    knowledge: await ctx.db.query("knowledgeMaterials").take(5),
    storage: await ctx.db.system.query("_storage").take(5),
    audit: await ctx.db.query("auditEvents").take(25),
    runs: await ctx.db.query("aiRunLogs").take(5),
  }));
  return { t, actor, schoolId, otherSchoolId, records };
}

async function docx(labels = headings, example = privateText) {
  const zip = new JSZip();
  zip.file("[Content_Types].xml", `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>`);
  const paragraph = (label: string) => `<w:p><w:r><w:t>${label}</w:t></w:r></w:p>`;
  const table = labels.map((label) => `<w:tr><w:tc>${paragraph(label)}</w:tc><w:tc>${paragraph(example)}</w:tc></w:tr>`).join("");
  zip.file("word/document.xml", `<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${table && `<w:tbl>${table}</w:tbl>`}</w:body></w:document>`);
  return { extension: "docx", mime: templateImportMime.docx, bytes: await zip.generateAsync({ type: "arraybuffer", compression: "DEFLATE" }) };
}

async function pdf(lines: string[], pageCount = 1) {
  const doc = await PDFDocument.create();
  for (let index = 0; index < pageCount; index++) {
    const page = doc.addPage();
    lines.forEach((line, i) => page.drawText(line, { x: 30, y: 680 - i * 18, size: 12 }));
  }
  return { extension: "pdf", mime: templateImportMime.pdf, bytes: Uint8Array.from(await doc.save()).buffer };
}

it("requires a capability-managed school administrator and rejects client-selected tenants", async () => {
  const f = await fixture();
  const admin = await f.actor("admin");
  const other = await f.actor("other", f.otherSchoolId, false);
  const teacher = await f.actor("teacher", f.schoolId, true, "teacher");
  const legacy = { subject: "legacy-admin", issuer: "https://legacy-auth.test", tokenIdentifier: "https://legacy-auth.test|legacy-admin" };
  await f.t.run((ctx) => ctx.db.insert("users", {
    schoolId: f.schoolId, authId: legacy.subject, authTokenIdentifier: legacy.tokenIdentifier,
    name: "Legacy", email: "legacy@test.invalid", role: "admin", isSchoolAdmin: true, ...dates,
  }));
  const file = await docx();
  for (const session of [f.t, other.session, teacher.session, f.t.withIdentity(legacy)]) {
    await expect(session.action(analyze, file)).rejects.toThrow(/permission to import/);
  }
  const foreignRequest = { ...file, schoolId: f.otherSchoolId };
  await expect(admin.session.action(analyze, foreignRequest)).rejects.toThrow();
  expect(mocks.generate).not.toHaveBeenCalled();
  expect(await f.records()).toEqual({ templates: [], knowledge: [], storage: [], audit: [], runs: [] });
});

it("attributes a non-default import to the selected branch and rechecks it before delivery", async () => {
  const f = await fixture();
  const admin = await f.actor("branch-admin");
  const branch = await f.actor("branch-admin", f.otherSchoolId);
  const file = await docx();
  await expect(admin.session.action(analyze, { ...file, schoolId: f.otherSchoolId })).resolves.toMatchObject({ suggestedTitle: modelResult.output.suggestedTitle });
  expect((await f.records()).runs).toMatchObject([{ schoolId: f.otherSchoolId, actorUserId: branch.userId }]);

  mocks.generate.mockImplementationOnce(async () => {
    await f.t.run(ctx => ctx.db.patch(branch.membershipId, { status: "suspended" }));
    return modelResult;
  });
  await expect(admin.session.action(analyze, { ...file, schoolId: f.otherSchoolId })).rejects.toThrow(/permission to import/);
  expect((await f.records()).audit).toMatchObject([{ outcome: "success" }, { schoolId: f.otherSchoolId, outcome: "denied" }]);
});

it.each(["docx", "pdf"] as const)("extracts ordered %s headings, proposes only, and logs without retaining the source", async (format) => {
  const f = await fixture();
  const admin = await f.actor("admin");
  const file = format === "docx" ? await docx() : await pdf(headings);
  const proposal = await admin.session.action(analyze, file);
  expect(proposal.sections.map(({ label }) => label)).toEqual(headings);
  expect(new Set(proposal.sections.map(({ id }) => id)).size).toBe(headings.length);
  expect(proposal.sections.every(({ required, minimumWordCount }) => required && minimumWordCount === 1)).toBe(true);
  expect(proposal).toMatchObject({ confidence: 0.6, objectiveMinimums: { minimumObjectives: 2, minimumSections: headings.length } });
  expect(proposal.warnings).toEqual(expect.arrayContaining([expect.stringMatching(/Repeated section labels/), expect.stringMatching(/didn’t match/), expect.stringMatching(/wasn’t sure/)]));
  expect(proposal.unmappedNotes).toEqual(modelResult.output.unmappedNotes);
  const prompt = JSON.parse(String(mocks.generate.mock.calls[0][0].prompt));
  expect(prompt.document).toMatch(format === "docx" ? /Previous Knowledge\t/ : /Previous Knowledge\nBehavioural Objectives/);

  const records = await f.records();
  expect(records).toMatchObject({ templates: [], knowledge: [], storage: [] });
  expect(records.audit).toMatchObject([{ schoolId: f.schoolId, action: "instruction_template_import.analyze", outcome: "success" }]);
  expect(records.runs).toMatchObject([{ schoolId: f.schoolId, actorUserId: admin.userId, promptClass: "instruction-template-import:v1", status: "succeeded", tokenPromptCount: 140 }]);
  expect(JSON.stringify(records)).not.toMatch(/Example content|School lesson format|Presentation Step/);
  if (format === "docx") {
    const templateId = await admin.session.mutation(api.functions.academic.lessonKnowledgeTemplates.saveInstructionTemplate, {
      title: proposal.suggestedTitle, outputType: proposal.outputType, templateScope: "school_default",
      isSchoolDefault: true, isActive: false, objectiveMinimums: proposal.objectiveMinimums, sectionDefinitions: proposal.sections,
    });
    expect((await f.records()).templates).toMatchObject([{ _id: templateId, schoolId: f.schoolId, isActive: false }]);
  }
});

it("rejects unsupported, oversized, empty, scanned and unreadable files without sending text to AI", async () => {
  const f = await fixture();
  const admin = await f.actor("admin");
  const valid = await docx();
  const cases = [
    [{ ...valid, mime: templateImportMime.pdf }, /file extension/],
    [{ ...valid, mime: templateImportMime.pdf, extension: "pdf" }, /file extension/],
    [{ ...valid, bytes: new ArrayBuffer(MAX_TEMPLATE_IMPORT_BYTES + 1) }, /up to 700 KB/],
    [{ ...valid, bytes: new ArrayBuffer(0) }, /empty/],
    [await docx([]), /too little readable text/],
    [await pdf([]), /scan/],
    [await pdf([], MAX_TEMPLATE_IMPORT_PDF_PAGES + 1), /more than 15 pages/],
    [{ ...valid, bytes: Uint8Array.of(0x50, 0x4b, 0x03, 0x04).buffer }, /unlocked copy/],
  ] as const;
  for (const [index, [file, message]] of cases.entries()) {
    // Use two actors to stay under the actor quota while testing file validation.
    const session = index < 5 ? admin.session : (await f.actor(`admin-${index}`)).session;
    await expect(session.action(analyze, file)).rejects.toThrow(message);
  }
  expect(mocks.generate).not.toHaveBeenCalled();
  expect(await f.records()).toMatchObject({ templates: [], knowledge: [], storage: [], runs: [] });
});

it("bounds extracted text sent to AI and warns when only part of the document was read", async () => {
  const f = await fixture();
  const admin = await f.actor("admin");
  const file = await docx(headings, `${privateText}. `.repeat(400));
  const result = await admin.session.action(analyze, file);
  expect(JSON.parse(String(mocks.generate.mock.calls[0][0].prompt)).document).toHaveLength(MAX_TEMPLATE_IMPORT_TEXT_CHARS);
  expect(result.sections.map(({ label }) => label)).toEqual([headings[0]]);
  expect(result.warnings).toContain("Only the beginning of the document was read. Check for missing sections.");
});

it("rejects malformed AI output, missing credentials and a result with no mapped sections", async () => {
  const f = await fixture();
  const admin = await f.actor("admin");
  const file = await docx();
  mocks.generate.mockResolvedValueOnce({ ...modelResult, output: { ...modelResult.output, confidence: 5 } });
  await expect(admin.session.action(analyze, file)).rejects.toThrow(/couldn’t prepare a draft/);
  mocks.generate.mockResolvedValueOnce({ ...modelResult, output: { ...modelResult.output, sections: [] } });
  await expect(admin.session.action(analyze, file)).rejects.toThrow(/couldn’t identify any sections/);
  vi.stubEnv("OPENROUTER_API_KEY", "");
  await expect(admin.session.action(analyze, file)).rejects.toThrow(/unavailable right now/);
  expect(mocks.generate).toHaveBeenCalledTimes(2);
  expect(mocks.report.mock.calls.map((call) => call[1].errorCode)).toEqual(["generation_failed", "provider_unavailable"]);
  expect(await f.records()).toMatchObject({ templates: [], storage: [], runs: [
    { status: "failed", errorCode: "generation_failed" }, { status: "failed", errorCode: "no_structure" }, { status: "failed", errorCode: "provider_unavailable" },
  ] });
});

it("rate limits actor and school independently, without leaking a proposal after access is revoked", async () => {
  const f = await fixture();
  const actor = await f.actor("revoked");
  const file = await docx();
  mocks.generate.mockImplementationOnce(async () => {
    await f.t.run((ctx) => ctx.db.patch(actor.membershipId, { status: "suspended" }));
    return modelResult;
  });
  await expect(actor.session.action(analyze, file)).rejects.toThrow(/permission to import/);
  const unsupported = { ...file, extension: "txt" };
  for (let index = 0; index < 4; index++) {
    const { session } = await f.actor(`school-a-admin-${index}`);
    for (let attempt = 0; attempt < (index < 3 ? 5 : 4); attempt++) {
      await expect(session.action(analyze, unsupported)).rejects.toThrow(/file extension/);
    }
    await expect(session.action(analyze, file)).rejects.toThrow(/Too many imports/);
  }
  const other = await f.actor("school-b-admin", f.otherSchoolId);
  await expect(other.session.action(analyze, file)).resolves.toMatchObject({ suggestedTitle: "School lesson format" });
  const { audit, runs, templates, storage } = await f.records();
  expect(audit[0]).toMatchObject({ schoolId: f.schoolId, outcome: "denied" });
  expect(runs.map((run) => run.schoolId)).toEqual([f.schoolId, f.otherSchoolId]);
  expect(templates).toEqual([]);
  expect(storage).toEqual([]);
});
