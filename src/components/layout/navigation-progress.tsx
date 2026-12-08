"use client";

import { useEffect, useRef, useState } from "react";

/**
 * A thin animated bar across the top of the window while the app moves to another page.
 *
 * It starts when a link to another page of the app is clicked (or a filter changes the URL, via
 * startNavigationProgress) and finishes when Next.js commits the new URL to the history, which
 * happens as soon as the new page (or its loading skeleton) is on screen. Quick navigations finish
 * before the bar appears, so it never flickers. A safety timeout clears it if a navigation never
 * completes (e.g. it was cancelled).
 */

const START_EVENT = "app:navigation-start";
const SHOW_AFTER_MS = 120;
const GIVE_UP_AFTER_MS = 20_000;

/** Show the bar for a navigation started from code (router.push / replace). */
export function startNavigationProgress() {
  window.dispatchEvent(new Event(START_EVENT));
}

/** Whether a click on this link will be a client-side navigation to another page of the app. */
function isAppNavigation(event: MouseEvent, anchor: HTMLAnchorElement): boolean {
  if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return false;
  if ((anchor.target && anchor.target !== "_self") || anchor.hasAttribute("download")) return false;
  const url = new URL(anchor.href, window.location.href);
  if (url.origin !== window.location.origin || url.pathname.startsWith("/api/")) return false;
  // Same page (or only the #hash changes): nothing to load.
  return url.pathname !== window.location.pathname || url.search !== window.location.search;
}

export function NavigationProgress() {
  const [progress, setProgress] = useState<number | null>(null);
  const timers = useRef<{ show?: number; trickle?: number; hide?: number; giveUp?: number }>({});
  const active = useRef(false);

  useEffect(() => {
    const t = timers.current;
    const clear = () => {
      window.clearTimeout(t.show);
      window.clearInterval(t.trickle);
      window.clearTimeout(t.hide);
      window.clearTimeout(t.giveUp);
    };

    const start = () => {
      if (active.current) return;
      active.current = true;
      clear();
      t.show = window.setTimeout(() => {
        setProgress(8);
        // Creep towards 90 % (never reaching it) until the page arrives.
        t.trickle = window.setInterval(() => setProgress((p) => (p === null ? p : p + (90 - p) * 0.08)), 200);
      }, SHOW_AFTER_MS);
      t.giveUp = window.setTimeout(done, GIVE_UP_AFTER_MS);
    };

    function done() {
      if (!active.current) return;
      active.current = false;
      clear();
      setProgress((p) => (p === null ? null : 100));
      t.hide = window.setTimeout(() => setProgress(null), 350);
    }

    const onClick = (event: MouseEvent) => {
      const anchor = (event.target as Element | null)?.closest?.("a[href]");
      if (anchor instanceof HTMLAnchorElement && isAppNavigation(event, anchor)) start();
    };

    // Next.js writes the new URL to the history when the navigation commits.
    const { pushState, replaceState } = window.history;
    const patchedPush: History["pushState"] = function (this: History, ...args) {
      pushState.apply(this, args);
      done();
    };
    const patchedReplace: History["replaceState"] = function (this: History, ...args) {
      replaceState.apply(this, args);
      done();
    };
    window.history.pushState = patchedPush;
    window.history.replaceState = patchedReplace;

    document.addEventListener("click", onClick, true);
    window.addEventListener(START_EVENT, start);
    window.addEventListener("popstate", done);
    return () => {
      clear();
      // Only undo our own patch (Next.js wraps history too; never remove its wrapper).
      if (window.history.pushState === patchedPush) window.history.pushState = pushState;
      if (window.history.replaceState === patchedReplace) window.history.replaceState = replaceState;
      document.removeEventListener("click", onClick, true);
      window.removeEventListener(START_EVENT, start);
      window.removeEventListener("popstate", done);
    };
  }, []);

  return (
    <div aria-hidden className="pointer-events-none fixed inset-x-0 top-0 z-[100] h-0.5">
      <div
        className="h-full bg-sidebar-primary shadow-[0_0_8px_var(--sidebar-primary)] transition-[width,opacity] duration-200 ease-out"
        style={{ width: `${progress ?? 0}%`, opacity: progress === null || progress >= 100 ? 0 : 1 }}
      />
    </div>
  );
}
