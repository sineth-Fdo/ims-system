import type { Instrumentation } from "next";
import { logger } from "@/lib/logger";

/**
 * Server start-up and error hooks (Next.js instrumentation).
 *
 * API routes catch and log their own errors (lib/api/handler.ts) and answer with a request id.
 * This hook covers everything else that fails on the server: Server Component rendering,
 * Server Actions and the proxy. The page's error boundary shows the same digest to the user,
 * so "reference 1234567" in a support message matches the `digest` field of this log line.
 */
export function register() {
  logger.info("server.start", {
    runtime: process.env.NEXT_RUNTIME,
    nodeEnv: process.env.NODE_ENV,
    region: process.env.VERCEL_REGION,
    commit: process.env.VERCEL_GIT_COMMIT_SHA?.slice(0, 7),
  });
}

export const onRequestError: Instrumentation.onRequestError = (error, request, context) => {
  const header = (name: string) => {
    const value = request.headers[name];
    return Array.isArray(value) ? value[0] : value;
  };
  logger.error("request.error", {
    digest: typeof error === "object" && error !== null && "digest" in error ? String(error.digest) : undefined,
    method: request.method,
    // Path only: query strings can carry search terms and customer names.
    path: request.path.split("?")[0],
    routePath: context.routePath,
    routeType: context.routeType,
    renderSource: "renderSource" in context ? context.renderSource : undefined,
    requestId: header("x-request-id") ?? header("x-vercel-id"),
    error,
  });
};
