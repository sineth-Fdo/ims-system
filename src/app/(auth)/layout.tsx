import { WrenchIcon } from "lucide-react";

export default function AuthLayout({ children }: LayoutProps<"/">) {
  return (
    <main className="flex min-h-svh flex-col items-center justify-center gap-6 bg-muted/40 p-6">
      <div className="flex items-center gap-2 font-semibold">
        <div className="flex size-8 items-center justify-center rounded-lg bg-primary text-primary-foreground">
          <WrenchIcon className="size-4" />
        </div>
        Spare Parts Inventory
      </div>
      <div className="w-full max-w-sm">{children}</div>
    </main>
  );
}
