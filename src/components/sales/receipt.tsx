import { PrintButton } from "@/components/shared/print-button";
import { AutoPrint } from "@/components/shared/auto-print";

/**
 * An 80 mm thermal receipt (72 mm printable). The page size is set for printing, so the browser
 * prints a continuous strip with no A4 margins. Monospace keeps the columns aligned on any printer.
 */
export function ReceiptPaper({ autoprint, children }: { autoprint: boolean; children: React.ReactNode }) {
  return (
    <>
      <style>{`@page { size: 80mm auto; margin: 3mm 4mm; } @media print { html, body { background: #fff; } }`}</style>
      <AutoPrint enabled={autoprint} />
      <div className="mb-4 flex justify-center print:hidden">
        <PrintButton />
      </div>
      <article className="mx-auto w-[72mm] font-mono text-[11px] leading-snug text-black print:w-full">{children}</article>
    </>
  );
}

export function ReceiptShop({
  shop,
  taxNumber,
}: {
  shop: { name: string; address: string | null; phone: string | null; businessRegistrationNo: string | null };
  taxNumber?: string | null;
}) {
  return (
    <header className="text-center">
      <p className="text-sm font-bold">{shop.name}</p>
      {shop.address && <p className="whitespace-pre-line">{shop.address}</p>}
      {shop.phone && <p>Tel {shop.phone}</p>}
      {shop.businessRegistrationNo && <p>Reg. no. {shop.businessRegistrationNo}</p>}
      {taxNumber && <p>Tax reg. no. {taxNumber}</p>}
    </header>
  );
}

export function ReceiptRule() {
  return <div className="my-1.5 border-t border-dashed border-black" />;
}

export function ReceiptLine({ label, value, strong = false }: { label: React.ReactNode; value: React.ReactNode; strong?: boolean }) {
  return (
    <div className={`flex justify-between gap-2 ${strong ? "text-sm font-bold" : ""}`}>
      <span>{label}</span>
      <span className="text-right tabular-nums">{value}</span>
    </div>
  );
}
