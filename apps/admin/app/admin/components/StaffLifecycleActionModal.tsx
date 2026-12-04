"use client";

import { useEffect, useRef, useState } from "react";
import { useConvex, useMutation } from "convex/react";
import type { FunctionArgs, FunctionReturnType } from "convex/server";
import { ShieldCheck } from "lucide-react";
import { api } from "@school/convex/_generated/api";
import { getUserFacingErrorMessage } from "@school/shared";
import { appToast } from "@school/shared/toast";
import { ConfirmationModal } from "@/components/ui/ConfirmationModal";
import {
  LifecycleContextFields,
  lifecycleButton,
  lifecycleInput,
  validLifecycleDay,
} from "@/components/lifecycle/LifecycleContextFields";
import { LifecycleStatusBadge } from "@/components/lifecycle/LifecycleHistory";
import { CapabilityChecklist } from "./CapabilityChecklist";

const staff = api.functions.academic.academicSetup;
export type StaffProfile = FunctionReturnType<typeof staff.getStaffServiceProfile>;
type Preview = FunctionReturnType<typeof staff.previewStaffRehirePermissions>;
type Decision = NonNullable<
  FunctionArgs<typeof staff.previewStaffRehirePermissions>["decision"]
>;
type ReviewArgs = FunctionArgs<typeof staff.confirmStaffRehireReview>;
type ReviewResult = FunctionReturnType<typeof staff.confirmStaffRehireReview>;
type TransitionArgs = FunctionArgs<typeof staff.transitionStaffService>;
type Workspace = FunctionReturnType<
  typeof api.functions.academic.rbac.getPermissionWorkspace
>;

export function StaffLifecycleActionModal({
  profile,
  schoolId,
  action,
  onClose,
  onSaved,
}: {
  profile: StaffProfile;
  schoolId: TransitionArgs["schoolId"];
  action: "depart" | "rehire";
  onClose: () => void;
  onSaved: () => void;
}) {
  const convex = useConvex();
  const review = useMutation(staff.confirmStaffRehireReview);
  const transition = useMutation(staff.transitionStaffService);
  const returning = action === "rehire";
  const [previous, setPrevious] = useState<Preview>();
  const [preview, setPreview] = useState<Preview>();
  const [decision, setDecision] = useState<Decision>();
  const [workspace, setWorkspace] = useState<Workspace>();
  const [confirmed, setConfirmed] = useState(false);
  const [reason, setReason] = useState("");
  const [correction, setCorrection] = useState(false);
  const [day, setDay] = useState(new Date().toISOString().slice(0, 10));
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(returning);
  const [error, setError] = useState("");
  const [stale, setStale] = useState(false);
  const [reviewed, setReviewed] = useState(false);
  const attempt = useRef<{
    intent: string;
    reviewArgs?: ReviewArgs;
    reviewResult?: ReviewResult;
    transitionArgs?: TransitionArgs;
  }>();

  useEffect(() => {
    if (!returning) return;
    let alive = true;
    void convex
      .query(staff.previewStaffRehirePermissions, {
        schoolId,
        userId: profile.userId,
      })
      .then((result) => {
        if (!alive) return;
        setPrevious(result);
        setDecision({
          mode: "retain",
          displayTitle: result.previous.displayTitle,
          roleTemplateIds: result.previous.roleTemplateIds,
          grants: result.previous.grants,
          restrictions: result.previous.restrictions,
        });
      })
      .catch((err) => {
        if (alive)
          setError(getUserFacingErrorMessage(err, "Access review is unavailable."));
      })
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [convex, returning, schoolId, profile.userId]);

  const changeDecision = (next: Decision) => {
    setDecision(next);
    setPreview(undefined);
    setConfirmed(false);
    attempt.current = undefined;
  };

  const previewDecision = async () => {
    if (!decision || busy) return;
    setBusy(true);
    setError("");
    setConfirmed(false);
    try {
      setPreview(
        await convex.query(staff.previewStaffRehirePermissions, {
          schoolId,
          userId: profile.userId,
          decision,
        }),
      );
    } catch (err) {
      setPreview(undefined);
      setError(
        getUserFacingErrorMessage(
          err,
          "The proposed access cannot be used. Review the decision.",
        ),
      );
    } finally {
      setBusy(false);
    }
  };

  const chooseMode = async (mode: Decision["mode"]) => {
    if (!decision || !previous) return;
    changeDecision(
      mode === "retain"
        ? {
            mode,
            displayTitle: previous.previous.displayTitle,
            roleTemplateIds: previous.previous.roleTemplateIds,
            grants: previous.previous.grants,
            restrictions: previous.previous.restrictions,
          }
        : { ...decision, mode },
    );
    if (mode === "replace" && !workspace) {
      setBusy(true);
      setError("");
      try {
        setWorkspace(
          await convex.query(api.functions.academic.rbac.getPermissionWorkspace, {
            schoolId,
          }),
        );
      } catch (err) {
        setError(
          getUserFacingErrorMessage(
            err,
            "The permission catalog is unavailable right now.",
          ),
        );
      } finally {
        setBusy(false);
      }
    }
  };

  const valid =
    reason.trim().length >= (returning ? 8 : 1) &&
    reason.trim().length <= (returning ? 240 : 500) &&
    validLifecycleDay(correction, day) &&
    (!returning || Boolean(preview && decision && confirmed));

  const submit = async () => {
    if (busy || stale || !valid) return;
    const draft = {
      schoolId,
      userId: profile.userId,
      action,
      reason: reason.trim(),
      ...(correction ? { effectiveDay: day } : {}),
    };
    const intent = JSON.stringify({ ...draft, decision });
    if (attempt.current?.intent !== intent) {
      attempt.current = {
        intent,
        ...(returning && preview && decision
          ? {
              reviewArgs: {
                schoolId,
                userId: profile.userId,
                expectedRevision: preview.revision,
                operationKey: crypto.randomUUID(),
                reason: reason.trim(),
                decision,
                expectedPermissionState: preview.permissionState,
              },
            }
          : {
              transitionArgs: {
                ...draft,
                expectedRevision: profile.revision,
                operationKey: crypto.randomUUID(),
              },
            }),
      };
    }
    const current = attempt.current;
    setBusy(true);
    setError("");
    try {
      if (current.reviewArgs && !current.reviewResult) {
        current.reviewResult = await review(current.reviewArgs);
        setReviewed(true);
      }
      if (!current.transitionArgs && current.reviewResult) {
        current.transitionArgs = {
          ...draft,
          expectedRevision: current.reviewResult.revision,
          reviewedEventId: current.reviewResult.eventId,
          operationKey: crypto.randomUUID(),
        };
      }
      if (!current.transitionArgs) return;
      await transition(current.transitionArgs);
      appToast.success("Service change confirmed");
      onSaved();
    } catch (err) {
      const message = getUserFacingErrorMessage(
        err,
        "Could not confirm this service change. Retry the same request or refresh.",
      );
      setError(message);
      appToast.error(message);
      if (/conflict|stale|changed|revision/i.test(message)) setStale(true);
    } finally {
      setBusy(false);
    }
  };

  const templateNames = new Map(
    (workspace?.templates ?? []).map((t) => [String(t._id), t.name]),
  );

  return (
    <ConfirmationModal
      isOpen
      onClose={onClose}
      onConfirm={() => void submit()}
      title={`${returning ? "Rehire" : "Record departure for"} ${profile.name}`}
      description={
        returning
          ? "Opens a new service period on this staff record after confirming school access. Access at other schools is unchanged."
          : "Closes service and ends operational access to this school while keeping historical records. Does not archive or globally suspend this account."
      }
      confirmLabel={returning ? "Confirm review and rehire" : "Record departure"}
      confirmVariant={returning ? "primary" : "danger"}
      isLoading={busy}
      confirmDisabled={loading || !valid || stale}
    >
      <div className="space-y-4 text-sm">
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200/80 bg-slate-50 px-3 py-2 text-xs">
          <div className="min-w-0">
            <p className="truncate font-semibold text-slate-900">{profile.email}</p>
            <p className="capitalize text-slate-500">{profile.role}</p>
          </div>
          <LifecycleStatusBadge status={profile.status} />
        </div>

        <LifecycleContextFields
          sessionName={profile.context.sessionName}
          termName={profile.context.termName}
          reason={reason}
          onReasonChange={setReason}
          correction={correction}
          onCorrectionChange={setCorrection}
          effectiveDay={day}
          onDayChange={setDay}
          disabled={busy || reviewed}
          reasonMinLength={returning ? 8 : 1}
          reasonMaxLength={returning ? 240 : 500}
        />

        {returning && (
          <div className="space-y-3.5">
            {loading && (
              <p role="status" className="text-xs text-slate-500">
                Loading previous access...
              </p>
            )}

            {previous && (
              <PermissionSummary
                title="Previous permissions (not yet restored)"
                configuration={previous.previous}
                templateNames={templateNames}
              />
            )}

            {decision && (
              <fieldset
                disabled={busy || reviewed}
                className="space-y-3 rounded-xl border border-slate-200/80 bg-slate-50/50 p-3.5"
              >
                <legend className="px-1 text-[11px] font-bold uppercase tracking-[0.14em] text-slate-600">
                  Access decision
                </legend>

                <label className="block space-y-1">
                  <span className="text-xs font-semibold text-slate-700">
                    Permission decision
                  </span>
                  <select
                    className={lifecycleInput}
                    value={decision.mode}
                    onChange={(e) =>
                      void chooseMode(
                        e.target.value === "replace" ? "replace" : "retain",
                      )
                    }
                  >
                    <option value="retain">
                      Retain reviewed previous configuration
                    </option>
                    <option value="replace" disabled={!previous?.membershipId}>
                      Replace configuration
                    </option>
                  </select>
                </label>

                {!previous?.membershipId && (
                  <p className="text-xs text-slate-600">
                    Legacy staff accounts support retaining previous access only.
                  </p>
                )}

                {decision.mode === "replace" && workspace && (
                  <div className="space-y-3">
                    <label className="block space-y-1">
                      <span className="text-xs font-semibold text-slate-700">
                        Display title
                      </span>
                      <input
                        className={lifecycleInput}
                        value={decision.displayTitle}
                        onChange={(e) =>
                          changeDecision({
                            ...decision,
                            displayTitle: e.target.value,
                          })
                        }
                      />
                    </label>

                    <fieldset className="space-y-2">
                      <legend className="text-xs font-bold uppercase tracking-[0.14em] text-slate-600">
                        Role templates
                      </legend>
                      <div className="grid gap-1.5 sm:grid-cols-2">
                        {workspace.templates.map((template) => (
                          <label
                            key={template._id}
                            className="flex min-h-10 cursor-pointer items-center gap-2 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-800 hover:bg-slate-50"
                          >
                            <input
                              type="checkbox"
                              className="h-4 w-4 rounded border-slate-300 text-brand-primary focus:ring-brand-primary"
                              checked={decision.roleTemplateIds.includes(
                                template._id,
                              )}
                              onChange={(e) =>
                                changeDecision({
                                  ...decision,
                                  roleTemplateIds: e.target.checked
                                    ? [...decision.roleTemplateIds, template._id]
                                    : decision.roleTemplateIds.filter(
                                        (id) => id !== template._id,
                                      ),
                                })
                              }
                            />
                            <span>{template.name}</span>
                          </label>
                        ))}
                      </div>
                    </fieldset>

                    <CapabilityChecklist
                      catalog={workspace.catalog}
                      selected={decision.grants}
                      onChange={(grants) =>
                        changeDecision({ ...decision, grants })
                      }
                      legend="Direct grants"
                    />

                    <CapabilityChecklist
                      catalog={workspace.catalog}
                      selected={decision.restrictions}
                      onChange={(restrictions) =>
                        changeDecision({ ...decision, restrictions })
                      }
                      legend="Restrictions"
                    />
                  </div>
                )}

                <button
                  type="button"
                  className={lifecycleButton}
                  disabled={decision.mode === "replace" && !workspace}
                  onClick={() => void previewDecision()}
                >
                  <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
                  Preview access decision
                </button>
              </fieldset>
            )}

            {preview && (
              <PermissionSummary
                title="Proposed permissions after rehire"
                configuration={preview.proposed}
                templateNames={templateNames}
              />
            )}

            {preview && (
              <label className="flex min-h-10 cursor-pointer items-start gap-2.5 rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-xs font-medium text-slate-800">
                <input
                  type="checkbox"
                  className="mt-0.5 h-4 w-4 shrink-0 rounded border-slate-300 text-brand-primary focus:ring-brand-primary"
                  disabled={busy || reviewed}
                  checked={confirmed}
                  onChange={(e) => setConfirmed(e.target.checked)}
                />
                <span>
                  I reviewed the previous and proposed access, including restrictions and compatibility grants.
                </span>
              </label>
            )}

            <p className="text-[11px] leading-relaxed text-slate-500">
              Review requires an 8–240 character reason. Recording a review does not restore access on its own, and independent archive or global suspension restrictions remain in effect.
            </p>

            {reviewed && (
              <p
                role="status"
                className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs font-medium text-amber-800"
              >
                Access review recorded. Complete the rehire with this unchanged request, or cancel.
              </p>
            )}
          </div>
        )}

        {error && (
          <p
            role="alert"
            className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-medium text-rose-700"
          >
            {error}
          </p>
        )}

        {stale && (
          <p
            role="alert"
            className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs font-medium text-amber-800"
          >
            Status or permissions changed while this dialog was open. Close and reopen to review the latest record.
          </p>
        )}
      </div>
    </ConfirmationModal>
  );
}

function PermissionSummary({
  title,
  configuration,
  templateNames,
}: {
  title: string;
  configuration: Preview["previous"];
  templateNames: Map<string, string>;
}) {
  const templates =
    configuration.roleTemplateIds
      .map((id) => templateNames.get(String(id)) ?? String(id))
      .join(", ") || "None";

  return (
    <section className="space-y-2 rounded-xl border border-slate-200/80 bg-white p-3.5 text-xs">
      <h4 className="font-bold text-slate-900">{title}</h4>
      <dl className="grid gap-1.5 text-[11px] text-slate-600">
        <div>
          <dt className="inline font-semibold text-slate-800">Title: </dt>
          <dd className="inline">{configuration.displayTitle || "None"}</dd>
        </div>
        <div>
          <dt className="inline font-semibold text-slate-800">Templates: </dt>
          <dd className="inline break-words">{templates}</dd>
        </div>
        <div>
          <dt className="inline font-semibold text-slate-800">Direct grants: </dt>
          <dd className="inline break-words">
            {configuration.grants.join(", ") || "None"}
          </dd>
        </div>
        <div>
          <dt className="inline font-semibold text-slate-800">Restrictions: </dt>
          <dd className="inline break-words">
            {configuration.restrictions.join(", ") || "None"}
          </dd>
        </div>
        <div>
          <dt className="inline font-semibold text-slate-800">Effective access: </dt>
          <dd className="inline break-words">
            {configuration.effective.join(", ") || "None"}
          </dd>
        </div>
        <div>
          <dt className="inline font-semibold text-slate-800">Delegation ceiling: </dt>
          <dd className="inline break-words">
            {configuration.ceiling.join(", ") || "None"}
          </dd>
        </div>
        <div>
          <dt className="inline font-semibold text-slate-800">Legacy baseline: </dt>
          <dd className="inline">{configuration.legacyBaseline ? "Yes" : "No"}</dd>
        </div>
      </dl>

      {configuration.compatibilityGrants.length > 0 && (
        <div className="border-t border-slate-100 pt-2">
          <p className="mb-1 text-[11px] font-semibold text-slate-800">
            Scoped grants
          </p>
          <ul className="space-y-1 text-[11px] text-slate-600">
            {configuration.compatibilityGrants.map((grant) => (
              <li
                key={grant.grantId}
                className="rounded-md bg-slate-50 px-2 py-1 break-words"
              >
                <span className="font-mono font-medium text-slate-800">
                  {grant.capability}
                </span>{" "}
                · {grant.scope}
                {grant.programmeId ? ` · programme ${grant.programmeId}` : ""}
                {grant.intakeId ? ` · intake ${grant.intakeId}` : ""} ·{" "}
                {grant.revokedAt
                  ? `Revoked ${new Date(grant.revokedAt).toLocaleString()}`
                  : "Active"}{" "}
                ·{" "}
                {grant.expiresAt
                  ? `Expires ${new Date(grant.expiresAt).toLocaleString()}`
                  : "No expiry"}
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}
