import "server-only";
import { prisma } from "@/lib/prisma";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { serverEnv } from "@/lib/env";
import { loadAuthUser, type AuthUser } from "@/lib/auth/session";
import type { RequestMeta, ServiceContext } from "@/lib/context";
import { AppError, ForbiddenError, UnauthorizedError } from "@/lib/errors";
import { consumeRateLimit, RATE_LIMITS } from "@/lib/rate-limit";
import { logger } from "@/lib/logger";
import type { LoginInput } from "@/lib/validations/auth";
import { recordAudit } from "./audit.service";

/**
 * Sign-in, sign-out and password flows. These run on the server (Route Handlers) rather than
 * in the browser, so we can rate-limit, check the application profile (active?), and audit.
 * The Supabase server client writes the session cookies (HTTP-only) on the response.
 */

const INVALID_CREDENTIALS = "Invalid email or password.";

export async function login(meta: RequestMeta, input: LoginInput): Promise<AuthUser> {
  await consumeRateLimit(`login:ip:${meta.ipAddress ?? "unknown"}`, RATE_LIMITS.login);
  await consumeRateLimit(`login:email:${input.email}`, RATE_LIMITS.login);

  const supabase = await createSupabaseServerClient();
  const { data, error } = await supabase.auth.signInWithPassword({ email: input.email, password: input.password });

  if (error || !data.user) {
    await recordAudit(prisma, meta, {
      action: "auth.login_failed",
      entityType: "Auth",
      changes: { email: input.email, reason: error?.code ?? "unknown" },
    });
    // Banned (deactivated) users get the same generic message: no account enumeration.
    throw new UnauthorizedError(INVALID_CREDENTIALS);
  }

  const user = await loadAuthUser(data.user.id);
  if (!user) {
    // Valid Supabase login but no active application profile: end the session immediately.
    await supabase.auth.signOut();
    await recordAudit(prisma, meta, {
      action: "auth.login_blocked",
      entityType: "UserProfile",
      entityId: data.user.id,
      changes: { email: input.email },
    });
    throw new ForbiddenError("Your account is disabled. Please contact the shop owner.");
  }

  await prisma.$transaction(async (tx) => {
    await tx.userProfile.update({ where: { id: user.id }, data: { lastLoginAt: new Date() } });
    await recordAudit(tx, { ...meta, user }, { action: "auth.login", entityType: "UserProfile", entityId: user.id });
  });
  return user;
}

export async function logout(ctx: ServiceContext | (RequestMeta & { user: null })): Promise<void> {
  const supabase = await createSupabaseServerClient();
  if (ctx.user) {
    await recordAudit(prisma, ctx, { action: "auth.logout", entityType: "UserProfile", entityId: ctx.user.id });
  }
  await supabase.auth.signOut();
}

/**
 * Sends a reset link if the email exists. Always reports success, so the response never
 * reveals which emails are registered.
 */
export async function requestPasswordReset(meta: RequestMeta, email: string): Promise<void> {
  await consumeRateLimit(`pwreset:ip:${meta.ipAddress ?? "unknown"}`, RATE_LIMITS.passwordReset);
  await consumeRateLimit(`pwreset:email:${email}`, RATE_LIMITS.passwordReset);

  const profile = await prisma.userProfile.findUnique({ where: { email }, select: { id: true, isActive: true } });
  if (!profile?.isActive) return;

  // The email template (supabase/templates/recovery.html) links to /auth/confirm on the Site URL.
  const supabase = await createSupabaseServerClient();
  const { error } = await supabase.auth.resetPasswordForEmail(email, {
    redirectTo: `${serverEnv().NEXT_PUBLIC_APP_URL}/reset-password`,
  });
  if (error) logger.error("auth.reset_email_failed", { requestId: meta.requestId, code: error.code, message: error.message });
  await recordAudit(prisma, meta, {
    action: "auth.password_reset_requested",
    entityType: "UserProfile",
    entityId: profile.id,
  });
}

/** Change the signed-in user's own password (also completes the reset-link flow). */
export async function changeOwnPassword(ctx: ServiceContext, password: string): Promise<void> {
  await consumeRateLimit(`password-change:${ctx.user.id}`, RATE_LIMITS.passwordChange);
  const supabase = await createSupabaseServerClient();
  const { error } = await supabase.auth.updateUser({ password });
  if (error) {
    if (error.code === "same_password") {
      throw new AppError(422, "SAME_PASSWORD", "The new password must be different from the current one.");
    }
    if (error.code === "weak_password") throw new AppError(422, "WEAK_PASSWORD", error.message);
    throw new AppError(502, "AUTH_PROVIDER_ERROR", "Could not change the password. Please try again.");
  }
  await recordAudit(prisma, ctx, { action: "auth.password_changed", entityType: "UserProfile", entityId: ctx.user.id });
}
