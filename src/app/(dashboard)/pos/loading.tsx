import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { LoadingRegion, PageHeaderSkeleton, TableSkeleton } from "@/components/shared/skeletons";

/** The till: product search and lines on the left, customer, totals and payment on the right. */
export default function Loading() {
  return (
    <LoadingRegion label="Opening the till">
      <PageHeaderSkeleton />
      <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_400px]">
        <Card>
          <CardContent className="space-y-4">
            <Skeleton className="h-10 w-full" />
            <TableSkeleton rows={4} columns={5} />
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <Skeleton className="h-5 w-32" />
          </CardHeader>
          <CardContent className="space-y-3">
            <Skeleton className="h-9 w-full" />
            {Array.from({ length: 4 }, (_, i) => (
              <div key={i} className="flex justify-between">
                <Skeleton className="h-4 w-24" />
                <Skeleton className="h-4 w-20" />
              </div>
            ))}
            <Skeleton className="h-9 w-full" />
            <Skeleton className="h-10 w-full" />
          </CardContent>
        </Card>
      </div>
    </LoadingRegion>
  );
}
