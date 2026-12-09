import { Skeleton } from "@/components/ui/skeleton";
import { LoadingRegion, PageHeaderSkeleton } from "@/components/shared/skeletons";

/** The till: search, filters and the product grid (the sale opens in a side panel). */
export default function Loading() {
  return (
    <LoadingRegion label="Opening the till">
      <PageHeaderSkeleton />
      <div className="space-y-3">
        <Skeleton className="h-12 w-full" />
        <Skeleton className="h-9 w-full" />
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4 2xl:grid-cols-5">
          {Array.from({ length: 10 }, (_, i) => (
            <Skeleton key={i} className="h-64" />
          ))}
        </div>
      </div>
    </LoadingRegion>
  );
}
