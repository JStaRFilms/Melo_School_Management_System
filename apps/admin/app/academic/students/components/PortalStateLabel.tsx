export type PortalState = "not_provisioned" | "provisioning" | "resetting" | "provisioned" | "reconciliation_required";

const labels: Record<PortalState, string> = {
  not_provisioned: "Not set up", provisioning: "Setting up access…", resetting: "Resetting password…",
  provisioned: "Access set up", reconciliation_required: "Needs review",
};

export function PortalStateLabel({ state }: { state: PortalState | undefined }) {
  return <span role="status">{state ? labels[state] : "Checking portal access…"}</span>;
}

/** The portal state as a compact pill. Set up access is marked with a solid border, the others with a dashed one. */
export function PortalStateBadge({ state }: { state: PortalState | undefined }) {
  const ready = state === "provisioned";
  return <span className={`inline-flex items-center rounded-md border px-2 py-0.5 text-[11px] font-extrabold ${ready
    ? "border-solid border-ui-accent-fg text-ui-accent-fg" : "border-dashed border-ui-border text-ui-fg"}`}>
    <PortalStateLabel state={state} />
  </span>;
}
