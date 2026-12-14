"use client";

import { Archive, Sparkles } from "lucide-react";

import type { KnowledgeLibraryMaterialListItem } from "./types";
import { KnowledgeMaterialCard } from "./KnowledgeMaterialCard";

interface KnowledgeMaterialListProps {
  materials: KnowledgeLibraryMaterialListItem[];
  selectedMaterialId: string | null;
  onSelectMaterial: (materialId: string) => void;
}

export function KnowledgeMaterialList({
  materials,
  selectedMaterialId,
  onSelectMaterial,
}: KnowledgeMaterialListProps) {
  if (materials.length === 0) {
    return (
      <div className="flex flex-col items-center justify-center rounded-3xl border border-dashed border-ui-border bg-ui-surface-subtle px-6 py-16 text-center">
        <div className="rounded-2xl bg-ui-surface p-4 text-ui-fg-muted shadow-sm ring-1 ring-ui-accent-fg">
          <Sparkles className="h-7 w-7" />
        </div>
        <p className="mt-6 text-[11px] font-black uppercase tracking-[0.22em] text-ui-fg-muted">
          No materials match the current filters
        </p>
        <p className="mt-2 max-w-md text-sm font-medium leading-relaxed text-ui-fg-muted">
          Try a different visibility or review filter, or clear search to expand the result set.
        </p>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-2">
      {materials.map((material) => (
        <KnowledgeMaterialCard
          key={material._id}
          material={material}
          isSelected={selectedMaterialId === material._id}
          onSelect={() => onSelectMaterial(material._id)}
        />
      ))}

    </div>
  );
}
