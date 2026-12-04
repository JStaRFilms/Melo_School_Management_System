import { createClient } from "@convex-dev/better-auth";
import { convex as convexPlugin } from "@convex-dev/better-auth/plugins";
import type { GenericCtx } from "@convex-dev/better-auth/utils";
import type { BetterAuthOptions } from "better-auth";
import { betterAuth } from "better-auth";
import { APIError, createAuthMiddleware } from "better-auth/api";
import type { PaginationResult } from "convex/server";
import { ConvexError, v } from "convex/values";
import { components, internal } from "./_generated/api";
import type { DataModel } from "./_generated/dataModel";
import { internalAction, type MutationCtx } from "./_generated/server";
import authConfig from "./auth.config";

export const authComponent = createClient<DataModel>(components.betterAuth, {
  verbose: false,
});

function getStaticJwks() {
  const jwks = process.env.JWKS?.trim();
  return jwks && jwks.length > 0 ? jwks : undefined;
}

export function createConvexJwtPayload({
  user,
  session,
}: {
  user: Record<string, unknown>;
  session: { createdAt: unknown };
}) {
  const userClaims = Object.fromEntries(
    Object.entries(user).filter(([key]) => key !== "id" && key !== "image"),
  );
  const authenticatedAt = session.createdAt instanceof Date
    ? session.createdAt.getTime()
    : typeof session.createdAt === "number"
      ? session.createdAt
      : typeof session.createdAt === "string"
        ? Date.parse(session.createdAt)
        : Number.NaN;
  if (!Number.isFinite(authenticatedAt) || authenticatedAt <= 0) {
    throw new Error("Session authentication time is unavailable");
  }
  return { ...userClaims, authenticatedAt };
}

function escapeEmailHtml(value: string) {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");
}

function verificationEmailHtml(verificationUrl: string) {
  const safeUrl = escapeEmailHtml(verificationUrl);
  return `<!doctype html>
<html>
  <head>
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <meta http-equiv="Content-Type" content="text/html; charset=UTF-8" />
    <title>Verify your Melo email</title>
  </head>
  <body style="margin:0;background:#f5f1e8;color:#29251f;font-family:Arial,Helvetica,sans-serif;">
    <div style="display:none;max-height:0;overflow:hidden;opacity:0;">Confirm your email address to continue your school application.</div>
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:#f5f1e8;padding:32px 12px;">
      <tr><td align="center">
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:620px;border:1px solid #ded6c8;border-radius:18px;overflow:hidden;background:#fffdf8;">
          <tr><td style="padding:20px 26px;background:#29251f;color:#fffdf8;"><span style="font-family:Georgia,serif;font-size:25px;font-weight:700;">Melo</span><span style="float:right;padding-top:8px;color:#d8b15c;font-size:11px;font-weight:700;letter-spacing:1.5px;text-transform:uppercase;">School applications</span></td></tr>
          <tr><td style="padding:36px 28px 30px;">
            <p style="margin:0 0 10px;color:#b07b18;font-size:11px;font-weight:800;letter-spacing:1.5px;text-transform:uppercase;">Email verification</p>
            <h1 style="margin:0 0 16px;color:#29251f;font-family:Georgia,serif;font-size:32px;line-height:1.15;">Verify your email</h1>
            <p style="margin:0 0 26px;color:#675f54;font-size:15px;line-height:1.7;">Confirm this email address to continue your school application and keep your application records secure.</p>
            <a href="${safeUrl}" style="display:inline-block;border-radius:10px;background:#29251f;color:#fffdf8;padding:14px 22px;text-decoration:none;font-size:14px;font-weight:700;">Verify email</a>
            <p style="margin:26px 0 0;color:#82796d;font-size:12px;line-height:1.7;">If the button does not work, copy this link:<br /><span style="word-break:break-all;color:#29251f;">${safeUrl}</span></p>
          </td></tr>
          <tr><td style="padding:20px 28px;border-top:1px solid #ebe4d8;color:#82796d;font-size:12px;line-height:1.6;">If you did not create a Melo account, you can ignore this email.<br />Melo by J StaR Films Studios</td></tr>
        </table>
      </td></tr>
    </table>
  </body>
</html>`;
}

function passwordResetEmailHtml(resetUrl: string) {
  const safeUrl = escapeEmailHtml(resetUrl);
  return `<!doctype html>
<html>
  <head>
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <meta http-equiv="Content-Type" content="text/html; charset=UTF-8" />
    <title>Reset your Melo password</title>
  </head>
  <body style="margin:0;background:#f5f1e8;color:#29251f;font-family:Arial,Helvetica,sans-serif;">
    <div style="display:none;max-height:0;overflow:hidden;opacity:0;">Use this link to choose a new password for your Melo account.</div>
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:#f5f1e8;padding:32px 12px;">
      <tr><td align="center">
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:620px;border:1px solid #ded6c8;border-radius:18px;overflow:hidden;background:#fffdf8;">
          <tr><td style="padding:20px 26px;background:#29251f;color:#fffdf8;"><span style="font-family:Georgia,serif;font-size:25px;font-weight:700;">Melo</span><span style="float:right;padding-top:8px;color:#d8b15c;font-size:11px;font-weight:700;letter-spacing:1.5px;text-transform:uppercase;">Password reset</span></td></tr>
          <tr><td style="padding:36px 28px 30px;">
            <p style="margin:0 0 10px;color:#b07b18;font-size:11px;font-weight:800;letter-spacing:1.5px;text-transform:uppercase;">Account security</p>
            <h1 style="margin:0 0 16px;color:#29251f;font-family:Georgia,serif;font-size:30px;line-height:1.18;">Reset your password</h1>
            <p style="margin:0 0 26px;color:#675f54;font-size:15px;line-height:1.7;">We received a request to reset the password for your Melo account. Click below to choose a new password.</p>
            <a href="${safeUrl}" style="display:inline-block;border-radius:10px;background:#29251f;color:#fffdf8;padding:14px 24px;text-decoration:none;font-size:14px;font-weight:700;">Reset password</a>
            <p style="margin:24px 0 0;padding:14px 16px;border-radius:10px;background:#f7f3eb;border:1px solid #e7dfd0;color:#675f54;font-size:12px;line-height:1.7;"><strong style="color:#29251f;">This link expires in 1 hour.</strong> If the button does not work, copy and paste this URL:<br /><span style="word-break:break-all;color:#29251f;">${safeUrl}</span></p>
          </td></tr>
          <tr><td style="padding:20px 28px;border-top:1px solid #ebe4d8;color:#82796d;font-size:12px;line-height:1.6;">If you did not request a password reset, you can safely ignore this email.<br />Melo by J StaR Films Studios</td></tr>
        </table>
      </td></tr>
    </table>
  </body>
</html>`;
}

const RESET_PASSWORD_EMAIL_BINDING_PREFIX = "reset-password-email:";

async function sha256HexShort(value: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("")
    .slice(0, 32);
}

export async function verifyPasswordResetEmailBinding(
  deps: {
    findVerificationValue: (identifier: string) => Promise<{ id: string; value: string } | null>;
    deleteVerificationByIdentifier: (identifier: string) => Promise<unknown>;
    findUserById: (id: string) => Promise<{ email: string } | null>;
  },
  token: string,
): Promise<{ valid: true } | { valid: false }> {
  const tokenIdentifier = `reset-password:${token}`;
  const bindingIdentifier = `${RESET_PASSWORD_EMAIL_BINDING_PREFIX}${token}`;
  const tokenRow = await deps.findVerificationValue(tokenIdentifier);
  if (!tokenRow) return { valid: true };
  const emailBinding = await deps.findVerificationValue(bindingIdentifier);
  const authUser = await deps.findUserById(tokenRow.value);
  const currentEmail = authUser?.email.trim().toLowerCase() ?? null;
  if (!emailBinding || !currentEmail || currentEmail !== emailBinding.value) {
    await deps.deleteVerificationByIdentifier(tokenIdentifier).catch(() => undefined);
    if (emailBinding) {
      await deps.deleteVerificationByIdentifier(bindingIdentifier).catch(() => undefined);
    }
    return { valid: false };
  }
  return { valid: true };
}

export async function revokeBetterAuthSessions(
  ctx: MutationCtx,
  authIds: ReadonlySet<string>,
): Promise<void> {
  for (const authId of authIds) {
    let cursor: string | null = null;
    while (true) {
      const result: Pick<PaginationResult<never>, "isDone" | "continueCursor" | "splitCursor"> =
        await ctx.runMutation(components.betterAuth.adapter.deleteMany, {
          input: {
            model: "session",
            where: [{ field: "userId", value: authId }],
          },
          paginationOpts: { cursor, numItems: 100 },
        });
      if (result.isDone) break;
      cursor = result.splitCursor ?? result.continueCursor;
    }
  }
}

export async function updateBetterAuthUserAtomically(
  ctx: MutationCtx,
  args: {
    authId: string;
    name: string;
    email: string;
  },
): Promise<void> {
  const existingByEmail = await ctx.runQuery(components.betterAuth.adapter.findOne, {
    model: "user",
    where: [{ field: "email", value: args.email }],
  });
  if (existingByEmail && existingByEmail._id !== args.authId) {
    throw new ConvexError("An account with this email already exists");
  }
  await ctx.runMutation(components.betterAuth.adapter.updateOne, {
    input: {
      model: "user",
      where: [{ field: "_id", value: args.authId }],
      update: {
        name: args.name,
        email: args.email,
        updatedAt: Date.now(),
      },
    },
  });
}

export function buildAppPasswordResetUrl(betterAuthUrl: string, token: string): string {
  try {
    const parsed = new URL(betterAuthUrl);
    const rawCallback = parsed.searchParams.get("callbackURL")?.trim();
    if (!rawCallback) return betterAuthUrl;
    const callbackUrl = new URL(rawCallback);
    if (callbackUrl.protocol !== "https:" && callbackUrl.protocol !== "http:") {
      return betterAuthUrl;
    }
    const trustedOrigins = getTrustedOrigins();
    if (!trustedOrigins.includes(callbackUrl.origin)) {
      return betterAuthUrl;
    }
    // Always construct from the validated origin + fixed "/reset-password" path (never re-parse pathname).
    const cleanUrl = new URL("/reset-password", callbackUrl.origin);
    cleanUrl.searchParams.set("token", token);
    const rawReturnTo = callbackUrl.searchParams.get("returnTo")?.trim();
    if (
      rawReturnTo &&
      rawReturnTo.startsWith("/") &&
      !rawReturnTo.startsWith("//") &&
      !rawReturnTo.includes("\\")
    ) {
      cleanUrl.searchParams.set("returnTo", rawReturnTo);
    }
    return cleanUrl.toString();
  } catch {
    return betterAuthUrl;
  }
}

async function sendPasswordResetEmailOnce(args: {
  email: string;
  resetUrl: string;
  idempotencyKey: string;
}): Promise<{ ok: true } | { ok: false; retryable: boolean; status: number | null; reason: string }> {
  if (args.email.trim().toLowerCase().endsWith(".local")) {
    return { ok: true };
  }
  const apiKey = process.env.RESEND_API_KEY?.trim();
  const from = process.env.MELO_EMAIL_FROM?.trim();
  if (!apiKey || !from) {
    return { ok: false, retryable: false, status: null, reason: "EMAIL_NOT_CONFIGURED" };
  }

  try {
    const response = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
        "Idempotency-Key": args.idempotencyKey,
      },
      body: JSON.stringify({
        from,
        to: [args.email],
        subject: "Reset your Melo password",
        html: passwordResetEmailHtml(args.resetUrl),
        text: `Reset your Melo password using this link (expires in 1 hour): ${args.resetUrl}\n\nIf you did not request a password reset, you can ignore this email.`,
      }),
    });
    if (response.ok) {
      const result: unknown = await response.json().catch(() => null);
      if (result && typeof result === "object" && typeof Reflect.get(result, "id") === "string") {
        return { ok: true };
      }
      return { ok: false, retryable: true, status: response.status, reason: "EMAIL_PROVIDER_UNCONFIRMED" };
    }
    const retryable = response.status === 429 || response.status >= 500;
    return { ok: false, retryable, status: response.status, reason: `HTTP_${response.status}` };
  } catch {
    return { ok: false, retryable: true, status: null, reason: "NETWORK_ERROR" };
  }
}

const PASSWORD_RESET_RETRY_DELAYS_MS = [2_000, 10_000] as const;

export const deliverPasswordResetEmailInternal = internalAction({
  args: {
    email: v.string(),
    resetUrl: v.string(),
    idempotencyKey: v.string(),
    attempt: v.number(),
  },
  returns: v.null(),
  handler: async (ctx, args): Promise<null> => {
    const outcome = await sendPasswordResetEmailOnce({
      email: args.email,
      resetUrl: args.resetUrl,
      idempotencyKey: args.idempotencyKey,
    });
    if (outcome.ok) return null;

    const nextDelayMs = PASSWORD_RESET_RETRY_DELAYS_MS[args.attempt - 1];
    if (outcome.retryable && nextDelayMs !== undefined) {
      await ctx.scheduler.runAfter(
        nextDelayMs,
        internal.betterAuth.deliverPasswordResetEmailInternal,
        {
          email: args.email,
          resetUrl: args.resetUrl,
          idempotencyKey: args.idempotencyKey,
          attempt: args.attempt + 1,
        },
      );
      return null;
    }

    console.error("[password-reset] delivery failed", {
      reason: outcome.reason,
      status: outcome.status,
      attempt: args.attempt,
      idempotencyKey: args.idempotencyKey,
    });
    throw new Error(`Password reset email delivery failed (${outcome.reason}).`);
  },
});

async function enqueuePasswordResetEmail(
  ctx: GenericCtx<DataModel>,
  args: { email: string; url: string; token: string },
) {
  const normalizedEmail = args.email.trim().toLowerCase();
  if (normalizedEmail.endsWith(".local")) {
    return;
  }
  const now = Date.now();
  if ("runMutation" in ctx) {
    await ctx.runMutation(components.betterAuth.adapter.create, {
      input: {
        model: "verification",
        data: {
          identifier: `${RESET_PASSWORD_EMAIL_BINDING_PREFIX}${args.token}`,
          value: normalizedEmail,
          expiresAt: now + 3600_000,
          createdAt: now,
          updatedAt: now,
        },
      },
    });
  }
  const resetUrl = buildAppPasswordResetUrl(args.url, args.token);
  const idempotencyKey = `password-reset/${await sha256HexShort(args.token)}`;
  if ("scheduler" in ctx && ctx.scheduler) {
    // Dispatch asynchronously via Convex scheduler so the public endpoint stays constant-time
    // while transient provider errors retry with operator visibility in Convex logs.
    await ctx.scheduler.runAfter(0, internal.betterAuth.deliverPasswordResetEmailInternal, {
      email: normalizedEmail,
      resetUrl,
      idempotencyKey,
      attempt: 1,
    });
    return;
  }
  const outcome = await sendPasswordResetEmailOnce({
    email: normalizedEmail,
    resetUrl,
    idempotencyKey,
  });
  if (!outcome.ok) {
    console.error("[password-reset] delivery failed", {
      reason: outcome.reason,
      status: outcome.status,
      attempt: 1,
      idempotencyKey,
    });
    throw new Error(`Password reset email delivery failed (${outcome.reason}).`);
  }
}

async function sendVerificationEmail(email: string, verificationUrl: string) {
  const apiKey = process.env.RESEND_API_KEY?.trim();
  const from = process.env.MELO_EMAIL_FROM?.trim();
  if (!apiKey || !from) throw new Error("Email verification delivery is not configured. Set RESEND_API_KEY and MELO_EMAIL_FROM.");
  const response = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
    body: JSON.stringify({ from, to: [email], subject: "Verify your Melo email", html: verificationEmailHtml(verificationUrl), text: `Verify your email for your Melo account: ${verificationUrl}\n\nIf you did not create this account, ignore this message.` }),
  });
  if (!response.ok) throw new Error(`Email verification delivery failed (${response.status}).`);
  const result: unknown = await response.json();
  if (!result || typeof result !== "object" || typeof Reflect.get(result, "id") !== "string") throw new Error("Email verification provider did not confirm delivery.");
}

export function getTrustedOrigins() {
  const configuredOrigins =
    process.env.TRUSTED_ORIGINS?.split(",")
      .map((origin) => origin.trim())
      .filter(Boolean) ?? [];

  const localOrigins =
    process.env.NODE_ENV === "production"
      ? []
      : [
          "http://localhost:3000",
          "http://localhost:3001",
          "http://localhost:3002",
          "http://localhost:3003",
          "http://localhost:3004",
          "http://localhost:3005",
          "http://localhost:3006",
        ];

  return Array.from(new Set([...configuredOrigins, ...localOrigins]));
}

export function createAuthOptions(ctx: GenericCtx<DataModel>) {
  const jwks = getStaticJwks();

  return {
    appName: "School Management System",
    baseURL: process.env.CONVEX_SITE_URL ?? process.env.SITE_URL,
    secret: process.env.BETTER_AUTH_SECRET,
    database: authComponent.adapter(ctx),
    emailAndPassword: {
      enabled: true,
      requireEmailVerification: false,
      revokeSessionsOnPasswordReset: true,
      resetPasswordTokenExpiresIn: 3600,
      sendResetPassword: async ({ user, url, token }) =>
        enqueuePasswordResetEmail(ctx, { email: user.email, url, token }),
    },
    emailVerification: {
      sendOnSignUp: true,
      autoSignInAfterVerification: true,
      sendVerificationEmail: async ({ user, url }) => sendVerificationEmail(user.email, url),
    },
    hooks: {
      before: createAuthMiddleware(async (mwCtx) => {
        if (mwCtx.path !== "/reset-password" && mwCtx.path !== "/reset-password/:token") {
          return;
        }
        const rawToken =
          (mwCtx.params as { token?: unknown } | undefined)?.token ??
          (mwCtx.body as { token?: unknown } | undefined)?.token ??
          (mwCtx.query as { token?: unknown } | undefined)?.token;
        if (typeof rawToken !== "string" || !rawToken.trim()) {
          return;
        }
        const token = rawToken.trim();
        // Query the Better Auth component directly by indexed identifier so verification lookups
        // never trigger Better Auth's expired-row cleanup scan on every check.
        const deps =
          "runQuery" in ctx && "runMutation" in ctx
            ? {
                findVerificationValue: async (identifier: string) => {
                  const row = (await ctx.runQuery(components.betterAuth.adapter.findOne, {
                    model: "verification",
                    where: [{ field: "identifier", value: identifier }],
                  })) as { _id?: string; id?: string; value?: string } | null;
                  if (!row || typeof row.value !== "string") return null;
                  return { id: String(row._id ?? row.id ?? identifier), value: row.value };
                },
                deleteVerificationByIdentifier: async (identifier: string) => {
                  await ctx.runMutation(components.betterAuth.adapter.deleteOne, {
                    input: {
                      model: "verification",
                      where: [{ field: "identifier", value: identifier }],
                    },
                  });
                },
                findUserById: async (id: string) => {
                  const row = (await ctx.runQuery(components.betterAuth.adapter.findOne, {
                    model: "user",
                    where: [{ field: "_id", value: id }],
                  })) as { email?: string } | null;
                  return row && typeof row.email === "string" ? { email: row.email } : null;
                },
              }
            : mwCtx.context.internalAdapter;
        const check = await verifyPasswordResetEmailBinding(deps, token);
        if (!check.valid) {
          throw new APIError("BAD_REQUEST", {
            code: "INVALID_TOKEN",
            message: "Invalid or expired reset token",
          });
        }
      }),
      after: createAuthMiddleware(async (mwCtx) => {
        if (mwCtx.path !== "/reset-password") return;
        const rawToken =
          (mwCtx.body as { token?: unknown } | undefined)?.token ??
          (mwCtx.query as { token?: unknown } | undefined)?.token;
        if (typeof rawToken !== "string" || !rawToken.trim()) return;
        const token = rawToken.trim();
        // Only remove the email binding once Better Auth has actually consumed the reset token
        // (e.g. an invalid/overlong password leaves reset-password:<token> intact for retry).
        if ("runQuery" in ctx && "runMutation" in ctx) {
          const remaining = await ctx.runQuery(components.betterAuth.adapter.findOne, {
            model: "verification",
            where: [{ field: "identifier", value: `reset-password:${token}` }],
          });
          if (!remaining) {
            await ctx
              .runMutation(components.betterAuth.adapter.deleteOne, {
                input: {
                  model: "verification",
                  where: [
                    { field: "identifier", value: `${RESET_PASSWORD_EMAIL_BINDING_PREFIX}${token}` },
                  ],
                },
              })
              .catch(() => undefined);
          }
          return;
        }
        const returned = mwCtx.context.returned;
        if (
          !(returned instanceof Error) &&
          typeof returned === "object" &&
          returned !== null &&
          "status" in returned &&
          (returned as { status?: unknown }).status === true
        ) {
          await mwCtx.context.internalAdapter
            .deleteVerificationByIdentifier(`${RESET_PASSWORD_EMAIL_BINDING_PREFIX}${token}`)
            .catch(() => undefined);
        }
      }),
    },
    trustedOrigins: getTrustedOrigins(),
    plugins: [
      convexPlugin({
        authConfig,
        jwks,
        jwksRotateOnTokenGenerationError: !jwks,
        jwt: { definePayload: createConvexJwtPayload },
      }),
    ],
  } satisfies BetterAuthOptions;
}

export function createAuth(ctx: GenericCtx<DataModel>) {
  return betterAuth(createAuthOptions(ctx));
}
