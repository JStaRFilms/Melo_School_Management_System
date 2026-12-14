"use client";

import { Plus } from "lucide-react";

interface AddBandButtonProps {
  onAdd: () => void;
  position: "top" | "bottom";
}

export function AddBandButton({ onAdd, position }: AddBandButtonProps) {
  if (position === "top") {
    return (
      <button
        type="button"
        onClick={onAdd}
        className="h-9 px-4 bg-ui-accent text-ui-accent-contrast rounded-xl text-xs font-bold shadow-sm hover:bg-ui-accent active:scale-95 transition-all flex items-center justify-center gap-1.5"
      >
        <Plus className="w-3.5 h-3.5 text-ui-accent-contrast" />
        Add Tier
      </button>
    );
  }

  return (
    <div className="p-3 bg-ui-surface-subtle border-t border-ui-border flex justify-center">
      <button
        type="button"
        onClick={onAdd}
        className="w-full py-2.5 rounded-xl border border-dashed border-ui-border hover:border-ui-border hover:bg-ui-surface text-xs font-bold text-ui-fg-muted hover:text-ui-fg transition-all flex items-center justify-center gap-2 shadow-none active:scale-[0.99]"
      >
        <Plus className="w-3.5 h-3.5 text-ui-fg-muted" />
        Add New Tier
      </button>
    </div>
  );
}
