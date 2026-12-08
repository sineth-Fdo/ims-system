import { Skeleton } from "@/components/ui/skeleton";
import { LoadingRegion, PageHeaderSkeleton, ReportBodySkeleton } from "@/components/shared/skeletons";

/** A report: header with print / export, view tabs, filters, then the figures. */
export default function Loading() {
  return (
    <LoadingRegion label="Loading the report">
      <PageHeaderSkeleton actions={2} />
      <div className="mb-4 flex gap-1 overflow-hidden">
        {Array.from({ length: 5 }, (_, i) => (
          <Skeleton key={i} className="h-8 w-28 shrink-0" />
        ))}
      </div>
      <div className="mb-6 flex flex-wrap gap-2">
        <Skeleton className="h-8 w-40" />
        <Skeleton className="h-8 w-72" />
        <Skeleton className="h-8 w-36" />
      </div>
      <ReportBodySkeleton />
    </LoadingRegion>
  );
}
