/**
 * Printable documents: no sidebar or header, white page, A4-friendly width. Each page checks
 * auth and permissions itself, like the dashboard pages.
 */
export default function PrintLayout({ children }: LayoutProps<"/">) {
  return <div className="mx-auto max-w-[210mm] bg-white p-6 text-black print:max-w-none print:p-0">{children}</div>;
}
