import { ListPageSkeleton } from "@/components/shared/skeletons";

/** Shown at once while a page loads (also the Suspense boundary pages need for session reads). */
export default function Loading() {
  return <ListPageSkeleton />;
}
