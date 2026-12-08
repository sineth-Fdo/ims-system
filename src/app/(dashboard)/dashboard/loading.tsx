import { LoadingRegion, PageHeaderSkeleton, SalesInsightsSkeleton, StatCardsSkeleton } from "@/components/shared/skeletons";

export default function Loading() {
  return (
    <LoadingRegion label="Loading the dashboard">
      <PageHeaderSkeleton actions={0} />
      <StatCardsSkeleton count={6} />
      <SalesInsightsSkeleton />
    </LoadingRegion>
  );
}
