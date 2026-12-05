import { classicTemplate } from "./classicTemplate";
import { modernTemplate } from "./modernTemplate";
import type { TemplateContext, TemplateSections } from "./layout";
import type { ReportCardTemplateId } from "./types";

export interface ReportCardPdfTemplateDefinition {
  id: ReportCardTemplateId;
  name: string;
  description: string;
  buildSections(context: TemplateContext): TemplateSections;
}

const templates: ReadonlyMap<string, ReportCardPdfTemplateDefinition> = new Map([
  [classicTemplate.id, classicTemplate],
  [modernTemplate.id, modernTemplate],
]);

export function getReportCardPdfTemplate(id?: string | null): ReportCardPdfTemplateDefinition {
  return templates.get(id ?? "") ?? classicTemplate;
}

export function listReportCardPdfTemplates(): ReportCardPdfTemplateDefinition[] {
  return [...templates.values()];
}
