import Link from "next/link";
import { formatAmount } from "@/lib/money";

/**
 * Ranked horizontal bars (largest first, one hue): each value is printed at its bar's end, so
 * nothing depends on hovering. Widths are proportional to the largest value.
 */
export function RankedBars({ items, currency, label }: { items: { id: string; name: string; detail?: string; value: string; href?: string }[]; currency: string; label: string }) {
  const max = Math.max(...items.map((i) => Number(i.value)), 0);
  return (
    <ol className="space-y-3" aria-label={label}>
      {items.map((item) => {
        const share = max > 0 ? Math.max(2, (Number(item.value) / max) * 100) : 0;
        return (
          <li key={item.id} className="text-sm">
            <div className="flex items-baseline justify-between gap-3">
              {item.href ? (
                <Link href={item.href} className="truncate font-medium hover:underline">
                  {item.name}
                </Link>
              ) : (
                <span className="truncate font-medium">{item.name}</span>
              )}
              <span className="shrink-0 tabular-nums">{formatAmount(item.value)}</span>
            </div>
            {item.detail && <p className="font-mono text-xs text-muted-foreground">{item.detail}</p>}
            <div className="mt-1 h-2 rounded-full bg-muted" aria-hidden>
              <div className="h-2 rounded-full" style={{ width: `${share}%`, background: "var(--viz-series-1)" }} />
            </div>
          </li>
        );
      })}
      <li className="sr-only">Amounts in {currency}</li>
    </ol>
  );
}
