"use client";

import Link from "next/link";

import { useCallback, useMemo, useState } from "react";
import { useMutation, useQuery } from "convex/react";
import { isConvexConfigured } from "@/convex-runtime";
import { useActiveBranch } from "@/useActiveBranch";
import type { Id } from "@school/convex/_generated/dataModel";
import { mockClasses } from "@/mock-data";
import {
  LiveClassAssignmentPanel,
  StaticClassAssignmentPanel,
} from "./components/ClassAssignmentPanel";
import { ReportCardBundlesScreen } from "./components/ReportCardBundlesScreen";
import type {
  BundleDraft,
  BundleRecord,
  ClassAssignmentRecord,
  ClassSummary,
  ScaleTemplateDraft,
  ScaleTemplateRecord,
} from "./types";
import { buildAssignmentMap } from "./utils";

const mockScaleTemplates: ScaleTemplateRecord[] = [
  {
    _id: "scale-conduct",
    updatedAt: 1,
    name: "Conduct scale",
    description: "Reusable behavior rubric",
    options: [
      { id: "excellent", label: "Excellent", shortLabel: "E", order: 0 },
      { id: "good", label: "Good", shortLabel: "G", order: 1 },
      { id: "fair", label: "Fair", shortLabel: "F", order: 2 },
    ],
  },
];

const mockBundles: BundleRecord[] = [
  {
    _id: "bundle-lower-primary",
    updatedAt: 1,
    name: "Lower Primary Extras",
    description: "Conduct and narrative fields for lower primary.",
    sections: [
      {
        id: "remarks",
        label: "Remarks",
        order: 0,
        fields: [
          { id: "teacher-remark", label: "Class Teacher Remark", type: "text", scaleTemplateId: null, printable: true, source: "teacher_manual", systemKey: null, order: 0 },
          { id: "conduct", label: "Conduct", type: "scale", scaleTemplateId: "scale-conduct", printable: true, source: "teacher_manual", systemKey: null, order: 1 },
        ],
      },
      {
        id: "promotion",
        label: "Promotion",
        order: 1,
        fields: [
          { id: "promotion", label: "Eligible for Promotion", type: "boolean", scaleTemplateId: null, printable: false, source: "admin_manual", systemKey: null, order: 0 },
        ],
      },
    ],
  },
];

const mockAssignments = buildAssignmentMap([
  {
    classId: "class_primary_4a",
    bundleAssignments: [{ bundleId: "bundle-lower-primary", bundleName: "Lower Primary Extras", order: 0 }],
  },
  { classId: "class_primary_5a", bundleAssignments: [] },
  { classId: "class_primary_6a", bundleAssignments: [] },
]);

export default function ReportCardBundlesPage() {
  if (!isConvexConfigured()) {
    return <MockReportCardBundlesPage />;
  }

  return <><div className="p-4"><Link className="underline" href="/assessments/setup/reporting-modes">Configure reporting modes by session</Link></div><SelectedBranchBundles /></>;
}

function SelectedBranchBundles() {
  const { activeBranchId: schoolId } = useActiveBranch();
  return schoolId ? <LiveReportCardBundlesPage key={schoolId} schoolId={schoolId} />
    : <p role="status" className="p-4 text-sm text-ui-fg-muted">Loading report add-ons…</p>;
}

function LiveReportCardBundlesPage({ schoolId }: { schoolId: Id<"schools"> }) {
  const scaleTemplateQuery = useQuery(
    "functions/academic/reportCardExtras:listReportCardExtraScaleTemplates" as never, { schoolId } as never
  ) as ScaleTemplateRecord[] | undefined;
  const bundleQuery = useQuery(
    "functions/academic/reportCardExtras:listReportCardExtraBundles" as never, { schoolId } as never
  ) as BundleRecord[] | undefined;
  const classQuery = useQuery(
    "functions/academic/adminSelectors:getAllClasses" as never, { schoolId } as never
  ) as ClassSummary[] | undefined;
  const assignmentQuery = useQuery(
    "functions/academic/reportCardExtras:listSchoolReportCardExtraBundleAssignments" as never, { schoolId } as never
  ) as ClassAssignmentRecord[] | undefined;
  const scaleTemplates = useMemo(() => scaleTemplateQuery ?? [], [scaleTemplateQuery]);
  const bundles = useMemo(() => bundleQuery ?? [], [bundleQuery]);
  const classes = useMemo(() => classQuery ?? [], [classQuery]);
  const assignments = useMemo(() => assignmentQuery ?? [], [assignmentQuery]);
  const initialAssignments = useMemo(() => buildAssignmentMap(assignments), [assignments]);

  const saveScaleTemplate = useMutation(
    "functions/academic/reportCardExtras:saveReportCardExtraScaleTemplate" as never
  );
  const saveBundle = useMutation(
    "functions/academic/reportCardExtras:saveReportCardExtraBundle" as never
  );
  const setClassBundles = useMutation(
    "functions/academic/reportCardExtras:setClassReportCardExtraBundles" as never
  );

  const handleSaveBundle = useCallback(
    async (draft: BundleDraft) =>
      (await saveBundle({
        schoolId,
        bundleId: draft.bundleId,
        expectedUpdatedAt: draft.sourceUpdatedAt ?? undefined,
        name: draft.name,
        description: draft.description || null,
        sections: draft.sections.map((section) => ({
          id: section.id,
          label: section.label,
          fields: section.fields.map((field) => ({
            id: field.id,
            label: field.label,
            type: field.type,
            scaleTemplateId: field.type === "scale" ? field.scaleTemplateId : null,
            printable: field.printable,
            source: field.source,
            systemKey: field.systemKey,
          })),
        })),
      } as never)) as string,
    [saveBundle, schoolId]
  );

  const handleSaveScaleTemplate = useCallback(
    async (draft: ScaleTemplateDraft) =>
      (await saveScaleTemplate({
        schoolId,
        templateId: draft.templateId,
        expectedUpdatedAt: draft.sourceUpdatedAt ?? undefined,
        name: draft.name,
        description: draft.description || null,
        options: draft.options.map((option) => ({
          id: option.id,
          label: option.label,
          shortLabel: option.shortLabel || null,
        })),
      } as never)) as string,
    [saveScaleTemplate, schoolId]
  );

  const handleSetClassBundles = useCallback(
    async (classId: string, bundleIds: string[]) => {
      await setClassBundles({ schoolId, classId, bundleIds } as never);
    },
    [setClassBundles, schoolId]
  );

  const renderAssignmentPanel = useCallback(
    (selectedBundleId: string | null) => (
      <LiveClassAssignmentPanel
        bundles={bundles}
        classes={classes}
        initialAssignments={initialAssignments}
        onSetClassBundles={handleSetClassBundles}
        selectedBundleId={selectedBundleId}
      />
    ),
    [bundles, classes, handleSetClassBundles, initialAssignments]
  );

  if (!scaleTemplateQuery || !bundleQuery || !classQuery || !assignmentQuery) {
    return <p role="status" className="p-4 text-sm text-ui-fg-muted">Loading report add-ons…</p>;
  }

  return (
    <ReportCardBundlesScreen
      bundles={bundles}
      onSaveBundle={handleSaveBundle}
      onSaveScaleTemplate={handleSaveScaleTemplate}
      renderAssignmentPanel={renderAssignmentPanel}
      scaleTemplates={scaleTemplates}
    />
  );
}

function MockReportCardBundlesPage() {
  const classes = useMemo<ClassSummary[]>(() => mockClasses.map((entry) => ({ id: entry.id, name: entry.name })), []);
  const [scaleTemplates, setScaleTemplates] = useState<ScaleTemplateRecord[]>(mockScaleTemplates);
  const [bundles, setBundles] = useState<BundleRecord[]>(mockBundles);
  const [assignments, setAssignments] = useState<Record<string, ClassAssignmentRecord>>(mockAssignments);

  return (
    <ReportCardBundlesScreen
      bundles={bundles}
      onSaveBundle={async (draft: BundleDraft) => {
        const nextId = draft.bundleId ?? `bundle-${Date.now()}`;
        const nextBundle: BundleRecord = {
          _id: nextId,
          updatedAt: Date.now(),
          name: draft.name.trim(),
          description: draft.description.trim() || null,
          sections: draft.sections.map((section, sectionIndex) => ({
            id: section.id ?? `section-${sectionIndex + 1}`,
            label: section.label.trim(),
            order: sectionIndex,
            fields: section.fields.map((field, fieldIndex) => ({
              id: field.id ?? `field-${sectionIndex + 1}-${fieldIndex + 1}`,
              label: field.label.trim(),
              type: field.type,
              scaleTemplateId: field.type === "scale" ? field.scaleTemplateId : null,
              printable: field.printable,
              source: field.source,
              systemKey: field.systemKey,
              order: fieldIndex,
            })),
          })),
        };
        setBundles((current) => [...current.filter((bundle) => bundle._id !== nextId), nextBundle]);
        return nextId;
      }}
      onSaveScaleTemplate={async (draft: ScaleTemplateDraft) => {
        const nextId = draft.templateId ?? `scale-${Date.now()}`;
        const nextTemplate: ScaleTemplateRecord = {
          _id: nextId,
          updatedAt: Date.now(),
          name: draft.name.trim(),
          description: draft.description.trim() || null,
          options: draft.options.map((option, index) => ({
            id: option.id ?? `option-${index + 1}`,
            label: option.label.trim(),
            shortLabel: option.shortLabel.trim() || null,
            order: index,
          })),
        };
        setScaleTemplates((current) => [...current.filter((template) => template._id !== nextId), nextTemplate]);
        return nextId;
      }}
      renderAssignmentPanel={(selectedBundleId) => (
        <StaticClassAssignmentPanel
          bundles={bundles}
          classes={classes}
          initialAssignments={assignments}
          onSetClassBundles={async (classId, bundleIds) => {
            setAssignments((current) => ({
              ...current,
              [classId]: {
                classId,
                bundleAssignments: bundleIds.map((bundleId, index) => ({
                  bundleId,
                  bundleName: bundles.find((bundle) => bundle._id === bundleId)?.name ?? "Unknown bundle",
                  order: index,
                })),
              },
            }));
          }}
          selectedBundleId={selectedBundleId}
        />
      )}
      scaleTemplates={scaleTemplates}
    />
  );
}
