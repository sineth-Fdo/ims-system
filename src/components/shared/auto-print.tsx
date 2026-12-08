"use client";

import { useEffect } from "react";

/** Opens the print dialog once the document has rendered (for "print receipt" straight from the till). */
export function AutoPrint({ enabled }: { enabled: boolean }) {
  useEffect(() => {
    if (!enabled) return;
    // Let images (the logo) and fonts settle first.
    const timer = setTimeout(() => window.print(), 300);
    return () => clearTimeout(timer);
  }, [enabled]);
  return null;
}
