/** Pure formatting of document numbers (shared by the server allocator and the settings preview). */
export function formatDocumentNumber(prefix: string, period: string | null, value: number, padding: number): string {
  const seq = String(value).padStart(padding, "0");
  return period ? `${prefix}-${period}-${seq}` : `${prefix}-${seq}`;
}
