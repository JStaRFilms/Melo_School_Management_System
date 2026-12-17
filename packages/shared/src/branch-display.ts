interface BranchDisplay {
  name: string;
  slug: string;
  branchLabel?: string;
}

export function formatBranchName(branch: BranchDisplay, branches: readonly BranchDisplay[] = []): string {
  const label = branch.branchLabel?.trim();
  if (label) return `${branch.name} — ${label}`;
  return branch.slug && branches.some(other => other.name === branch.name && other.slug !== branch.slug)
    ? `${branch.name} (${branch.slug})`
    : branch.name;
}
