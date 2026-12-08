import { Card, CardHeader } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { LoadingRegion, PageHeaderSkeleton } from "@/components/shared/skeletons";

/** The reports hub: one card per report group with its views. */
export default function Loading() {
  return (
    <LoadingRegion label="Loading the reports">
      <PageHeaderSkeleton actions={0} />
      <div className="grid gap-4 md:grid-cols-2">
        {Array.from({ length: 4 }, (_, i) => (
          <Card key={i}>
            <CardHeader className="space-y-3">
              <Skeleton className="h-5 w-40" />
              <Skeleton className="h-4 w-full" />
              <div className="flex flex-wrap gap-2 pt-1">
                {Array.from({ length: 4 }, (_, j) => (
                  <Skeleton key={j} className="h-7 w-24" />
                ))}
              </div>
            </CardHeader>
          </Card>
        ))}
      </div>
    </LoadingRegion>
  );
}
