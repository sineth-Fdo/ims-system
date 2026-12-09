"use client";

import { errorDigest } from "@/components/shared/error-panel";

/**
 * Last resort, when the root layout itself fails. It replaces the whole document, so it carries
 * its own minimal styling (global CSS is not loaded here).
 */
export default function GlobalError({ error, retry }: { error: unknown; retry: () => void }) {
  const digest = errorDigest(error);
  return (
    <html lang="en">
      <body style={{ fontFamily: "system-ui, sans-serif", display: "grid", placeItems: "center", minHeight: "100vh", margin: 0, color: "#18181b" }}>
        <title>Something went wrong</title>
        <main style={{ maxWidth: 420, padding: 24, textAlign: "center" }}>
          <h1 style={{ fontSize: 18, fontWeight: 600 }}>The app could not load.</h1>
          <p style={{ fontSize: 14, color: "#52525b" }}>
            Nothing you saved has been lost. Try again; if it keeps happening, tell the administrator
            {digest ? " and give them this reference:" : "."}
          </p>
          {digest && <code style={{ display: "inline-block", background: "#f4f4f5", padding: "4px 8px", borderRadius: 4, fontSize: 12 }}>{digest}</code>}
          <div>
            <button
              type="button"
              onClick={() => retry()}
              style={{ marginTop: 16, padding: "8px 16px", borderRadius: 6, border: "1px solid #d4d4d8", background: "white", cursor: "pointer" }}
            >
              Try again
            </button>
          </div>
        </main>
      </body>
    </html>
  );
}
