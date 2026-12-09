"use client";

import { ErrorPanel } from "@/components/shared/error-panel";

/** Catches unexpected errors in dashboard pages without taking down the navigation around them. */
export default function DashboardError({ error, retry }: { error: unknown; retry: () => void }) {
  return <ErrorPanel error={error} retry={retry} />;
}
