"use client";

import { PersonNameFields, emptyPersonName, RelationshipField, type PersonNameValue } from "@school/shared";
import { normalizeStructuredPersonName } from "@school/shared/name-format";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { useAction, useConvex, useConvexAuth, useConvexConnectionState, useMutation, useQuery } from "convex/react";
import { ConnectionIndicator, useThemePreference } from "@school/ui";
import { useRouter } from "next/navigation";
import { SchoolThemeProvider } from "@school/shared/theme";
import { appToast } from "@school/shared/toast";
import type { Id } from "@school/convex/_generated/dataModel";
import {
  createAttemptRef, createOrResumeApplicationRef, finalizeUploadRef, getDraftRef, getOrCreateGuardianIdentityRef, getOwnedApplicationByPublicIdRef, getOwnDocumentAccessRef, getPublishedOfferingRef, getPublicSchoolHeaderRef, initializeAttemptRef, listGuardianWorkspaceBySlugRef, listPublishedOfferingsRef, requestUploadIntentRef, saveDraftRef, submitApplicationRef, verifyReturnRef,
  type OfferingSummary, type WorkspaceResult,
} from "@school/convex/functions/admissions/refs";
import { useWarmQueryCache } from "@school/auth";
import { useApplySession } from "@/lib/ApplyProvider";
import { authClient } from "@/lib/auth-client";
import { answerDisplay, answerPayload, applicationStateMessage, availabilityMessage, canCheckPayment, canContinueCheckout, conditionMatchesAnswers, correctionAllows, dateInputToUtcTimestamp, documentSelectionError, fieldOptions, formatCloseDate, formatFileSize, formatMoney, isDraftConflict, missingRequiredItemLabels, multiSelectValues, paymentMessage, shortenPaymentReference, validateSubmissionInput } from "@/lib/journey";

export function guardianFacingErrorMessage(error: unknown) {
  const raw = error instanceof Error ? error.message : "";
  if (/VERIFICATION_REQUIRED|verify your email/i.test(raw)) return "Verify your email before continuing. Use the link in the verification message, then retry.";
  if (/OFFERING_UNAVAILABLE/i.test(raw)) return "Online payment is not available for this school yet. Ask the school to finish its payment setup.";
  if (/Storage entitlement is not active/i.test(raw)) return "Document uploads are temporarily unavailable because the school has not finished its storage setup. Contact the school before submitting.";
  if (/Primary contact email is invalid/i.test(raw)) return "Check the guardian’s email address.";
  if (/APPLICATION_INCOMPLETE/i.test(raw)) return "Complete every required question and document before submitting.";
  if (/Document requirement file limit reached/i.test(raw)) return "This document requirement already has the maximum number of files.";
  if (/Document does not satisfy the published type and size requirement/i.test(raw)) return "Choose a file that matches the displayed type and size limits.";
  if (/DRAFT_VERSION_CONFLICT|CAMPAIGN_DRAFT_CONFLICT/i.test(raw)) return "This information changed in another session. Reload the latest version and try again.";
  if (/FRESH_AUTH_REQUIRED|Fresh authentication/i.test(raw)) return "Your sign-in is too old for this secure action. Sign out, sign in again, and retry.";
  if (/PAYMENT_TERMS_MISMATCH|Confirmed payment terms do not match/i.test(raw)) return "The confirmed terms do not match this payment. Review the fee and refund policy, then confirm them again.";
  if (/PAYMENT_REVIEW_REQUIRED|requires review/i.test(raw)) return "This payment needs review. Copy the payment reference and contact the school before trying another checkout.";
  if (/initialization was declined/i.test(raw)) return "The payment provider declined to open checkout. No payment was taken; contact the school if this continues.";
  if (/initialization is unavailable|cannot be initialized/i.test(raw)) return "Secure checkout cannot continue from this payment state. Check the payment status or contact the school.";
  if (/FORBIDDEN|UNAUTHORIZED|NOT_FOUND_OR_DENIED/i.test(raw)) return "You do not have access to complete this action.";
  if (/Failed to fetch|NetworkError|network request/i.test(raw)) return "The service could not be reached. Check your connection and try again.";
  return "We could not complete that request. Please try again.";
}
const errorMessage = guardianFacingErrorMessage;
function applyCallbackURL(path: string) {
  return typeof window === "undefined" ? path : new URL(path, window.location.origin).toString();
}
export function openGuardianAdmissionsDocument(url: string, openedWindow?: Window | null) {
  if (!/^\/api\/admissions\/documents\/[a-f0-9]{64}$/.test(url)) throw new Error("Document access requires a recent sign-in or is unavailable.");
  if (openedWindow) openedWindow.location.assign(url);
  else window.open(url, "_blank", "noopener,noreferrer");
}
function reserveDocumentWindow() { const openedWindow = window.open("about:blank", "_blank"); if (openedWindow) openedWindow.opener = null; return openedWindow; }
function statusLabel(value: string) { return value.replaceAll("_", " "); }
function key() { return crypto.randomUUID().replaceAll("-", ""); }
const MAX_OFFERING_TIMEOUT_MS = 2_147_483_647;

export function findNextOfferingTransitionAt(
  now: number,
  windows: ReadonlyArray<{
    opensAt?: number | null;
    closesAt?: number | null;
    priceTransitionAt?: number | null;
    nextTransitionAt?: number | null;
  }>,
): number | null {
  let earliest: number | null = null;
  for (const item of windows) {
    for (const candidate of [item.opensAt, item.priceTransitionAt, item.nextTransitionAt]) {
      if (typeof candidate === "number" && Number.isFinite(candidate) && candidate > now) {
        earliest = earliest === null ? candidate : Math.min(earliest, candidate);
      }
    }
    if (typeof item.closesAt === "number" && Number.isFinite(item.closesAt)) {
      const closeTransitionAt = Math.floor(item.closesAt) + 1;
      if (closeTransitionAt > now) {
        earliest = earliest === null ? closeTransitionAt : Math.min(earliest, closeTransitionAt);
      }
    }
  }
  return earliest;
}

function useOfferingNow() {
  return useState(() => Date.now());
}

function useOfferingTransition(
  setNow: React.Dispatch<React.SetStateAction<number>>,
  nextTransitionAt: number | null,
) {
  useEffect(() => {
    if (nextTransitionAt === null) return;
    const remaining = nextTransitionAt - Date.now();
    const delay = Math.min(MAX_OFFERING_TIMEOUT_MS, Math.max(0, remaining));
    const timer = window.setTimeout(() => {
      setNow(remaining > MAX_OFFERING_TIMEOUT_MS ? Date.now() : Math.max(Date.now(), Math.ceil(nextTransitionAt)));
    }, delay);
    return () => window.clearTimeout(timer);
  }, [nextTransitionAt, setNow]);
}

function useApplySignOut() {
  const applySession = useApplySession();
  const warmQueryCache = useWarmQueryCache();
  return useCallback(async () => {
    if (applySession) {
      await applySession.signOut();
      return;
    }
    try {
      warmQueryCache?.setEnabled(false);
      await authClient.signOut();
    } catch {
      // Fallback sign-out outside ApplyProvider.
    }
  }, [applySession, warmQueryCache]);
}

function Frame({ schoolSlug, children, guided = false }: { schoolSlug: string; children: React.ReactNode; guided?: boolean }) {
  const theme = useThemePreference(guided);
  const school = useQuery(getPublicSchoolHeaderRef, { schoolSlug });
  return <SchoolThemeProvider primaryColor={school?.primaryColor} accentColor={school?.accentColor} className={guided ? `guided melo-first-bell ${theme.mode}` : "apply-theme"}><div className="apply-shell"><header className="apply-header"><Link href={`/s/${encodeURIComponent(schoolSlug)}`}>{school?.name ?? "School applications"}</Link><div className="apply-header-actions"><ApplyConnection /><Link href={`/s/${encodeURIComponent(schoolSlug)}/account`}>My applications</Link>{guided && <button onClick={()=>theme.onChange(theme.mode==="dark"?"light":"dark")}>{theme.mode==="dark"?"Light":"Dark"} view</button>}</div></header>{children}</div></SchoolThemeProvider>;
}

export function AuthPanel({ schoolSlug }: { schoolSlug: string }) {
  const { data: session, isPending } = authClient.useSession();
  const signOut = useApplySignOut();
  const [email, setEmail] = useState(""), [password, setPassword] = useState(""), [person, setPerson] = useState(emptyPersonName), [register, setRegister] = useState(false), [status, setStatus] = useState(""), [verificationPending, setVerificationPending] = useState(false);
  const nameParts = normalizeStructuredPersonName(person);
  const name = [nameParts.firstName, nameParts.middleName, nameParts.lastName].filter(Boolean).join(" ");
  const callbackURL = applyCallbackURL(`/s/${encodeURIComponent(schoolSlug)}/account`);
  async function resendVerification() { setStatus("Sending a new verification email…"); try { const result = await authClient.sendVerificationEmail({ email, callbackURL }); if (result.error) throw new Error(result.error.message); setVerificationPending(true); setStatus("Verification email sent. Open the link in that email, then return here and sign in."); appToast.success("Verification email sent", { description: "Open the new message to verify your email address." }); } catch (error) { const message = errorMessage(error); setStatus(message); appToast.error("Verification email could not be sent", { description: message }); } }
  async function submit(event: React.FormEvent) { event.preventDefault(); setStatus(register ? "Creating your account…" : "Signing in…"); try { if (register) { const result = await authClient.signUp.email({ email, password, name, callbackURL }); if (result.error) throw new Error(result.error.message); setVerificationPending(true); setStatus("Account created. Check your email, verify it, then return here to sign in."); } else { const result = await authClient.signIn.email({ email, password, callbackURL }); if (result.error) { if (/verify|verified/i.test(result.error.message ?? "")) setVerificationPending(true); throw new Error(result.error.message); } setStatus("Signed in. You can continue to your application workspace."); } } catch (error) { setStatus(errorMessage(error)); } }
  if (isPending) return <p role="status">Checking sign-in…</p>;
  if (session?.user) return <div className="status success"><strong>Signed in as {session.user.email}</strong><div className="actions"><Link className="primary" href={`/s/${encodeURIComponent(schoolSlug)}/account`}>Open my applications</Link><button className="secondary" onClick={() => void signOut()}>Sign out</button></div></div>;
  return <form onSubmit={(event) => void submit(event)}><h2>{register ? "Create guardian account" : "Guardian sign in"}</h2><p className="muted">Applications and payment slots belong to the signed-in guardian account.</p>{register ? <PersonNameFields value={person} onChange={setPerson} /> : null}<label className="field">Email<input required type="email" autoComplete="email" value={email} onChange={(event) => setEmail(event.target.value)} /></label><label className="field">Password<input required minLength={8} type="password" autoComplete={register ? "new-password" : "current-password"} value={password} onChange={(event) => setPassword(event.target.value)} /></label><div className="actions"><button className="primary">{register ? "Create account" : "Sign in"}</button><button type="button" className="secondary" onClick={() => setRegister((value) => !value)}>{register ? "Use existing account" : "Create account"}</button>{!register ? <a className="secondary" href={`/forgot-password?returnTo=${encodeURIComponent(`/s/${schoolSlug}/account`)}`}>Forgot password?</a> : null}{verificationPending && email ? <button type="button" className="secondary" onClick={() => void resendVerification()}>Resend verification email</button> : null}</div>{status ? <p className="status" role="status" aria-live="polite">{status}</p> : null}</form>;
}

export function SchoolLanding({ schoolSlug }: { schoolSlug: string }) {
  const [now, setNow] = useOfferingNow();
  const data = useQuery(listPublishedOfferingsRef, { schoolSlug, now });
  const nextTransitionAt = data?.available ? findNextOfferingTransitionAt(now, data.offerings) : null;
  useOfferingTransition(setNow, nextTransitionAt);
  return <Frame schoolSlug={schoolSlug}><main>{data === undefined ? <section className="apply-card"><p role="status">Loading current admissions information…</p></section> : !data.available ? <section className="apply-card"><h1>Applications unavailable</h1><p className="status warn">This school does not currently have an available admissions workspace.</p></section> : <><section className="apply-card"><h1>{data.school.name} applications</h1><p className="muted">Choose an intake to see available places and published fees.</p>{data.offerings.length ? data.offerings.map((offer) => <Offering key={offer.intakeSlug} schoolSlug={schoolSlug} offer={offer} />) : <p className="status warn">No published intakes are currently listed.</p>}</section><section className="apply-card"><AuthPanel schoolSlug={schoolSlug} /></section></>}</main></Frame>;
}

function Offering({ schoolSlug, offer }: { schoolSlug: string; offer: OfferingSummary }) { return <article className="offer"><div><span className={`pill ${offer.availability}`}>{statusLabel(offer.availability)}</span><h2>{offer.programmeName ?? offer.intakeName}</h2><p className="muted">{offer.intakeName} · {offer.cycleLabel}</p><p>{availabilityMessage(offer.availability, offer.opensAt)}</p>{offer.amountMinor !== null && offer.currency && offer.feeDisclosure ? <div><strong>{formatMoney(offer.amountMinor, offer.currency)}</strong><p>{offer.feeDisclosure}</p><p className="muted">Refund policy: {offer.refundPolicyKey}</p></div> : <p className="muted">No currently effective published fee is available.</p>}</div><div><Link className="secondary" href={`/s/${encodeURIComponent(schoolSlug)}/i/${encodeURIComponent(offer.intakeSlug)}`}>View intake</Link></div></article>; }

export function IntakeLanding({ schoolSlug, intakeSlug }: { schoolSlug: string; intakeSlug: string }) {
  const [now, setNow] = useOfferingNow();
  const data = useQuery(getPublishedOfferingRef, { schoolSlug, intakeSlug, now });
  const nextTransitionAt = data
    ? findNextOfferingTransitionAt(now, [data.link, data, ...(data.available ? [data.intake] : [])])
    : null;
  useOfferingTransition(setNow, nextTransitionAt);
  return <Frame schoolSlug={schoolSlug}><main><section className="apply-card">{data === undefined ? <p role="status">Loading published offering…</p> : !data.available ? <><h1>Intake unavailable</h1><p className="status warn">{availabilityMessage(data.link.availability, data.link.opensAt ?? undefined)}</p></> : <><p className="eyebrow-row"><span className="pill open">open</span><span className="muted">Applications close {formatCloseDate(data.intake.closesAt)}</span></p><h1>{data.programme.name}</h1>{data.programme.description ? <p>{data.programme.description}</p> : null}<h2>{data.intake.name} · {data.intake.cycleLabel}</h2><div className="status"><p className="fee-amount">{formatMoney(data.price.amountMinor, data.price.currency)}</p><p>{data.price.feeDisclosure}</p><p>Refund policy: {data.price.refundPolicyKey}</p></div><p className="muted">Payment purchases one application slot for one child. Payment does not mean admission.</p></>}</section><section className="apply-card"><AuthPanel schoolSlug={schoolSlug} /></section></main></Frame>;
}

function VerificationRecovery({ email, retry }: { email: string; retry: () => void }) {
  const signOut = useApplySignOut();
  const [status, setStatus] = useState("");
  async function resend() { setStatus("Sending verification email…"); try { const result = await authClient.sendVerificationEmail({ email, callbackURL: applyCallbackURL(window.location.pathname) }); if (result.error) throw new Error(result.error.message); setStatus("Verification email sent. Use its link, then return and retry."); appToast.success("Verification email sent", { description: "Open the new message to verify your email address." }); } catch (error) { const message = errorMessage(error); setStatus(message); appToast.error("Verification email could not be sent", { description: message }); } }
  return <div className="status warn"><p>Verify this email before applying. If verification is complete, retry identity setup.</p><div className="actions"><button className="secondary" onClick={() => void resend()}>Resend verification email</button><button className="secondary" onClick={retry}>Retry verified identity</button><button className="secondary" onClick={() => void signOut()}>Sign out</button></div>{status ? <p role="status">{status}</p> : null}</div>;
}

function useGuardianReady() {
  const { data: session, isPending } = authClient.useSession();
  const convex = useConvexAuth();
  const applySession = useApplySession();
  const createIdentity = useMutation(getOrCreateGuardianIdentityRef);
  const cacheScopeKey =
    session?.user?.id && session?.session?.id
      ? `${session.user.id}:${session.session.id}`
      : null;
  const localScopeKey =
    cacheScopeKey ??
    (session?.user ? `${session.user.id ?? session.user.email ?? "user"}:${session.session?.id ?? "session"}` : null);
  const isCachedReady = Boolean(
    cacheScopeKey && applySession?.verifiedGuardianScopeKey === cacheScopeKey,
  );
  const [retryCount, setRetryCount] = useState(0);
  const [localState, setLocalState] = useState<{
    scopeKey: string | null;
    status: "idle" | "loading" | "ready" | "error";
    error: string;
  }>({ scopeKey: null, status: "idle", error: "" });

  const status = isCachedReady
    ? "ready"
    : localState.scopeKey === localScopeKey
      ? localState.status
      : "idle";
  const error = isCachedReady
    ? ""
    : localState.scopeKey === localScopeKey
      ? localState.error
      : "";

  useEffect(() => {
    if (!session?.user || !convex.isAuthenticated || !localScopeKey || isCachedReady) return;
    let cancelled = false;
    setLocalState({ scopeKey: localScopeKey, status: "loading", error: "" });
    const ensure =
      applySession && cacheScopeKey
        ? applySession.ensureGuardianIdentity(cacheScopeKey)
        : createIdentity({}).then(() => undefined);
    void ensure
      .then(() => {
        if (!cancelled) {
          setLocalState({ scopeKey: localScopeKey, status: "ready", error: "" });
        }
      })
      .catch((cause) => {
        if (cancelled) return;
        const message = errorMessage(cause);
        setLocalState({ scopeKey: localScopeKey, status: "error", error: message });
        appToast.warning("Email verification required", {
          description: message,
          id: "guardian-verification-required",
        });
      });
    return () => {
      cancelled = true;
    };
  }, [applySession, cacheScopeKey, convex.isAuthenticated, createIdentity, isCachedReady, localScopeKey, retryCount, session?.user]);

  const retry = useCallback(() => {
    setRetryCount((count) => count + 1);
  }, []);

  return {
    session,
    loading: isPending || convex.isLoading || status === "loading",
    ready: Boolean(session?.user) && convex.isAuthenticated && status === "ready",
    error,
    retry,
  };
}

type PaymentAttempt = Omit<WorkspaceResult["attempts"][number], "createdAt"> & { createdAt?: number };

export function PaymentAttemptCard({ attempt, busy, confirmed, onConfirm, onContinue, onCheck, onCopy }: { attempt: PaymentAttempt; busy: boolean; confirmed: boolean; onConfirm: (confirmed: boolean) => void; onContinue: (attempt: PaymentAttempt) => void; onCheck: (attempt: PaymentAttempt) => void; onCopy: (attempt: PaymentAttempt) => void }) {
  const terms = attempt.terms;
  const hasSplitBreakdown = attempt.routingMode === "mode_b_split" && typeof attempt.portalServiceFeeMinor === "number" && attempt.portalServiceFeeMinor > 0 && typeof attempt.grossAmountMinor === "number";
  return <article className="offer"><div><strong>{formatMoney(terms.amountMinor, terms.currency)}</strong><span className={`pill ${attempt.state}`}>{statusLabel(attempt.state)}</span>{hasSplitBreakdown ? <div className="muted"><div>Admissions form: {formatMoney(terms.amountMinor, terms.currency)}</div><div>Portal service fee: {formatMoney(attempt.portalServiceFeeMinor!, terms.currency)}</div><div><strong>Total to pay: {formatMoney(attempt.grossAmountMinor!, terms.currency)}</strong></div></div> : null}<p>{terms.feeDisclosure}</p><p className="muted">Refund policy: {terms.refundPolicyKey}</p><p>{paymentMessage(attempt.state)}</p><p className="muted">Reference: <code>{shortenPaymentReference(attempt.reference)}</code></p>{canContinueCheckout(attempt.state) ? <label className="field"><span><input type="checkbox" checked={confirmed} disabled={busy} onChange={(event) => onConfirm(event.target.checked)} /> I confirm these purchase-attempt fee and refund terms. I understand payment buys one application slot and does not mean admission or reserve a place.</span></label> : null}</div><div className="actions">{canContinueCheckout(attempt.state) ? <button className="primary" disabled={busy || !confirmed} onClick={() => onContinue(attempt)}>{attempt.state === "created" ? "Continue secure checkout" : "Resume secure checkout"}</button> : null}{canCheckPayment(attempt.state) ? <button className="secondary" disabled={busy} onClick={() => onCheck(attempt)}>Check payment</button> : null}<button className="secondary" disabled={busy} onClick={() => onCopy(attempt)}>Copy reference</button></div></article>;
}

export function CheckoutOffer({ offer, busy, confirmed, onConfirm, onCheckout }: { offer: OfferingSummary & { productSlug: string; amountMinor: number; currency: string }; busy: boolean; confirmed: boolean; onConfirm: (confirmed: boolean) => void; onCheckout: () => void }) {
  return <article className="offer"><div><strong>{offer.productName} · {formatMoney(offer.amountMinor, offer.currency)}</strong><p>{offer.feeDisclosure}</p><p className="muted">Refund policy: {offer.refundPolicyKey ?? "Contact the school for the published policy."}</p><label className="field"><span><input type="checkbox" checked={confirmed} disabled={busy} onChange={(event) => onConfirm(event.target.checked)} /> I confirm this fee and refund policy. I understand payment buys one application slot and does not mean admission or reserve a place.</span></label></div><button className="primary" disabled={busy || !confirmed} onClick={onCheckout}>Start secure checkout</button></article>;
}

export function GuardianAccount({ schoolSlug }: { schoolSlug: string }) {
  const guardian = useGuardianReady(); const router = useRouter();
  const workspace = useQuery(listGuardianWorkspaceBySlugRef, guardian.ready ? { schoolSlug, limit: 100 } : "skip");
  const [now, setNow] = useOfferingNow();
  const catalogue = useQuery(listPublishedOfferingsRef, guardian.session?.user ? { schoolSlug, now } : "skip");
  const nextTransitionAt = catalogue?.available ? findNextOfferingTransitionAt(now, catalogue.offerings) : null;
  useOfferingTransition(setNow, nextTransitionAt);
  const createAttempt = useMutation(createAttemptRef), initialize = useAction(initializeAttemptRef), verify = useAction(verifyReturnRef), reserve = useMutation(createOrResumeApplicationRef);
  const [status, setStatus] = useState(""), [busy, setBusy] = useState(false), [confirmedProduct, setConfirmedProduct] = useState<string | null>(null), [confirmedAttemptTerms, setConfirmedAttemptTerms] = useState<string | null>(null), [createdAttempt, setCreatedAttempt] = useState<PaymentAttempt | null>(null);
  if (!guardian.session?.user) return <Frame schoolSlug={schoolSlug}><section className="apply-card"><AuthPanel schoolSlug={schoolSlug} /></section></Frame>;
  async function continueCheckout(attempt: PaymentAttempt) { setBusy(true); setStatus("Opening the existing secure checkout…"); try { const initialized = await initialize({ reference: attempt.reference, confirmedTermsDigest: attempt.terms.termsDigest, returnOrigin: window.location.origin }); setStatus(paymentMessage(initialized.state)); window.location.assign(initialized.authorizationUrl); } catch (error) { const text = errorMessage(error); setStatus(text); appToast.error("Checkout could not continue", { description: text }); setBusy(false); } }
  async function checkout(productSlug: string) { setBusy(true); setStatus("Preparing secure checkout…"); try { const attempt = await createAttempt({ schoolSlug, productSlug, idempotencyKey: key() }); setCreatedAttempt(attempt); setConfirmedProduct(null); setConfirmedAttemptTerms(null); setStatus(attempt.replayed ? "You have an unfinished payment. Review and confirm its terms before continuing." : "Review the fee and refund terms before continuing."); } catch (error) { const text = errorMessage(error); setStatus(text); appToast.error("Checkout could not start", { description: text }); } finally { setBusy(false); } }
  async function checkPayment(attempt: PaymentAttempt) { setBusy(true); setStatus("Checking this payment securely with the provider…"); try { const result = await verify({ reference: attempt.reference }); setCreatedAttempt(result); const text = paymentMessage(result.state); setStatus(text); if (result.state === "paid") appToast.success("Payment verified", { description: text }); else appToast.info("Payment status checked", { description: text }); } catch (error) { const text = errorMessage(error); setStatus(text); appToast.error("Payment could not be checked", { description: text }); } finally { setBusy(false); } }
  async function copyReference(attempt: PaymentAttempt) { setBusy(true); try { await navigator.clipboard.writeText(attempt.reference); setStatus("Payment reference copied."); appToast.success("Payment reference copied"); } catch { const text = "The payment reference could not be copied. Try again or contact the school."; setStatus(text); appToast.error("Reference could not be copied", { description: text }); } finally { setBusy(false); } }
  async function start(entitlementId: Id<"admissionsEntitlements">) { setBusy(true); setStatus("Starting this child’s application…"); try { const application = await reserve({ entitlementId }); router.push(`/s/${encodeURIComponent(schoolSlug)}/applications/${encodeURIComponent(application.publicId)}`); } catch (error) { const text = errorMessage(error); setStatus(text); appToast.error("Application could not start", { description: text }); setBusy(false); } }
  const attempts = workspace ? (createdAttempt && !workspace.attempts.some((attempt) => attempt.reference === createdAttempt.reference) ? [createdAttempt, ...workspace.attempts] : workspace.attempts) : createdAttempt ? [createdAttempt] : [];
  const accountStatus = guardian.error || status;
  return <Frame schoolSlug={schoolSlug}><main><section className="apply-card"><h1>My applications</h1><p role="status" aria-live="polite" className={accountStatus ? "status" : "status-empty"}>{accountStatus}</p>{guardian.error ? <VerificationRecovery email={guardian.session.user.email} retry={guardian.retry} /> : guardian.loading || workspace === undefined ? <p>Loading your applications…</p> : <div className="apply-grid two">{workspace.applications.map((application) => <article className="apply-card" key={application.applicationId}><span className={`pill ${application.state}`}>{statusLabel(application.state)}</span><h2>Application {application.publicId}</h2><p>{applicationStateMessage(application.state)}</p><Link className="primary" href={`/s/${encodeURIComponent(schoolSlug)}/applications/${encodeURIComponent(application.publicId)}`}>Resume or view status</Link></article>)}{workspace.entitlements.filter((slot) => slot.state === "available").map((slot) => <article className="apply-card" key={slot.entitlementId}><span className="pill paid">paid slot</span><h2>One-child application slot</h2><p>A paid slot lets you submit one application. It is not admission and does not reserve a school place.</p><button className="primary" disabled={busy} onClick={() => void start(slot.entitlementId)}>Start this child’s application</button></article>)}</div>}</section><section className="apply-card"><h2>Payment attempts</h2>{attempts.length ? attempts.map((attempt) => { const confirmationKey = `${attempt.reference}:${attempt.terms.termsDigest}`; return <PaymentAttemptCard key={attempt.reference} attempt={attempt} busy={busy} confirmed={confirmedAttemptTerms === confirmationKey} onConfirm={(checked) => setConfirmedAttemptTerms(checked ? confirmationKey : null)} onContinue={(item) => void continueCheckout(item)} onCheck={(item) => void checkPayment(item)} onCopy={(item) => void copyReference(item)} />; }) : <p className="muted">No payment attempts yet.</p>}</section><section className="apply-card"><h2>Buy another one-child slot</h2>{catalogue?.available ? catalogue.offerings.map((item) => { if (item.availability !== "open" || !item.productSlug || item.amountMinor === null || !item.currency) return null; const productSlug = item.productSlug; const confirmed = confirmedProduct === productSlug; return <CheckoutOffer key={item.intakeSlug} offer={{ ...item, productSlug, amountMinor: item.amountMinor, currency: item.currency }} busy={busy} confirmed={confirmed} onConfirm={(checked) => setConfirmedProduct(checked ? productSlug : null)} onCheckout={() => void checkout(productSlug)} />; }) : <p className="muted">No purchasable offering is currently available.</p>}</section></main></Frame>;
}

export function PaystackReturn({ schoolSlug, reference }: { schoolSlug: string; reference: string | null }) {
  const guardian = useGuardianReady(); const verify = useAction(verifyReturnRef); const [state, setState] = useState<"idle" | "checking" | "done" | "retry">("idle"), [paymentState, setPaymentState] = useState<string | null>(null), [status, setStatus] = useState("Checking your payment…"), [checks, setChecks] = useState(0);
  useEffect(() => { if (!guardian.ready || !reference || state !== "idle" || checks >= 3) return; setState("checking"); setChecks((value) => value + 1); setStatus("Confirming your payment with Paystack…"); void verify({ reference }).then((result) => { setPaymentState(result.state); setStatus(paymentMessage(result.state)); setState(canCheckPayment(result.state) ? "retry" : "done"); }).catch((error) => { setState("retry"); setStatus(errorMessage(error)); }); }, [checks, guardian.ready, reference, state, verify]);
  const tone = paymentState === "paid" ? "success" : state === "retry" ? "warn" : paymentState === "failed" || paymentState === "reversed" ? "error" : "";
  return <Frame schoolSlug={schoolSlug}><section className="apply-card"><h1>Payment return</h1>{!reference ? <p className="status error">No payment reference was provided. No payment claim has been accepted.</p> : <p className={`status ${tone}`} role="status" aria-live="polite">{status}</p>}<p className="muted">Payment is confirmed with Paystack, not from the link you arrived on. A paid status appears only after that confirmation. You can check up to three times per visit.</p>{state === "retry" && checks < 3 ? <button className="secondary" onClick={() => setState("idle")}>Check payment again</button> : null}{state === "retry" && checks >= 3 ? <p className="status warn">The check limit was reached. Return to your applications and try again later.</p> : null}<Link className="primary" href={`/s/${encodeURIComponent(schoolSlug)}/account`}>Return to my applications</Link></section></Frame>;
}

export function GuardianApplication({ schoolSlug, publicId }: { schoolSlug: string; publicId: string }) {
  const guardian = useGuardianReady();
  const owned = useQuery(getOwnedApplicationByPublicIdRef, guardian.ready ? { schoolSlug, publicId } : "skip");
  const draft = useQuery(getDraftRef, owned ? { applicationId: owned.applicationId } : "skip");
  if (!guardian.session?.user) return <Frame schoolSlug={schoolSlug}><section className="apply-card"><AuthPanel schoolSlug={schoolSlug} /></section></Frame>;
  if (guardian.error) return <Frame schoolSlug={schoolSlug}><section className="apply-card"><h1>Identity verification required</h1><p role="alert">{guardian.error}</p><VerificationRecovery email={guardian.session.user.email} retry={guardian.retry} /></section></Frame>;
  if (owned === null) return <Frame schoolSlug={schoolSlug}><section className="apply-card"><h1>Application unavailable</h1><p>This application is not linked to your account.</p></section></Frame>;
  if (!owned || !draft) return <Frame schoolSlug={schoolSlug}><section className="apply-card"><p role="status">Loading your private application…</p></section></Frame>;
  return <ApplicationForm key={`${owned.applicationId}:${draft.currentRevision}:${draft.state}`} publicId={publicId} schoolSlug={schoolSlug} applicationId={owned.applicationId} draft={draft} financialHold={owned.financialHold} safeMessages={owned.safeMessages} conversion={owned.conversion} />;
}

type Draft = NonNullable<ReturnType<typeof useQuery<typeof getDraftRef>>>;
type ContactDraft = PersonNameValue & { relationship: string; email: string; phone: string; address: string; addressMode: "residential" | "different" };

export function ApplicationForm({
  publicId,
  schoolSlug,
  applicationId,
  draft,
  financialHold,
  safeMessages,
  conversion,
}: {
  publicId?: string;
  schoolSlug: string;
  applicationId: Id<"admissionsApplications">;
  draft: Draft;
  financialHold: boolean;
  safeMessages: string[];
  conversion: {
    state: "processing" | "completed" | "needs_attention";
    message: string;
    admissionNumber: string | null;
  } | null;
}) {
  const convex = useConvex();
  const saveMutation = useMutation(saveDraftRef),
    submitMutation = useMutation(submitApplicationRef),
    requestIntent = useMutation(requestUploadIntentRef),
    finalize = useMutation(finalizeUploadRef),
    getOwnAccess = useMutation(getOwnDocumentAccessRef);

  const [selected, setSelected] = useState("");
  const [editing, setEditing] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const [uploading, setUploading] = useState(false);
  const [submittedRevision, setSubmittedRevision] = useState(0);
  const initialized = useRef(false);
  const [version, setVersion] = useState(draft.draftVersion),
    [status, setStatus] = useState(""),
    [conflict, setConflict] = useState(false),
    [saving, setSaving] = useState(false);
  const [profile, setProfile] = useState({
      firstName: "",
      middleName: "",
      lastName: "",
      dateOfBirth: "",
      gender: "",
      preferredName: "",
      nationality: "",
      countryOfBirth: "",
      previousSchool: "",
      lastClass: "",
      emergencyContactName: "",
      emergencyContactPhone: "",
      address: "",
    }),
    [contact, setContact] = useState<ContactDraft>({
      ...emptyPersonName,
      relationship: "",
      email: "",
      phone: "",
      address: "",
      addressMode: "residential",
    }),
    [entry, setEntry] = useState(""),
    [answers, setAnswers] = useState<Record<string, string>>({}),
    [signerName, setSignerName] = useState(""),
    [signerRelationship, setSignerRelationship] = useState(""),
    [accepted, setAccepted] = useState(false);
  const [upload, setUpload] = useState<{
    progress: number;
    status: string;
    intentId?: Id<"admissionsDocumentUploadIntents">;
  }>({ progress: 0, status: "No upload in progress." });
  const [submissionError, setSubmissionError] = useState<string | null>(null);
  const adoptServerDraft = useCallback(() => {
    setProfile({
      firstName: draft.profile?.firstName ?? "",
      middleName: draft.profile?.middleName ?? "",
      lastName: draft.profile?.lastName ?? "",
      dateOfBirth: draft.profile ? new Date(draft.profile.dateOfBirth).toISOString().slice(0, 10) : "",
      gender: draft.profile?.gender ?? "",
      preferredName: draft.profile?.preferredName ?? "",
      nationality: draft.profile?.nationality ?? "",
      countryOfBirth: draft.profile?.countryOfBirth ?? "",
      previousSchool: draft.profile?.previousSchool ?? "",
      lastClass: draft.profile?.lastClass ?? "",
      emergencyContactName: draft.profile?.emergencyContactName ?? "",
      emergencyContactPhone: draft.profile?.emergencyContactPhone ?? "",
      address: draft.profile?.address ?? "",
    });
    setContact({
      fullName: draft.primaryContact?.fullName ?? "",
      firstName: draft.primaryContact?.firstName ?? "",
      middleName: draft.primaryContact?.middleName ?? "",
      lastName: draft.primaryContact?.lastName ?? "",
      structured: !draft.primaryContact || Boolean(draft.primaryContact.firstName && draft.primaryContact.lastName),
      relationship: draft.primaryContact?.relationship ?? "",
      email: draft.primaryContact?.email ?? "",
      phone: draft.primaryContact?.phone ?? "",
      address: draft.primaryContact?.address ?? "",
      addressMode: draft.primaryContact?.addressMode ?? (draft.primaryContact?.address ? "different" : "residential"),
    });
    setEntry(draft.requestedEntryLabel ?? "");
    setAnswers(
      Object.fromEntries(
        draft.answers.map((answer) => [
          answer.fieldKey,
          answerDisplay(
            draft.form.fields.find((field) => field.fieldKey === answer.fieldKey)?.kind ?? "text",
            answer.serializedValue,
          ),
        ]),
      ),
    );
    setVersion(draft.draftVersion);
    setConflict(false);
  }, [draft]);
  useEffect(() => {
    if (initialized.current) return;
    initialized.current = true;
    adoptServerDraft();
  }, [adoptServerDraft]);
  const editable = !financialHold && (draft.state === "draft" || draft.state === "changes_requested");
  const correctionKeys = draft.correction?.fieldKeys;
  const fieldLabel = (key: string) =>
    draft.form.fields.find((f) => f.fieldKey === key)?.label ??
    { profile: "Child details", primaryContact: "Guardian details", requestedEntryLabel: "Requested class" }[key] ??
    statusLabel(key);
  const correctionScopeLabels = draft.correction
    ? [
        ...draft.correction.fieldKeys.map(fieldLabel),
        ...draft.correction.requirementIds.map(
          (requirementId) =>
            draft.form.requirements.find((requirement) => requirement.requirementId === requirementId)?.label ??
            "requested document",
        ),
      ]
    : [];
  const fieldKinds = new Map(draft.form.fields.map((field) => [field.fieldKey, field.kind]));
  const fieldIsVisible = (field: Draft["form"]["fields"][number]) =>
    field.requiredMode !== "conditional" || conditionMatchesAnswers(field.conditionalRuleJson, answers, fieldKinds);
  const requirementIsVisible = (requirement: Draft["form"]["requirements"][number]) =>
    requirement.requiredMode !== "conditional" ||
    conditionMatchesAnswers(requirement.conditionJson, answers, fieldKinds);
  async function save(quiet = false): Promise<number | null> {
    if (missingDraftItems.length) {
      setStatus("Before saving, complete: " + missingDraftItems.join(", ") + ".");
      return null;
    }
    setSubmissionError(null);
    setSaving(true);
    setConflict(false);
    setStatus("Saving draft…");
    try {
      const keysToClear = draft.form.fields
        .filter(
          (field) =>
            (!fieldIsVisible(field) || !answers[field.fieldKey]?.trim()) &&
            draft.answers.some((answer) => answer.fieldKey === field.fieldKey) &&
            correctionAllows(draft.state, correctionKeys, field.fieldKey),
        )
        .map((field) => field.fieldKey);

      const payloadAnswers = draft.form.fields
        .filter(
          (field) =>
            fieldIsVisible(field) &&
            answers[field.fieldKey]?.trim() &&
            !keysToClear.includes(field.fieldKey) &&
            correctionAllows(draft.state, correctionKeys, field.fieldKey),
        )
        .map((field) => ({ fieldKey: field.fieldKey, ...answerPayload(field.kind, answers[field.fieldKey]) }));
      const result = await saveMutation({
        applicationId,
        expectedVersion: version,
        mutationKey: key(),
        ...(correctionAllows(draft.state, correctionKeys, "requestedEntryLabel") ? { requestedEntryLabel: entry } : {}),
        ...(correctionAllows(draft.state, correctionKeys, "profile")
          ? { profile: { ...profile, dateOfBirth: dateInputToUtcTimestamp(profile.dateOfBirth) } }
          : {}),
        ...(correctionAllows(draft.state, correctionKeys, "primaryContact")
          ? {
              primaryContact: {
                fullName: contact.structured
                  ? [contact.firstName, contact.middleName, contact.lastName].filter(Boolean).join(" ")
                  : contact.fullName,
                ...(contact.structured
                  ? {
                      firstName: contact.firstName,
                      middleName: contact.middleName,
                      lastName: contact.lastName,
                    }
                  : {}),
                relationship: contact.relationship,
                ...(contact.email ? { email: contact.email } : {}),
                ...(contact.phone ? { phone: contact.phone } : {}),
                addressMode: contact.addressMode,
                ...(contact.addressMode === "different" && contact.address ? { address: contact.address } : {}),
              },
            }
          : {}),
        answers: payloadAnswers,
        ...(keysToClear.length ? { clearAnswerKeys: keysToClear } : {}),
      });
      setVersion(result.draftVersion);
      setStatus("Draft saved. Resume it from My applications.");
      if (!quiet) appToast.success("Application saved");
      return result.draftVersion;
    } catch (error) {
      if (isDraftConflict(error)) {
        setConflict(true);
        setStatus(
          "A newer server version exists. Reload every server value before retrying; your current edits have not been submitted.",
        );
      } else setStatus(errorMessage(error));
      return null;
    } finally {
      setSaving(false);
    }
  }
  async function uploadFile(requirementId: Id<"admissionsDocumentRequirements">, file: File) {
    const requirement = draft.form.requirements.find((candidate) => candidate.requirementId === requirementId);
    if (!requirement) return;
    const activeFileCount = draft.documents.filter(
      (document) =>
        document.requirementId === requirementId && document.state !== "deleted" && document.state !== "superseded",
    ).length;
    const replacementAllowed =
      requirement.maxFiles === 1 &&
      activeFileCount === 1 &&
      (draft.state === "draft" || Boolean(draft.correction?.requirementIds.includes(requirementId)));
    const selectionError = documentSelectionError({
      file,
      acceptedMimeTypes: requirement.acceptedMimeTypes,
      maxBytes: requirement.maxBytes,
      maxFiles: requirement.maxFiles,
      activeFileCount,
      replacementAllowed,
    });
    if (selectionError) {
      setUpload({ progress: 0, status: selectionError });
      appToast.error("Document could not be uploaded", { description: selectionError });
      return;
    }
    setUploading(true);
    setUpload({ progress: 0, status: "Preparing file…" });
    try {
      const digest = await crypto.subtle.digest("SHA-256", await file.arrayBuffer());
      const sha256 = Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
      const intent = await requestIntent({
        applicationId,
        requirementId,
        fileName: file.name,
        contentType: file.type,
        size: file.size,
        sha256,
      });
      setUpload({ progress: 0, status: "Uploading…" });
      await xhrUpload(intent, file, (progress) => setUpload({ progress, status: `Uploading ${progress}%…` }));
      setUpload({ progress: 100, status: "Finishing upload…", intentId: intent.uploadIntentId });
      await finalize({ uploadIntentId: intent.uploadIntentId });
      setUpload({ progress: 100, status: "Upload finalized securely." });
      appToast.success("Document uploaded");
    } catch (error) {
      const message = errorMessage(error);
      setUpload((current) => ({
        ...current,
        status: `${message}${current.intentId ? " Use retry finalize if the transfer completed." : ""}`,
      }));
      appToast.error("Document could not be uploaded", { description: message });
    } finally {
      setUploading(false);
    }
  }
  function viewOwnDocument(documentKey: string) {
    const openedWindow = reserveDocumentWindow();
    void getOwnAccess({ documentKey, action: "view" })
      .then((result) => {
        if (result.status !== "available")
          throw new Error("Document access requires a recent sign-in or is unavailable.");
        openGuardianAdmissionsDocument(result.url, openedWindow);
      })
      .catch((error) => {
        openedWindow?.close();
        setUpload((current) => ({ ...current, status: errorMessage(error) }));
      });
  }

  const emergencyPhone = profile.emergencyContactPhone.trim();
  const invalidEmergencyPhone =
    emergencyPhone &&
    (!/^\+?[\d\s().-]+$/.test(emergencyPhone) || !/^\d{7,15}$/.test(emergencyPhone.replace(/\D/g, "")));
  const contactEditable = correctionAllows(draft.state, correctionKeys, "primaryContact");
  const missingDraftItems = [
    !profile.firstName.trim() ? "Child first name" : null,
    !profile.lastName.trim() ? "Child last name" : null,
    !profile.dateOfBirth ||
    !(dateInputToUtcTimestamp(profile.dateOfBirth) > 0 && dateInputToUtcTimestamp(profile.dateOfBirth) < Date.now())
      ? "Child date of birth"
      : null,
    contactEditable && !(contact.structured ? contact.firstName.trim() && contact.lastName.trim() : contact.fullName.trim())
      ? "Primary contact name"
      : null,
    contactEditable && !contact.relationship.trim() ? "Primary contact relationship" : null,
    profile.emergencyContactPhone.trim() && !profile.emergencyContactName.trim() ? "Emergency contact name" : null,
    profile.emergencyContactName.trim() && !profile.emergencyContactPhone.trim() ? "Emergency contact phone" : null,
    invalidEmergencyPhone ? "Emergency phone with 7 to 15 digits" : null,
  ].filter((item): item is string => Boolean(item));
  const missingCoreItems = entry.trim() ? missingDraftItems : [...missingDraftItems, "Class applying for"];
  const missingPublishedItems = missingRequiredItemLabels({
    fields: draft.form.fields,
    requirements: draft.form.requirements.map((requirement) => ({
      ...requirement,
      requirementId: String(requirement.requirementId),
    })),
    answers,
    fieldKinds,
    documents: draft.documents.map((document) => ({
      requirementId: document.requirementId ? String(document.requirementId) : null,
      state: document.state,
    })),
  });
  async function submit() {
    const validation = validateSubmissionInput({ signerName, signerRelationship, declarationAccepted: accepted });
    const message =
      validation ??
      ([...missingCoreItems, ...missingPublishedItems].length
        ? `Complete these required items: ${[...missingCoreItems, ...missingPublishedItems].join(", ")}.`
        : null);
    if (message) {
      setSubmissionError(message);
      setStatus(message);
      appToast.error("Application is not ready to submit", { description: message });
      return;
    }
    setSubmissionError(null);
    setStatus("Saving current values before submission…");
    const savedVersion = await save(true);
    if (savedVersion === null) {
      appToast.error("Application could not be saved");
      return;
    }
    setSaving(true);
    setStatus("Submitting your application…");
    try {
      if (draft.correction) {
        const saved = await convex.query(getDraftRef, { applicationId });
        if (!saved || saved.draftVersion !== savedVersion) throw new Error("DRAFT_VERSION_CONFLICT");
        const unchanged = [
          ...(saved.correction?.unchangedFieldKeys ?? []).map(fieldLabel),
          ...(saved.correction?.unchangedRequirementIds ?? []).map(
            (id) => draft.form.requirements.find((r) => r.requirementId === id)?.label ?? "Requested document",
          ),
        ];
        if (unchanged.length) {
          setSubmissionError("Update these requested items before resubmitting: " + unchanged.join(", ") + ".");
          setStatus("");
          return;
        }
      }
      const result = await submitMutation({
        applicationId,
        expectedVersion: savedVersion,
        submissionKey: key(),
        signerName,
        signerRelationship,
        declarationAccepted: accepted,
      });
      setSubmittedRevision(result.revision);
      setSubmissionError(null);
      appToast.success("Application submitted");
    } catch (error) {
      const errorText = isDraftConflict(error)
        ? "Submission stopped because the draft changed again. Reload every server value before retrying."
        : errorMessage(error);
      if (isDraftConflict(error)) setConflict(true);
      setStatus(errorText);
      setSubmissionError(errorText);
      appToast.error("Application could not be submitted", { description: errorText });
    } finally {
      setSaving(false);
    }
  }
  const fields = draft.form.fields.filter(fieldIsVisible);
  const requirements = draft.form.requirements.filter(requirementIsVisible);
  const profileLocked = !correctionAllows(draft.state, correctionKeys, "profile");
  const contactName = contact.structured
    ? [contact.firstName, contact.middleName, contact.lastName].filter(Boolean).join(" ")
    : contact.fullName;
  const review = [
    ["Child", [profile.firstName, profile.middleName, profile.lastName].filter(Boolean).join(" ")],
    ["Preferred name", profile.preferredName],
    ["Date of birth", profile.dateOfBirth],
    ["Gender", profile.gender],
    ["Nationality", profile.nationality],
    ["Country of birth", profile.countryOfBirth],
    ["Home address", profile.address],
    ["Requested class", entry],
    ["Previous school", profile.previousSchool],
    ["Last class attended", profile.lastClass],
    ["Primary contact", [contactName, contact.relationship, contact.phone, contact.email].filter(Boolean).join(" · ")],
    ["Contact address", contact.addressMode === "different" ? contact.address : profile.address],
    [
      "Emergency contact",
      [profile.emergencyContactName, profile.emergencyContactPhone].filter(Boolean).join(" · ") ||
        "Use the family’s primary contact",
    ],
    ...fields.map((field) => {
      const value = answers[field.fieldKey] ?? "";
      return [
        field.label,
        field.kind === "multi_select"
          ? multiSelectValues(value).join(", ")
          : field.kind === "boolean" && value
            ? value === "true"
              ? "Yes"
              : "No"
            : value,
      ];
    }),
  ];
  const profileField = (name: keyof typeof profile, label: string, maxLength: number, type = "text") => (
    <label className="field">
      {label}
      <input
        type={type}
        maxLength={maxLength}
        value={profile[name]}
        onChange={(event) => setProfile({ ...profile, [name]: event.target.value })}
      />
    </label>
  );
  const steps = [
    { id: "child", title: "Child details" },
    { id: "guardian", title: "Guardian details" },
    ...(fields.length ? [{ id: "questions", title: "School questions" }] : []),
    ...(requirements.length ? [{ id: "documents", title: "Documents" }] : []),
    { id: "review", title: "Review and submit" },
  ];
  const index = Math.max(
    0,
    steps.findIndex((step) => step.id === selected),
  );
  const current = steps[index];
  const busy = saving || uploading;
  function go(id: string, edit = false) {
    if (id !== "review") setAccepted(false);
    setSelected(id);
    setEditing(edit);
    setSubmissionError(null);
    requestAnimationFrame(() => {
      heading.current?.focus();
      heading.current?.scrollIntoView?.({ block: "start" });
    });
  }
  const account = "/s/" + encodeURIComponent(schoolSlug) + "/account";
  const correction = draft.correction;
  const submitted = submittedRevision > draft.currentRevision;
  if (!editable || submitted)
    return (
      <Frame schoolSlug={schoolSlug} guided>
        <main className="receipt">
          <p className="kicker">Family admissions · {publicId}</p>
          <h1>
            {submitted || draft.state === "submitted"
              ? draft.currentRevision > 1 || (submitted && correction)
                ? "Corrections submitted"
                : "Application submitted"
              : "Application status"}
          </h1>
          <p>
            {statusLabel(submitted ? "submitted" : draft.state)} ·{" "}
            {submitted ? "Your answers have been sent to the school." : "This application is read-only."}
          </p>
          {financialHold && (
            <p className="notice">A verified refund or reversal placed this application on financial hold.</p>
          )}
          {safeMessages.map((message) => (
            <p key={message}>{message}</p>
          ))}
          {conversion && (
            <div>
              <h2>Enrollment setup</h2>
              <p>{conversion.message}</p>
              {conversion.admissionNumber && <p>Admission number: {conversion.admissionNumber}</p>}
            </div>
          )}
          <Link className="primary" href={account}>
            Back to my applications
          </Link>
        </main>
      </Frame>
    );
  return (
    <Frame schoolSlug={schoolSlug} guided>
      <main className="journey">
        <p className="kicker">Family admissions</p>
        <h1>{correction ? "Corrections requested" : "School application"}</h1>
        <p className="muted">
          {publicId} {entry && " · " + entry}
        </p>
        <div className="journey-layout">
          <aside>
            <p className="mobile-step">
              Step {index + 1} of {steps.length} · {current.title}
            </p>
            <nav aria-label="Application steps">
              {steps.map(({ id, title }, i) => (
                <button
                  key={id}
                  disabled={busy}
                  aria-label={title}
                  aria-current={current.id === id ? "step" : undefined}
                  data-past={i < index}
                  onClick={() => go(id)}
                >
                  <span>{i + 1}</span>
                  {title}
                </button>
              ))}
            </nav>
            <p className="save-help">
              Moving between steps does not save your answers. To save a draft, enter the child’s first and last names,
              date of birth and the primary guardian’s name and relationship.
            </p>
          </aside>
          <section className="step-card">
            <header>
              <h2 ref={heading} tabIndex={-1}>
                {current.title}
              </h2>
              {current.id === "child" && <p>Use the child’s official name. First name, last name and date of birth are required. Choose a class before submitting.</p>}
              {current.id === "guardian" && <p>The guardian’s name and relationship to the child are required.</p>}
            </header>
            {correction && (
              <div className="notice">
                <strong>Message from admissions</strong>
                <p>{correction.message}</p>Only these items can change: {correctionScopeLabels.join(", ")}. Child
                details include school history and the emergency contact.
              </div>
            )}
            <fieldset
              className="step-body"
              disabled={busy}
              onChange={() => {
                setSubmissionError(null);
                if (!conflict) setStatus("");
              }}
            >
              {current.id === "child" && (
                <>
                  <fieldset disabled={profileLocked} aria-label="Child profile" className="names">
                    {(["firstName", "middleName", "lastName", "dateOfBirth"] as const).map((name) => (
                      <label className="field" key={name}>
                        {name
                          .replace(/[A-Z]/g, (letter) => ` ${letter}`)
                          .replace(/^./, (letter) => letter.toUpperCase())}
                        <input
                          required={name !== "middleName"}
                          maxLength={100}
                          type={name === "dateOfBirth" ? "date" : "text"}
                          value={profile[name]}
                          onChange={(event) => setProfile((current) => ({ ...current, [name]: event.target.value }))}
                          onBlur={() => {
                            const parts = normalizeStructuredPersonName(profile);
                            setProfile((current) => ({
                              ...current,
                              firstName: parts.firstName ?? "",
                              middleName: parts.middleName ?? "",
                              lastName: parts.lastName ?? "",
                            }));
                          }}
                        />
                      </label>
                    ))}
                  </fieldset>
                  <fieldset className="pair" disabled={profileLocked}>
                    {profileField("preferredName", "Preferred name", 100)}
                    <label className="field">
                      Gender
                      <select
                        value={profile.gender}
                        onChange={(event) => setProfile({ ...profile, gender: event.target.value })}
                      >
                        <option value="">Not specified</option>
                        {[...new Set(["Female", "Male", profile.gender].filter(Boolean))].map((value) => (
                          <option key={value}>{value}</option>
                        ))}
                      </select>
                    </label>
                    {profileField("nationality", "Nationality", 100)}
                    {profileField("countryOfBirth", "Country of birth", 100)}
                  </fieldset>

                  <label className="field">
                    Requested class
                    <input
                      required
                      disabled={!correctionAllows(draft.state, correctionKeys, "requestedEntryLabel")}
                      maxLength={120}
                      value={entry}
                      onChange={(event) => setEntry(event.target.value)}
                    />
                  </label>

                  <h3>
                    School history <small>Optional</small>
                  </h3>
                  <fieldset disabled={profileLocked} className="apply-grid two">
                    {profileField("previousSchool", "Previous school", 160)}
                    {profileField("lastClass", "Last class attended", 80)}
                  </fieldset>

                  <p className="muted">For admissions review only. These details don’t set your child’s placement.</p>
                  <fieldset disabled={profileLocked}>
                    <label className="field">
                      Child’s residential address
                      <textarea
                        rows={2}
                        maxLength={500}
                        value={profile.address}
                        onChange={(e) => setProfile({ ...profile, address: e.target.value })}
                      />
                    </label>
                  </fieldset>
                </>
              )}
              {current.id === "guardian" && (
                <>
                  <fieldset disabled={!contactEditable}>
                    <PersonNameFields
                      value={contact}
                      allowFullName={Boolean(
                        draft.primaryContact && !(draft.primaryContact.firstName && draft.primaryContact.lastName),
                      )}
                      onChange={(value) => setContact((current) => ({ ...current, ...value }))}
                    />
                    <RelationshipField
                      value={contact.relationship}
                      onChange={(relationship) => setContact((current) => ({ ...current, relationship }))}
                    />
                    {(["email", "phone"] as const).map((name) => (
                      <label className="field" key={name}>
                        {name
                          .replace(/[A-Z]/g, (letter) => ` ${letter}`)
                          .replace(/^./, (letter) => letter.toUpperCase())}
                        <input
                          type={name === "email" ? "email" : "tel"}
                          maxLength={name === "phone" ? 40 : 254}
                          value={contact[name]}
                          onChange={(event) => setContact((current) => ({ ...current, [name]: event.target.value }))}
                        />
                      </label>
                    ))}
                    <div className="field">
                      <span>Contact address</span>
                      <label>
                        <input
                          type="radio"
                          name="contact-address-mode"
                          checked={contact.addressMode === "residential"}
                          onChange={() => setContact((current) => ({ ...current, addressMode: "residential" }))}
                        />{" "}
                        Same as student residential address
                      </label>
                      <label>
                        <input
                          type="radio"
                          name="contact-address-mode"
                          checked={contact.addressMode === "different"}
                          onChange={() => setContact((current) => ({ ...current, addressMode: "different" }))}
                        />{" "}
                        Different contact address
                      </label>
                      {contact.addressMode === "different" ? (
                        <label>
                          Different contact address
                          <input
                            value={contact.address}
                            onChange={(event) => setContact((current) => ({ ...current, address: event.target.value }))}
                          />
                        </label>
                      ) : (
                        <p>{profile.address || "Student residential address not recorded."}</p>
                      )}
                      {!draft.primaryContact?.addressMode && draft.primaryContact?.address && (
                        <p className="muted">Previously recorded contact address retained separately.</p>
                      )}
                    </div>
                  </fieldset>
                  <h3>
                    Emergency contact <small>Optional · child details</small>
                  </h3>
                  <p className="muted">
                    Enter both a name and a phone number with 7 to 15 digits, or leave both blank to use the family’s
                    primary contact after enrollment. A different contact won’t get portal access.
                  </p>
                  <fieldset disabled={profileLocked} className="apply-grid two">
                    {profileField("emergencyContactName", "Emergency contact name", 160)}
                    {profileField("emergencyContactPhone", "Emergency contact phone", 40, "tel")}
                  </fieldset>
                </>
              )}
              {current.id === "questions" && (
                <>
                  {fields.map((field) => (
                    <PublishedField
                      key={field.fieldKey}
                      field={field}
                      value={answers[field.fieldKey] ?? ""}
                      disabled={!correctionAllows(draft.state, correctionKeys, field.fieldKey)}
                      onChange={(value) => setAnswers((current) => ({ ...current, [field.fieldKey]: value }))}
                      onClear={
                        !saving &&
                        correctionAllows(draft.state, correctionKeys, field.fieldKey) &&
                        field.requiredMode === "optional" &&
                        answers[field.fieldKey]
                          ? () => {
                              setAnswers((current) => ({ ...current, [field.fieldKey]: "" }));
                            }
                          : undefined
                      }
                    />
                  ))}
                </>
              )}
              {current.id === "documents" && (
                <>
                  {requirements.map((requirement) => {
                    const canEdit =
                      draft.state === "draft" ||
                      Boolean(draft.correction?.requirementIds.includes(requirement.requirementId));
                    const documents = draft.documents.filter(
                      (document) =>
                        document.requirementId === requirement.requirementId &&
                        document.state !== "deleted" &&
                        document.state !== "superseded",
                    );
                    const activeDocumentCount = documents.length;
                    const replacementAllowed =
                      requirement.maxFiles === 1 &&
                      activeDocumentCount === 1 &&
                      (draft.state === "draft" ||
                        Boolean(draft.correction?.requirementIds.includes(requirement.requirementId)));
                    const fileLimitReached = activeDocumentCount >= requirement.maxFiles && !replacementAllowed;
                    return (
                      <article className="offer" key={requirement.requirementId}>
                        <strong>
                          {requirement.label}{" "}
                          {requirement.requiredMode !== "optional" ? "(required when shown)" : "(optional)"}
                        </strong>
                        <p>Purpose: {requirement.purpose}</p>
                        <p className="muted">
                          Sensitivity: {requirement.sensitivity.replaceAll("_", " ")} ·{" "}
                          {requirement.acceptedMimeTypes.join(", ")} · maximum {formatFileSize(requirement.maxBytes)} ·{" "}
                          {requirement.maxFiles} file{requirement.maxFiles === 1 ? "" : "s"} allowed
                        </p>
                        {documents.map((document) => (
                          <p key={document.documentKey}>
                            <span className={`pill ${document.state}`}>{statusLabel(document.state)}</span> version{" "}
                            {document.version}{" "}
                            <button className="secondary" onClick={() => viewOwnDocument(document.documentKey)}>
                              View own document
                            </button>
                          </p>
                        ))}
                        {fileLimitReached ? (
                          <p className="status warn">The file limit has been reached for this requirement.</p>
                        ) : null}
                        <input
                          aria-label={`Upload ${requirement.label}`}
                          disabled={!canEdit || fileLimitReached}
                          type="file"
                          accept={requirement.acceptedMimeTypes.join(",")}
                          onChange={(event) => {
                            const file = event.target.files?.[0];
                            event.currentTarget.value = "";
                            if (file) void uploadFile(requirement.requirementId, file);
                          }}
                        />
                      </article>
                    );
                  })}
                  <progress className="progress" max="100" value={upload.progress}>
                    {upload.progress}%
                  </progress>
                  <p role="status">{upload.status}</p>
                  {upload.intentId && !uploading ? (
                    <FinalizeRetry
                      uploadIntentId={upload.intentId}
                      onStatus={(text) => setUpload((current) => ({ ...current, status: text }))}
                    />
                  ) : null}
                </>
              )}
              {current.id === "review" && (
                <>
                  {missingCoreItems.length + missingPublishedItems.length > 0 && (
                    <p className="notice">
                      Still needed: {[...missingCoreItems, ...missingPublishedItems].join(", ")}.
                    </p>
                  )}
                  <dl>
                    {review.map(([label, value], i) =>
                      value ? (
                        <div key={i}>
                          <dt>{label}</dt>
                          <dd>{value}</dd>
                        </div>
                      ) : null,
                    )}
                    {requirements.map((r) => (
                      <div key={r.requirementId}>
                        <dt>{r.label}</dt>
                        <dd>
                          {draft.documents
                            .filter(
                              (d) =>
                                d.requirementId === r.requirementId && !["deleted", "superseded"].includes(d.state),
                            )
                            .map((d) => statusLabel(d.state))
                            .join(", ") || "Not uploaded"}
                        </dd>
                      </div>
                    ))}
                  </dl>
                  <div className="edit-links">
                    {steps.slice(0, -1).map((step) => (
                      <button key={step.id} onClick={() => go(step.id, true)}>
                        Edit {step.title.toLowerCase()}
                      </button>
                    ))}
                  </div>
                  <h2>
                    {draft.declaration.title} · version {draft.declaration.version}
                  </h2>
                  <p>{draft.declaration.body}</p>
                  <p className="muted">Purpose: {draft.declaration.purpose}</p>
                  <label className="field">
                    Signer name
                    <input required value={signerName} onChange={(event) => setSignerName(event.target.value)} />
                  </label>
                  <label className="field">
                    Signer relationship (required)
                    <input
                      required
                      value={signerRelationship}
                      onChange={(event) => setSignerRelationship(event.target.value)}
                    />
                  </label>
                  <label className="field">
                    <span>
                      <input
                        type="checkbox"
                        required
                        checked={accepted}
                        onChange={(event) => setAccepted(event.target.checked)}
                      />{" "}
                      I accept the published declaration shown above.
                    </span>
                  </label>
                </>
              )}
            </fieldset>
            {conflict ? (
              <div role="alert" className="notice">
                A newer draft exists. Reloading replaces your unsaved edits.{" "}
                <button
                  disabled={draft.draftVersion === version}
                  onClick={() => {
                    adoptServerDraft();
                    setAccepted(false);
                    setSubmissionError(null);
                    setStatus("Latest draft loaded. Review it before signing.");
                  }}
                >
                  Reload latest draft
                </button>
              </div>
            ) : (
              <>
                {status && !submissionError && (
                  <p className="feedback" role="status">
                    {status}
                  </p>
                )}
                {submissionError && (
                  <p role="alert" className="notice">
                    {submissionError}
                  </p>
                )}
              </>
            )}
            <footer>
              {index > 0 ? (
                <button disabled={busy} onClick={() => go(steps[index - 1].id)}>
                  Back
                </button>
              ) : (
                <Link href={account}>Back</Link>
              )}
              <button className="secondary" disabled={busy || conflict} onClick={() => void save()}>
                Save draft
              </button>
              {current.id === "review" ? (
                <button className="primary" disabled={busy || conflict} onClick={() => void submit()}>
                  {correction ? "Submit corrections" : "Submit application"}
                </button>
              ) : (
                <button
                  className="primary"
                  disabled={busy}
                  onClick={() => go(editing ? "review" : steps[index + 1].id)}
                >
                  {editing ? "Return to review" : "Continue"}
                </button>
              )}
            </footer>
          </section>
        </div>
      </main>
    </Frame>
  );
}

export function PublishedField({ field, value, disabled, onChange, onClear }: { field: Draft["form"]["fields"][number]; value: string; disabled: boolean; onChange: (value: string) => void; onClear?: () => void }) {
  const options = fieldOptions(field.validationJson);
  const required = field.requiredMode !== "optional";
  const guidance = [field.helpText, field.purpose ? `Purpose: ${field.purpose}` : null, field.dataClass !== "public" ? `Sensitive data: ${field.dataClass.replaceAll("_", " ")}.` : null].filter(Boolean).join(" ");
  let control: React.ReactNode;
  if (field.kind === "textarea") control = <textarea disabled={disabled} required={required} value={value} onChange={(event) => onChange(event.target.value)} />;
  else if (field.kind === "boolean") control = <select disabled={disabled} required={required} value={value} onChange={(event) => onChange(event.target.value)}><option value="">Select an answer</option><option value="true">Yes</option><option value="false">No</option></select>;
  else if (field.kind === "select") control = <select disabled={disabled} required={required} value={value} onChange={(event) => onChange(event.target.value)}><option value="">Select an option</option>{options.map((option) => <option key={option} value={option}>{option}</option>)}</select>;
  else if (field.kind === "multi_select") { const selected = multiSelectValues(value); control = <select multiple disabled={disabled} required={required} value={selected} onChange={(event) => onChange(event.currentTarget.selectedOptions.length ? JSON.stringify(Array.from(event.currentTarget.selectedOptions, (option) => option.value)) : "")}>{options.map((option) => <option key={option} value={option}>{option}</option>)}</select>; }
  else control = <input type={field.kind === "date" ? "date" : field.kind === "number" ? "number" : field.kind === "email" ? "email" : field.kind === "phone" ? "tel" : "text"} disabled={disabled} required={required} value={value} onChange={(event) => onChange(event.target.value)} />;
  return <div><label className="field">{field.label} {required ? "(required when shown)" : "(optional)"}{control}</label>{guidance ? <p className="muted">{guidance}</p> : null}{onClear ? <button type="button" className="secondary" onClick={onClear}>Clear answer</button> : null}</div>;
}

function FinalizeRetry({ uploadIntentId, onStatus }: { uploadIntentId: Id<"admissionsDocumentUploadIntents">; onStatus: (text: string) => void }) { const finalize = useMutation(finalizeUploadRef); return <button className="secondary" onClick={() => void finalize({ uploadIntentId }).then(() => onStatus("Upload finalized on retry.")).catch((error) => onStatus(errorMessage(error)))}>Retry finalize</button>; }

function ApplyConnection() {
  return <ConnectionIndicator connected={useConvexConnectionState().isWebSocketConnected} />;
}

function xhrUpload(intent: { uploadIntentId: Id<"admissionsDocumentUploadIntents">; uploadToken: string }, file: File, progress: (value: number) => void) { return new Promise<void>((resolve, reject) => { const request = new XMLHttpRequest(); request.open("POST", "/admissions/document-upload"); request.setRequestHeader("Content-Type", file.type); request.setRequestHeader("X-Admissions-Upload-Intent", intent.uploadIntentId); request.setRequestHeader("X-Admissions-Upload-Token", intent.uploadToken); request.upload.onprogress = (event) => { if (event.lengthComputable) progress(Math.round(event.loaded / event.total * 100)); }; request.onload = () => request.status >= 200 && request.status < 300 ? resolve() : reject(new Error("Secure upload was rejected.")); request.onerror = () => reject(new Error("Secure upload connection failed.")); request.send(file); }); }
