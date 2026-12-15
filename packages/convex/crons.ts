import { cronJobs } from "convex/server";
import { internal } from "./_generated/api";
import { processRetentionCleanupRef } from "./functions/admissions/refs";

const crons = cronJobs();

// Per-draft schedules provide prompt expiry; this bounded sweep retries missed or failed runs.
crons.interval(
  "expire retained form drafts",
  { hours: 1 },
  internal.functions.academic.drafts.expireFormDrafts,
  {},
);

crons.interval("refresh active school site domains", { minutes: 5 }, internal.functions.sites.domains.maintenance, {});

crons.interval(
  "clean admissions documents",
  { hours: 6 },
  processRetentionCleanupRef,
  {},
);

crons.interval("recover the email queue", { minutes: 15 }, internal.functions.academic.commsQueue.recoverCommsQueue, {});

crons.interval("recover scheduled class releases", { minutes: 15 },
  internal.functions.academic.resultPublication.recoverScheduledClassReleases, {});

crons.daily("sync live Paystack settlements", { hourUTC: 7, minuteUTC: 15 },
  internal.functions.academic.paystackSettlementSync.enqueueScheduledSync, {});

export default crons;
