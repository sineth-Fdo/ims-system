"use client";

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { CheckCircle2Icon, FileTextIcon, HistoryIcon, MinusIcon, PlusIcon, PrinterIcon, ReceiptIcon, ScanBarcodeIcon, ShoppingCartIcon, Trash2Icon, UserIcon, UserPlusIcon, XIcon } from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Sheet, SheetClose, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Skeleton } from "@/components/ui/skeleton";
import { Spinner } from "@/components/ui/spinner";
import { ConfirmDialog } from "@/components/shared/confirm-dialog";
import { PageHeader } from "@/components/shared/page-header";
import { MoneyInput } from "@/components/forms/money-input";
import { CustomerDialog, type CreatedCustomer } from "@/components/parties/party-dialogs";
import { PosProductBrowser, type PosCatalogOptions } from "@/components/sales/pos-product-browser";
import { api, ApiError, errorMessage } from "@/lib/api/client";
import { dec, formatAmount, type Decimal } from "@/lib/money";
import { formatQty } from "@/lib/inventory/labels";
import { cn } from "@/lib/utils";
import { computeSaleTotals, discountLimitViolations, percentOf, saleTotalsProblems, type SaleTotalsInput } from "@/lib/sales/totals";
import { creditProblems } from "@/lib/sales/credit";
import { formatDateOnly } from "@/lib/dates";
import { saleCreateSchema } from "@/lib/validations/sales";
import type { SaleLookupRow } from "@/services/sale.service";
import type { CustomerAccount } from "@/services/customer-account.service";

/**
 * The till: the product grid fills the page (photos, search, filters; Add puts a product on the
 * sale). The sale itself opens in a side panel from the Cart button (top right, with the number of
 * products and the total): 1 items, 2 customer, 3 discount and totals, 4 payment, with the total
 * and Complete always in view at the bottom.
 * Keyboard first:
 *   F2  search products (type a name, SKU, part number or vehicle; a scanned code adds at once)
 *   F4  choose a customer          F8  cash received
 *   F9 / Ctrl+Enter  open the sale; again (with the sale open) to complete it. The cashier always
 *   sees the total and payment before anything is charged.
 *
 * Selling on account: with a registered customer chosen, "Put the rest on account" lets the
 * payments cover less than the bill (CRD-03). The customer's balance, available credit and overdue
 * amount are shown, and the same credit check as the server runs as a preview; a manager can allow
 * credit beyond the limit (or while invoices are overdue) with a reason.
 *   ↑/↓ in a quantity box changes it by one.
 *
 * The cart survives a reload or a trip to another page (it is kept in this browser, per user); its
 * prices and stock are refreshed from the server when it is restored. Totals here are a preview made
 * with the same code as the server, which recomputes everything from current prices. If a price
 * changed meanwhile the server refuses and the till refreshes, so the customer is never charged an
 * amount the cashier didn't show. Each checkout carries an idempotency key: pressing Complete twice,
 * or again after a dropped connection, never records the sale twice.
 */

type PaymentMethod = { id: string; name: string; kind: string };
type Customer = CreatedCustomer;
type CartLine = { product: SaleLookupRow; quantity: string; discount: string };
type PaymentRow = { key: string; methodId: string; amount: string; tendered: string; reference: string; auto: boolean };
type Done = { id: string; invoiceNumber: string; grandTotal: string; changeAmount: string; onAccount: string; dueDate: string | null; replayed: boolean };
type Account = Pick<
  CustomerAccount,
  "balance" | "creditLimit" | "available" | "creditDays" | "dueDateIfSoldToday" | "overdueAmount" | "overdueInvoices" | "onHold"
>;

type Stored = {
  lines: CartLine[];
  customer: Customer | null;
  walkInName: string;
  walkInPhone: string;
  billDiscount: string;
  notes: string;
  idempotencyKey: string;
};

const QTY_RE = /^\d{1,9}(\.\d{1,3})?$/;
const MONEY_RE = /^\d{1,12}(\.\d{1,2})?$/;
const PERCENT_RE = /^(\d{1,3}(?:\.\d{1,2})?)\s*%$/;

/** A discount typed as an amount ("150") or a percentage of `base` ("5%"). */
function parseDiscount(text: string, base: Decimal): { amount: Decimal; error?: string } {
  const t = text.trim().replace(/,/g, "");
  if (!t) return { amount: dec(0) };
  const pct = PERCENT_RE.exec(t);
  if (pct) {
    if (dec(pct[1]).gt(100)) return { amount: dec(0), error: "At most 100%" };
    return { amount: percentOf(base, pct[1]) };
  }
  if (MONEY_RE.test(t)) return { amount: dec(t) };
  return { amount: dec(0), error: "Enter an amount or a %" };
}

function parseQty(line: CartLine): { qty: Decimal; error?: string } {
  const t = line.quantity.trim();
  if (!QTY_RE.test(t) || dec(t).lte(0)) return { qty: dec(0), error: "Enter a quantity" };
  if (!line.product.allowFractionalQty && !dec(t).isInteger()) return { qty: dec(0), error: `Whole ${line.product.unit} only` };
  return { qty: dec(t) };
}

const moneyText = (v: string) => v.trim().replace(/,/g, "");

/** Notes the customer is likely to hand over for `amount`: the next round amounts. */
function tenderSuggestions(amount: Decimal): Decimal[] {
  if (amount.lte(0)) return [];
  const out: Decimal[] = [];
  for (const step of [100, 500, 1000, 5000]) {
    const up = amount.div(step).ceil().times(step);
    if (up.gt(amount) && !out.some((x) => x.eq(up))) out.push(up);
  }
  return out.slice(0, 3);
}

const newPayment = (methodId: string, auto: boolean): PaymentRow => ({ key: crypto.randomUUID(), methodId, amount: "", tendered: "", reference: "", auto });

/** A cart left in this browser (or null). */
function readStoredCart(key: string): Stored | null {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return null;
    const saved = JSON.parse(raw) as Stored;
    return Array.isArray(saved.lines) && saved.lines.length ? saved : null;
  } catch {
    localStorage.removeItem(key);
    return null;
  }
}

type PosProps = {
  userId: string;
  currency: string;
  maxDiscountPercent: number;
  canOverrideDiscount: boolean;
  canOverrideCredit: boolean;
  canAddCustomer: boolean;
  pricesIncludeTax: boolean;
  taxEnabled: boolean;
  paymentMethods: PaymentMethod[];
  /** Filter choices for the product grid. */
  catalog: PosCatalogOptions;
  /** Show the "Sales history" link. */
  canViewSales: boolean;
};

const noSubscribe = () => () => {};

/** The till only renders in the browser: its cart lives in this browser's storage. */
export function Pos(props: PosProps) {
  const inBrowser = useSyncExternalStore(
    noSubscribe,
    () => true,
    () => false,
  );
  if (!inBrowser) {
    return (
      <>
        <PageHeader
          title="Point of sale"
          description="Browse, search or scan products, then open the cart to take payment."
          actions={
            <>
              {props.canViewSales && <SalesHistoryButton />}
              <Skeleton className="h-9 w-28" />
            </>
          }
        />
        <div className="space-y-3">
          <Skeleton className="h-12 w-full" />
          <Skeleton className="h-9 w-full" />
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4 2xl:grid-cols-5">
            {Array.from({ length: 10 }, (_, i) => (
              <Skeleton key={i} className="h-64" />
            ))}
          </div>
        </div>
      </>
    );
  }
  return <Till {...props} />;
}

function Till({
  userId,
  currency,
  maxDiscountPercent,
  canOverrideDiscount,
  canOverrideCredit,
  canAddCustomer,
  pricesIncludeTax,
  taxEnabled,
  paymentMethods,
  catalog,
  canViewSales,
}: PosProps) {
  const router = useRouter();
  const storageKey = `pos-cart:v1:${userId}`;
  const cashMethod = paymentMethods.find((m) => m.kind === "CASH") ?? paymentMethods[0];
  const methodById = useMemo(() => new Map(paymentMethods.map((m) => [m.id, m])), [paymentMethods]);

  const [stored] = useState(() => readStoredCart(storageKey));
  const [lines, setLines] = useState<CartLine[]>(stored?.lines ?? []);
  const [customer, setCustomer] = useState<Customer | null>(stored?.customer ?? null);
  const [walkInName, setWalkInName] = useState(stored?.walkInName ?? "");
  const [walkInPhone, setWalkInPhone] = useState(stored?.walkInPhone ?? "");
  const [billDiscount, setBillDiscount] = useState(stored?.billDiscount ?? "");
  const [notes, setNotes] = useState(stored?.notes ?? "");
  const [payments, setPayments] = useState<PaymentRow[]>(() => [newPayment(cashMethod?.id ?? "", true)]);
  const [idempotencyKey, setIdempotencyKey] = useState(() => stored?.idempotencyKey ?? crypto.randomUUID());
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [pending, setPending] = useState(false);
  const [done, setDone] = useState<Done | null>(null);
  // Completed sales on this till: the product grid reloads stock after each.
  const [salesDone, setSalesDone] = useState(0);
  const [confirmClear, setConfirmClear] = useState(false);
  const [onAccount, setOnAccount] = useState(false);
  const [overrideReason, setOverrideReason] = useState("");
  // The chosen customer's account (balance, credit); kept with the customer it belongs to.
  const [loadedAccount, setLoadedAccount] = useState<{ customerId: string; account: Account } | null>(null);
  const [accountVersion, setAccountVersion] = useState(0);
  const account = customer && loadedAccount?.customerId === customer.id ? loadedAccount.account : null;

  useEffect(() => {
    if (!customer) return;
    const controller = new AbortController();
    api<Account>(`/api/customers/${customer.id}/account`, { signal: controller.signal }).then(
      (a) => setLoadedAccount({ customerId: customer.id, account: a }),
      () => {}, // the panel just doesn't show the balance
    );
    return () => controller.abort();
  }, [customer, accountVersion]);

  const searchRef = useRef<HTMLInputElement>(null);
  const customerRef = useRef<HTMLInputElement>(null);
  const tenderRef = useRef<HTMLInputElement>(null);
  const scanRef = useRef<HTMLInputElement>(null);

  // The sale's side panel, and the field to focus when it opens.
  const [cartOpen, setCartOpen] = useState(false);
  const cartFocus = useRef<"scan" | "customer" | "tender">("scan");
  function openCart(focus: "scan" | "customer" | "tender" = "scan") {
    cartFocus.current = focus;
    if (cartOpen) {
      ({ customer: customerRef, tender: tenderRef, scan: scanRef })[focus].current?.focus();
    } else {
      setCartOpen(true);
    }
  }

  // Dialogs close when the page is hidden (navigating away keeps this page alive in the background).
  useLayoutEffect(
    () => () => {
      setDone(null);
      setConfirmClear(false);
      setCartOpen(false);
    },
    [],
  );

  // ── Refreshing prices and stock ─────────────────────────────────────────

  /** Current prices and stock of the cart's products, from the server. */
  const fetchProducts = useCallback((ids: string[]) => api<SaleLookupRow[]>(`/api/sales/lookup?ids=${ids.join(",")}`), []);

  const applyProducts = useCallback((rows: SaleLookupRow[]) => {
    const byId = new Map(rows.map((r) => [r.id, r]));
    // A product missing from the answer was deleted or is unknown: it can't be sold.
    setLines((current) => current.map((l) => ({ ...l, product: byId.get(l.product.id) ?? { ...l.product, sellable: false } })));
  }, []);

  const refresh = useCallback(
    (ids: string[]) => {
      if (!ids.length) return;
      fetchProducts(ids).then(applyProducts, (e) => toast.error(`Couldn't refresh prices: ${errorMessage(e)}`));
    },
    [fetchProducts, applyProducts],
  );

  // A cart restored from this browser: bring its prices and stock up to date.
  useEffect(() => {
    if (stored) {
      fetchProducts(stored.lines.map((l) => l.product.id)).then(applyProducts, (e) => toast.error(`Couldn't refresh prices: ${errorMessage(e)}`));
      toast.info("The unfinished sale was restored. Prices and stock were refreshed.");
    }
    searchRef.current?.focus();
  }, [stored, fetchProducts, applyProducts]);

  useEffect(() => {
    if (!lines.length && !customer) {
      localStorage.removeItem(storageKey);
      return;
    }
    const stored: Stored = { lines, customer, walkInName, walkInPhone, billDiscount, notes, idempotencyKey };
    localStorage.setItem(storageKey, JSON.stringify(stored));
  }, [storageKey, lines, customer, walkInName, walkInPhone, billDiscount, notes, idempotencyKey]);

  // ── Cart ───────────────────────────────────────────────────────────────

  function addProduct(row: SaleLookupRow) {
    if (!row.sellable) {
      toast.error(dec(row.sellingPrice).lte(0) ? `"${row.name}" has no selling price yet.` : `"${row.name}" can't be sold (inactive).`);
      return;
    }
    if (dec(row.stock).lte(0)) {
      toast.error(`"${row.name}" is out of stock.`);
      return;
    }
    setErrors({});
    setLines((current) => {
      const existing = current.find((l) => l.product.id === row.id);
      if (existing) {
        const next = dec(QTY_RE.test(existing.quantity.trim()) ? existing.quantity.trim() : "0").plus(1);
        if (next.gt(dec(row.stock))) toast.warning(`Only ${formatQty(row.stock)} ${row.unit} of "${row.name}" in stock.`);
        return current.map((l) => (l.product.id === row.id ? { ...l, product: row, quantity: next.toString() } : l));
      }
      return [...current, { product: row, quantity: "1", discount: "" }];
    });
  }

  function updateLine(productId: string, patch: Partial<CartLine>) {
    setErrors({});
    setLines((current) => current.map((l) => (l.product.id === productId ? { ...l, ...patch } : l)));
  }

  function removeLine(productId: string) {
    setErrors({});
    setLines((current) => current.filter((l) => l.product.id !== productId));
    scanRef.current?.focus();
  }

  function resetSale() {
    setLines([]);
    setCustomer(null);
    setWalkInName("");
    setWalkInPhone("");
    setBillDiscount("");
    setNotes("");
    setPayments([newPayment(cashMethod?.id ?? "", true)]);
    setOnAccount(false);
    setOverrideReason("");
    setErrors({});
    setIdempotencyKey(crypto.randomUUID());
    localStorage.removeItem(storageKey);
  }

  // ── Totals preview (same code as the server) ─────────────────────────────

  const preview = useMemo(() => {
    const parsed = lines.map((line) => {
      const { qty, error: qtyError } = parseQty(line);
      const gross = qty.times(dec(line.product.sellingPrice)).toDecimalPlaces(2);
      const { amount: discount, error: discountError } = parseDiscount(line.discount, gross);
      return { line, qty, qtyError, discount, discountError };
    });
    const afterLines = parsed.reduce((s, p) => s.plus(p.qty.times(dec(p.line.product.sellingPrice)).toDecimalPlaces(2)).minus(p.discount), dec(0));
    const bill = parseDiscount(billDiscount, afterLines.gt(0) ? afterLines : dec(0));
    const input: SaleTotalsInput = {
      lines: parsed.map((p) => ({ quantity: p.qty, unitPrice: p.line.product.sellingPrice, discount: p.discount, taxRate: p.line.product.taxRate })),
      discountAmount: bill.amount,
      pricesIncludeTax,
    };
    const problems = saleTotalsProblems(input);
    const totals = problems.length ? null : computeSaleTotals(input);
    const overLimit = new Set(discountLimitViolations(input, maxDiscountPercent));
    return { parsed, bill, problems, totals, overLimit };
  }, [lines, billDiscount, pricesIncludeTax, maxDiscountPercent]);

  const grandTotal = preview.totals?.grandTotal ?? dec(0);

  // ── Payments ───────────────────────────────────────────────────────────

  const paymentView = useMemo(() => {
    const typed = (p: PaymentRow) => (MONEY_RE.test(moneyText(p.amount)) ? dec(moneyText(p.amount)) : dec(0));
    const fixed = payments.filter((p) => !p.auto).reduce((s, p) => s.plus(typed(p)), dec(0));
    const autoAmount = grandTotal.minus(fixed).gt(0) ? grandTotal.minus(fixed) : dec(0);
    const rows = payments.map((p) => {
      const amount = p.auto ? autoAmount : typed(p);
      const amountError = !p.auto && p.amount.trim() && !MONEY_RE.test(moneyText(p.amount)) ? "Enter an amount" : undefined;
      const isCash = methodById.get(p.methodId)?.kind === "CASH";
      const tenderedText = moneyText(p.tendered);
      const tendered = isCash && MONEY_RE.test(tenderedText) ? dec(tenderedText) : null;
      const tenderedError = isCash && tenderedText && (!tendered ? "Enter an amount" : tendered.lt(amount) ? "Less than the amount" : undefined);
      const change = tendered && tendered.gt(amount) ? tendered.minus(amount) : dec(0);
      return { row: p, amount, amountError, isCash, tendered, tenderedError: tenderedError || undefined, change };
    });
    const paid = rows.reduce((s, r) => s.plus(r.amount), dec(0));
    const change = rows.reduce((s, r) => s.plus(r.change), dec(0));
    return { rows, paid, remaining: grandTotal.minus(paid), change };
  }, [payments, grandTotal, methodById]);

  function updatePayment(key: string, patch: Partial<PaymentRow>) {
    setPayments((current) => current.map((p) => (p.key === key ? { ...p, ...patch } : p)));
  }

  function addPayment() {
    const remaining = paymentView.remaining.gt(0) ? paymentView.remaining.toFixed(2) : "";
    // The new row takes what is left; the others keep what they show now.
    setPayments((current) => [
      ...current.map((p) => (p.auto ? { ...p, auto: false, amount: paymentView.rows.find((r) => r.row.key === p.key)!.amount.toFixed(2) } : p)),
      { ...newPayment(paymentMethods.find((m) => m.kind !== "CASH")?.id ?? cashMethod?.id ?? "", true), amount: remaining },
    ]);
  }

  /** Put what the payments don't cover on the customer's account, or take it all now again. */
  function chooseOnAccount(on: boolean) {
    setOnAccount(on);
    setErrors({});
    if (on) {
      // Nothing is assumed paid: the cashier enters what the customer pays now (if anything).
      setPayments((current) => current.map((p) => (p.auto ? { ...p, auto: false, amount: "" } : p)));
    } else {
      setOverrideReason("");
      setPayments((current) => current.map((p, i) => (i === 0 ? { ...p, auto: true, amount: "" } : p)));
    }
  }

  function removePayment(key: string) {
    setPayments((current) => {
      const next = current.filter((p) => p.key !== key);
      // Make the first row take whatever is left again (not on account: there the rest is credit).
      if (onAccount) return next.length ? next : [newPayment(cashMethod?.id ?? "", false)];
      return next.length ? next.map((p, i) => (i === 0 ? { ...p, auto: true, amount: "" } : p)) : [newPayment(cashMethod?.id ?? "", true)];
    });
  }

  // ── Completing ─────────────────────────────────────────────────────────

  const lineIssues = preview.parsed.some((p) => p.qtyError || p.discountError || !p.line.product.sellable);
  const blockedByLimit = preview.overLimit.size > 0 && !canOverrideDiscount;
  const sellingOnAccount = onAccount && customer !== null;
  const creditAmount = sellingOnAccount && paymentView.remaining.gt(0) ? paymentView.remaining : dec(0);
  const credit = useMemo(() => {
    if (!account || creditAmount.isZero()) return { problems: [], blocked: false, needsReason: false };
    const problems = creditProblems({ creditLimit: account.creditLimit, balance: account.balance, overdue: account.overdueAmount }, creditAmount, {
      blockWhenOverdue: account.onHold,
    });
    const blocked = problems.some((p) => !p.overridable) || (problems.length > 0 && !canOverrideCredit);
    return { problems, blocked, needsReason: problems.length > 0 && !blocked };
  }, [account, creditAmount, canOverrideCredit]);
  const paymentIssues =
    paymentView.rows.some((r) => r.amountError || r.tenderedError) || paymentView.remaining.lt(0) || (paymentView.remaining.gt(0) && !sellingOnAccount);
  const creditIssues = credit.blocked || (credit.needsReason && !overrideReason.trim());
  const canComplete =
    lines.length > 0 && !lineIssues && !preview.bill.error && !preview.problems.length && !blockedByLimit && !paymentIssues && !creditIssues && !pending;

  async function complete() {
    if (pending) return;
    if (!lines.length) {
      toast.error("Add a product first.");
      setCartOpen(false);
      return;
    }
    if (!canComplete) {
      if (paymentIssues && !paymentView.remaining.isZero())
        toast.error(paymentView.remaining.gt(0) ? `Still to pay: ${formatAmount(paymentView.remaining)}` : "The payments are more than the bill.");
      else if (credit.blocked) toast.error("This credit isn't allowed. Take payment now, or ask a manager.");
      else if (creditIssues) toast.error("Give a reason for allowing this credit.");
      else if (blockedByLimit) toast.error(`Discounts above ${maxDiscountPercent}% need a manager.`);
      else toast.error("Check the highlighted fields.");
      return;
    }
    const body = {
      customerId: customer?.id ?? null,
      walkInName: customer ? null : walkInName.trim() || null,
      walkInPhone: customer ? null : walkInPhone.trim() || null,
      discountAmount: preview.totals!.discountAmount.isZero() ? null : preview.totals!.discountAmount.toFixed(2),
      notes: notes.trim() || null,
      lines: preview.parsed.map((p) => ({ productId: p.line.product.id, quantity: p.qty.toString(), discount: p.discount.isZero() ? null : p.discount.toFixed(2) })),
      payments: paymentView.rows
        .filter((r) => r.amount.gt(0))
        .map((r) => ({
          paymentMethodId: r.row.methodId,
          amount: r.amount.toFixed(2),
          tendered: r.isCash && r.tendered ? r.tendered.toFixed(2) : null,
          reference: r.row.reference.trim() || null,
        })),
      expectedTotal: grandTotal.toFixed(2),
      onAccount: creditAmount.gt(0),
      creditOverrideReason: credit.needsReason ? overrideReason.trim() || null : null,
      idempotencyKey,
    };
    const check = saleCreateSchema.safeParse(body);
    if (!check.success) {
      const issue = check.error.issues[0];
      setErrors({ [issue.path.join(".")]: issue.message });
      toast.error(issue.message);
      return;
    }

    setPending(true);
    try {
      const saved = await api<Done>("/api/sales", { method: "POST", body });
      resetSale();
      setCartOpen(false);
      setDone(saved);
      setSalesDone((n) => n + 1);
      router.refresh();
    } catch (err) {
      if (err instanceof ApiError) {
        const ids = lines.map((l) => l.product.id);
        if (err.code === "PRICES_CHANGED" || err.code === "INSUFFICIENT_STOCK" || err.code === "PRODUCT_NOT_SELLABLE" || err.code === "PRICE_NOT_SET") {
          refresh(ids);
        }
        // The customer's balance changed meanwhile (another till, a payment): show the latest.
        if (["CREDIT_LIMIT_EXCEEDED", "CUSTOMER_OVERDUE", "NO_CREDIT_ACCOUNT", "CREDIT_OVERRIDE_REASON_REQUIRED"].includes(err.code)) {
          setAccountVersion((v) => v + 1);
        }
        const mapped: Record<string, string> = {};
        for (const [field, messages] of Object.entries(err.fieldErrors)) {
          const m = /^lines\.(\d+)\.(\w+)$/.exec(field);
          if (m && ids[Number(m[1])]) mapped[`${ids[Number(m[1])]}.${m[2] === "productId" ? "quantity" : m[2]}`] = messages[0];
          else mapped[field] = messages[0];
        }
        setErrors(mapped);
        if (err.code === "NETWORK_ERROR") {
          toast.error("Could not reach the server. Press Complete again when the connection is back: the sale is never recorded twice.");
        } else {
          toast.error(err.message);
        }
      } else {
        toast.error(errorMessage(err));
      }
    } finally {
      setPending(false);
    }
  }

  // Keyboard shortcuts (removed while the page is hidden).
  const keysRef = useRef({ complete, openCart, cartOpen, done });
  useEffect(() => {
    keysRef.current = { complete, openCart, cartOpen, done };
  });
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      const keys = keysRef.current;
      if (keys.done) return; // the receipt dialog is open: it has its own keys
      if (e.key === "F2") {
        e.preventDefault();
        if (keys.cartOpen) setCartOpen(false); // focus returns to the search box as it closes
        else searchRef.current?.focus();
      } else if (e.key === "F4") {
        e.preventDefault();
        keys.openCart("customer");
      } else if (e.key === "F8") {
        e.preventDefault();
        keys.openCart("tender");
      } else if (e.key === "F9" || (e.key === "Enter" && (e.ctrlKey || e.metaKey))) {
        e.preventDefault();
        // First press shows the sale (total, payment); with it open, the next one completes it.
        if (keys.cartOpen) void keys.complete();
        else keys.openCart("tender");
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const unitsInCart = preview.parsed.reduce((s, p) => s.plus(p.qty), dec(0));
  // What the grid's cards show as "on this sale"; a card re-renders only when its own count changes.
  const cartQty = useMemo(() => new Map(preview.parsed.map((p) => [p.line.product.id, p.qty.toString()])), [preview.parsed]);
  const countLabel = `${lines.length} ${lines.length === 1 ? "product" : "products"}`;

  // A product added while the sale is open (scanned in the panel): bring its line into view.
  const cartListRef = useRef<HTMLUListElement>(null);
  const lineCount = useRef(lines.length);
  useEffect(() => {
    if (cartOpen && lines.length > lineCount.current) cartListRef.current?.lastElementChild?.scrollIntoView({ block: "nearest" });
    lineCount.current = lines.length;
  }, [lines.length, cartOpen]);

  // The floating cart button shows only while the header's one is scrolled out of view.
  const headerCartRef = useRef<HTMLButtonElement>(null);
  const [headerCartVisible, setHeaderCartVisible] = useState(true);
  useEffect(() => {
    const el = headerCartRef.current;
    if (!el) return;
    const observer = new IntersectionObserver(([entry]) => setHeaderCartVisible(entry.isIntersecting), { rootMargin: "-56px 0px 0px 0px" }); // under the sticky top bar
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  return (
    <>
      <PageHeader
        title="Point of sale"
        description="Browse, search or scan products, then open the cart to take payment."
        actions={
          <>
            {canViewSales && <SalesHistoryButton />}
            <CartButton ref={headerCartRef} count={lines.length} total={grandTotal} currency={currency} onClick={() => openCart()} />
          </>
        }
      />

      <PosProductBrowser searchRef={searchRef} onAdd={addProduct} cartQty={cartQty} currency={currency} options={catalog} refreshKey={salesDone} />

      {lines.length > 0 && !headerCartVisible && !cartOpen && (
        <div className="fixed right-4 bottom-4 z-40 sm:right-6 sm:bottom-6">
          <CartButton count={lines.length} total={grandTotal} currency={currency} onClick={() => openCart()} floating />
        </div>
      )}

      <Sheet open={cartOpen} onOpenChange={setCartOpen}>
        <SheetContent
          side="right"
          className="gap-0 p-0 data-[side=right]:w-full data-[side=right]:sm:max-w-xl"
          onOpenAutoFocus={(e) => {
            e.preventDefault();
            const target = { customer: customerRef, tender: tenderRef, scan: scanRef }[cartFocus.current];
            (target.current ?? scanRef.current)?.focus();
          }}
          onCloseAutoFocus={(e) => {
            e.preventDefault();
            searchRef.current?.focus();
          }}
          onEscapeKeyDown={(e) => {
            // Escape in an open suggestion list closes the list, not the panel.
            if (document.activeElement?.getAttribute("aria-expanded") === "true") e.preventDefault();
          }}
        >
          {/* ── Header: what is on the sale ── */}
          <SheetHeader className="flex-row items-center gap-3 border-b py-3 pr-14 pl-5">
            <ShoppingCartIcon className="size-5 shrink-0 text-muted-foreground" aria-hidden />
            <div className="min-w-0">
              <SheetTitle className="text-base">Current sale</SheetTitle>
              <SheetDescription className="text-xs tabular-nums">
                {lines.length ? `${countLabel} · ${formatQty(unitsInCart)} units` : "Nothing added yet"}
              </SheetDescription>
            </div>
            {lines.length > 0 && (
              <Button type="button" variant="ghost" size="sm" className="ml-auto text-muted-foreground" onClick={() => setConfirmClear(true)}>
                <Trash2Icon /> Clear
              </Button>
            )}
          </SheetHeader>

          <div className="flex-1 overflow-y-auto overscroll-contain">
            {/* ── 1. Items ── */}
            <CartSection step={1} title="Items" aside={lines.length > 0 ? <span className="text-xs text-muted-foreground tabular-nums">{countLabel}</span> : undefined}>
              <ScanToAdd inputRef={scanRef} onAdd={addProduct} />
              {lines.length === 0 ? (
                <div className="flex flex-col items-center gap-2 rounded-lg border border-dashed px-6 py-8 text-center text-muted-foreground">
                  <ReceiptIcon className="size-7" aria-hidden />
                  <p className="font-medium text-foreground">No products on this sale yet</p>
                  <p className="text-sm">Press Add on a product card, or scan a barcode above.</p>
                  <SheetClose asChild>
                    <Button type="button" variant="outline" size="sm" className="mt-1">
                      Browse products
                    </Button>
                  </SheetClose>
                </div>
              ) : (
                <ul ref={cartListRef} aria-label="Products on this sale" className="-mx-5 divide-y border-y">
                  {preview.parsed.map((p, index) => {
                    const { line } = p;
                    const t = preview.totals?.lines[index];
                    const id = line.product.id;
                    const stock = dec(line.product.stock);
                    const short = p.qty.gt(stock);
                    const qtyError = errors[`${id}.quantity`] ?? p.qtyError ?? (short ? `Only ${formatQty(stock)} in stock` : undefined);
                    const discountError =
                      errors[`${id}.discount`] ?? p.discountError ?? (preview.problems.some((x) => x.kind === "line_discount" && x.index === index) ? "More than the line" : undefined);
                    const revenue = t ? t.lineTotal.minus(t.taxAmount) : null;
                    const belowCost =
                      line.product.averageCost !== null && revenue !== null && p.qty.gt(0) && revenue.lt(p.qty.times(dec(line.product.averageCost)).toDecimalPlaces(2));
                    const step = (delta: number) => {
                      const next = p.qty.plus(delta);
                      if (next.gt(0)) updateLine(id, { quantity: next.toString() });
                    };
                    const showTax = t && !t.taxRate.isZero() && taxEnabled;
                    return (
                      <li key={id} className="space-y-2 px-4 py-3">
                        <div className="flex items-start gap-2">
                          <div className="min-w-0 flex-1">
                            <div className="line-clamp-2 text-sm leading-snug font-medium">{line.product.name}</div>
                            <div className="truncate text-xs text-muted-foreground">
                              <span className="font-mono">{line.product.sku}</span>
                              {line.product.partNumber && ` · ${line.product.partNumber}`} · {formatAmount(line.product.sellingPrice)} each
                            </div>
                          </div>
                          <div className="pt-0.5 text-right font-medium tabular-nums">{t ? formatAmount(t.lineTotal) : "—"}</div>
                          <Button type="button" variant="ghost" size="icon" className="-mt-1 -mr-2 size-7 shrink-0" aria-label={`Remove ${line.product.name}`} onClick={() => removeLine(id)}>
                            <XIcon />
                          </Button>
                        </div>
                        <div className="flex items-start gap-2">
                          <div className="w-36 shrink-0">
                            <div className="flex items-center gap-1">
                              <Button type="button" variant="outline" size="icon" className="size-8 shrink-0" aria-label="One less" tabIndex={-1} onClick={() => step(-1)}>
                                <MinusIcon />
                              </Button>
                              <Input
                                inputMode="decimal"
                                aria-label={`Quantity of ${line.product.name}`}
                                aria-invalid={!!qtyError}
                                className="h-8 min-w-12 text-center tabular-nums"
                                value={line.quantity}
                                onChange={(e) => updateLine(id, { quantity: e.target.value })}
                                onKeyDown={(e) => {
                                  if (e.key === "ArrowUp") {
                                    e.preventDefault();
                                    step(1);
                                  } else if (e.key === "ArrowDown") {
                                    e.preventDefault();
                                    step(-1);
                                  } else if (e.key === "Enter") {
                                    e.preventDefault();
                                    scanRef.current?.focus();
                                  }
                                }}
                              />
                              <Button type="button" variant="outline" size="icon" className="size-8 shrink-0" aria-label="One more" tabIndex={-1} onClick={() => step(1)}>
                                <PlusIcon />
                              </Button>
                            </div>
                            <p className={`mt-1 text-xs ${qtyError ? "text-destructive" : "text-muted-foreground"}`}>
                              {qtyError ?? `${formatQty(stock)} ${line.product.unit} in stock`}
                            </p>
                          </div>
                          <div className="min-w-0 flex-1">
                            <MoneyInput
                              allowPercent
                              aria-label={`Discount on ${line.product.name}`}
                              aria-invalid={!!discountError}
                              placeholder="Discount: 0 or 5%"
                              className="h-8 text-right"
                              value={line.discount}
                              onValueChange={(v) => updateLine(id, { discount: v })}
                              onKeyDown={(e) => {
                                if (e.key === "Enter") {
                                  e.preventDefault();
                                  scanRef.current?.focus();
                                }
                              }}
                            />
                            {discountError ? (
                              <p className="mt-1 text-right text-xs text-destructive">{discountError}</p>
                            ) : (
                              line.discount.includes("%") && <p className="mt-1 text-right text-xs text-muted-foreground tabular-nums">−{formatAmount(p.discount)}</p>
                            )}
                          </div>
                        </div>
                        {(!line.product.sellable || preview.overLimit.has(index) || belowCost || showTax) && (
                          <div className="flex flex-wrap items-center gap-1">
                            {!line.product.sellable && <Badge variant="destructive">Can&apos;t be sold now: remove it</Badge>}
                            {preview.overLimit.has(index) && (
                              <Badge variant={canOverrideDiscount ? "secondary" : "destructive"}>
                                {canOverrideDiscount ? `Above ${maxDiscountPercent}% (manager)` : `Above the ${maxDiscountPercent}% limit`}
                              </Badge>
                            )}
                            {belowCost && <Badge variant="outline">Below cost</Badge>}
                            {showTax && (
                              <span className="text-xs text-muted-foreground">
                                Tax {t.taxRate.toString()}%{pricesIncludeTax ? " incl." : ""}
                              </span>
                            )}
                          </div>
                        )}
                      </li>
                    );
                  })}
                </ul>
              )}
            </CartSection>

            {/* ── 2. Customer ── */}
            <CartSection step={2} title="Customer" aside={<kbd className="rounded border px-1.5 text-[10px] text-muted-foreground">F4</kbd>}>
              <CustomerPanel
                inputRef={customerRef}
                customer={customer}
                onChange={(c) => {
                  setCustomer(c);
                  if (onAccount) chooseOnAccount(false);
                  setErrors({});
                }}
                account={account}
                currency={currency}
                walkInName={walkInName}
                walkInPhone={walkInPhone}
                onWalkIn={(name, phone) => {
                  setWalkInName(name);
                  setWalkInPhone(phone);
                }}
                canAdd={canAddCustomer}
                error={errors.customerId ?? errors.walkInName ?? errors.walkInPhone}
              />
            </CartSection>

            {lines.length > 0 && (
              <>
                {/* ── 3. Discount and totals ── */}
                <CartSection step={3} title="Discount & totals">
                  <div className="flex items-center justify-between gap-3">
                    <label htmlFor="bill-discount" className="text-sm">
                      Bill discount
                    </label>
                    <MoneyInput
                      allowPercent
                      id="bill-discount"
                      placeholder="0 or 5%"
                      aria-invalid={!!(preview.bill.error || errors.discountAmount)}
                      className="h-8 w-32 text-right"
                      value={billDiscount}
                      onValueChange={(v) => {
                        setBillDiscount(v);
                        setErrors({});
                      }}
                    />
                  </div>
                  {(preview.bill.error || errors.discountAmount || preview.problems.some((x) => x.kind === "bill_discount")) && (
                    <p className="text-right text-xs text-destructive">{preview.bill.error ?? errors.discountAmount ?? "More than the bill"}</p>
                  )}
                  <dl className="space-y-1 text-sm">
                    <Row label="Subtotal" value={formatAmount(preview.totals?.subtotal ?? 0)} />
                    {preview.totals && !preview.totals.discountTotal.isZero() && <Row label="Discounts" value={`−${formatAmount(preview.totals.discountTotal)}`} />}
                    {taxEnabled && preview.totals && !preview.totals.taxTotal.isZero() && (
                      <Row label={pricesIncludeTax ? "Tax included" : "Tax"} value={pricesIncludeTax ? formatAmount(preview.totals.taxTotal) : `+${formatAmount(preview.totals.taxTotal)}`} />
                    )}
                  </dl>
                </CartSection>

                {/* ── 4. Payment ── */}
                <CartSection step={4} title="Payment" aside={<kbd className="rounded border px-1.5 text-[10px] text-muted-foreground">F8 cash</kbd>}>
                  {paymentMethods.length === 0 && <p className="text-sm text-destructive">No active payment methods. Add one in Settings.</p>}
                  {paymentView.rows.map((r, i) => (
                    <div key={r.row.key} className="space-y-2 rounded-lg border p-3">
                      <div className="flex items-center gap-2">
                        <Select
                          value={r.row.methodId}
                          onValueChange={(v) => updatePayment(r.row.key, { methodId: v, tendered: methodById.get(v)?.kind === "CASH" ? r.row.tendered : "" })}
                        >
                          <SelectTrigger className="h-8 w-36" aria-label="Payment method">
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            {paymentMethods.map((m) => (
                              <SelectItem key={m.id} value={m.id}>
                                {m.name}
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                        <MoneyInput
                          aria-label="Amount paid this way"
                          className="h-8 flex-1 text-right"
                          aria-invalid={!!r.amountError}
                          value={r.row.auto ? (r.amount.isZero() ? "" : r.amount.toFixed(2)) : r.row.amount}
                          placeholder="0.00"
                          onValueChange={(v) => updatePayment(r.row.key, { amount: v, auto: false })}
                        />
                        {paymentView.rows.length > 1 && (
                          <Button type="button" variant="ghost" size="icon" className="size-8" aria-label="Remove this payment" onClick={() => removePayment(r.row.key)}>
                            <XIcon />
                          </Button>
                        )}
                      </div>
                      {r.amountError && <p className="text-xs text-destructive">{r.amountError}</p>}
                      {r.isCash ? (
                        <>
                          <div className="flex items-center gap-2">
                            <label htmlFor={`tendered-${r.row.key}`} className="w-36 text-sm text-muted-foreground">
                              Cash received
                            </label>
                            <MoneyInput
                              id={`tendered-${r.row.key}`}
                              ref={i === paymentView.rows.findIndex((x) => x.isCash) ? tenderRef : undefined}
                              placeholder={r.amount.gt(0) ? formatAmount(r.amount) : "0.00"}
                              className="h-8 flex-1 text-right"
                              aria-invalid={!!r.tenderedError}
                              value={r.row.tendered}
                              onValueChange={(v) => updatePayment(r.row.key, { tendered: v })}
                              onKeyDown={(e) => {
                                if (e.key === "Enter") {
                                  e.preventDefault();
                                  void complete();
                                }
                              }}
                            />
                          </div>
                          {r.tenderedError && <p className="text-right text-xs text-destructive">{r.tenderedError}</p>}
                          {r.amount.gt(0) && (
                            <div className="flex flex-wrap justify-end gap-1">
                              <Button type="button" variant="outline" size="sm" className="h-7" onClick={() => updatePayment(r.row.key, { tendered: r.amount.toFixed(2) })}>
                                Exact
                              </Button>
                              {tenderSuggestions(r.amount).map((s) => (
                                <Button key={s.toString()} type="button" variant="outline" size="sm" className="h-7 tabular-nums" onClick={() => updatePayment(r.row.key, { tendered: s.toFixed(2) })}>
                                  {formatAmount(s)}
                                </Button>
                              ))}
                            </div>
                          )}
                        </>
                      ) : (
                        <Input
                          aria-label="Reference (optional)"
                          placeholder="Approval code / reference (optional)"
                          maxLength={100}
                          className="h-8"
                          value={r.row.reference}
                          onChange={(e) => updatePayment(r.row.key, { reference: e.target.value })}
                        />
                      )}
                    </div>
                  ))}
                  {paymentView.rows.length < 5 && paymentMethods.length > 0 && grandTotal.gt(0) && (
                    <Button type="button" variant="outline" size="sm" onClick={addPayment}>
                      <PlusIcon /> Split payment
                    </Button>
                  )}

                  {customer && grandTotal.gt(0) && (
                    <div className="space-y-2 rounded-lg border border-dashed p-3">
                      <label className="flex items-center gap-2 text-sm font-medium">
                        <input type="checkbox" className="size-4 accent-primary" checked={onAccount} onChange={(e) => chooseOnAccount(e.target.checked)} />
                        Put the rest on {customer.name}&apos;s account
                      </label>
                      {onAccount && (
                        <>
                          <div className="flex items-baseline justify-between text-sm">
                            <span className="text-muted-foreground">On account</span>
                            <span className="text-lg font-semibold tabular-nums">{formatAmount(creditAmount)}</span>
                          </div>
                          {account && creditAmount.gt(0) && (
                            <p className="text-xs text-muted-foreground">
                              Due {formatDateOnly(account.dueDateIfSoldToday)} ({account.creditDays} days) · balance after this sale{" "}
                              {formatAmount(dec(account.balance).plus(creditAmount))}
                            </p>
                          )}
                          {credit.problems.map((p) => (
                            <p key={p.code} className={`text-xs ${credit.blocked ? "text-destructive" : "text-amber-700 dark:text-amber-400"}`}>
                              {p.code === "NO_CREDIT_ACCOUNT"
                                ? `${customer.name} has no credit account. Set a credit limit on the customer first.`
                                : p.code === "CREDIT_LIMIT_EXCEEDED"
                                  ? `${formatAmount(p.over)} over the credit limit of ${formatAmount(p.limit)}.`
                                  : `${formatAmount(p.overdue)} is overdue: credit is on hold.`}
                              {p.overridable && (canOverrideCredit ? " You can allow it with a reason." : " A manager must allow it.")}
                            </p>
                          ))}
                          {credit.needsReason && (
                            <div>
                              <Input
                                aria-label="Reason for allowing this credit"
                                placeholder="Reason for allowing this credit"
                                maxLength={200}
                                className="h-8"
                                aria-invalid={!!errors.creditOverrideReason || !overrideReason.trim()}
                                value={overrideReason}
                                onChange={(e) => setOverrideReason(e.target.value)}
                              />
                              {errors.creditOverrideReason && <p className="mt-1 text-xs text-destructive">{errors.creditOverrideReason}</p>}
                            </div>
                          )}
                        </>
                      )}
                    </div>
                  )}

                  <Input aria-label="Note on the invoice (optional)" placeholder="Note on the invoice (optional)" maxLength={500} value={notes} onChange={(e) => setNotes(e.target.value)} />
                </CartSection>
              </>
            )}
          </div>

          {/* ── Footer: always in view ── */}
          <SheetFooter className="mt-0 gap-3 border-t bg-muted/30 px-5 py-4">
            <div className="flex items-baseline justify-between">
              <span className="font-medium">Total</span>
              <span className="text-3xl font-semibold tabular-nums">
                <span className="mr-1 text-base font-normal text-muted-foreground">{currency}</span>
                {formatAmount(grandTotal)}
              </span>
            </div>
            {paymentView.change.gt(0) && (
              <div className="flex items-baseline justify-between rounded-lg bg-emerald-50 px-3 py-2 text-emerald-900 dark:bg-emerald-950 dark:text-emerald-100">
                <span className="font-medium">Change</span>
                <span className="text-2xl font-semibold tabular-nums">{formatAmount(paymentView.change)}</span>
              </div>
            )}
            {!paymentView.remaining.isZero() && lines.length > 0 && !(sellingOnAccount && paymentView.remaining.gt(0)) && (
              <p className="text-right text-sm font-medium text-destructive tabular-nums">
                {paymentView.remaining.gt(0) ? `Still to pay ${formatAmount(paymentView.remaining)}` : `Payments are ${formatAmount(paymentView.remaining.negated())} more than the bill`}
              </p>
            )}
            <Button type="button" size="lg" className="h-12 w-full text-base" disabled={!lines.length || pending} onClick={() => void complete()}>
              {pending ? <Spinner /> : <CheckCircle2Icon />}
              Complete sale
              <kbd className="ml-auto rounded border bg-primary-foreground/15 px-1.5 text-xs">F9</kbd>
            </Button>
          </SheetFooter>
        </SheetContent>
      </Sheet>

      <SaleDoneDialog
        done={done}
        currency={currency}
        onClose={() => {
          setDone(null);
          setTimeout(() => searchRef.current?.focus(), 0);
        }}
      />
      <ConfirmDialog
        open={confirmClear}
        onOpenChange={setConfirmClear}
        title="Clear this sale?"
        description="All products, the customer and the payments are removed. Nothing has been recorded yet."
        confirmLabel="Clear sale"
        onConfirm={async () => {
          resetSale();
          setCartOpen(false);
        }}
      />
    </>
  );
}

/** One numbered part of the sale panel. */
function CartSection({ step, title, aside, children }: { step: number; title: string; aside?: React.ReactNode; children: React.ReactNode }) {
  const id = `pos-cart-section-${step}`;
  return (
    <section aria-labelledby={id} className="space-y-3 border-b px-5 py-4 last:border-b-0">
      <div className="flex items-center gap-2">
        <span className="flex size-5 items-center justify-center rounded-full bg-primary text-[11px] font-semibold text-primary-foreground" aria-hidden>
          {step}
        </span>
        <h3 id={id} className="text-sm font-semibold">
          {title}
        </h3>
        {aside && <div className="ml-auto">{aside}</div>}
      </div>
      {children}
    </section>
  );
}

function SalesHistoryButton() {
  return (
    <Button variant="outline" asChild>
      <Link href="/sales">
        <HistoryIcon /> Sales history
      </Link>
    </Button>
  );
}

/** Opens the sale panel; shows how many products are on the sale and its total. */
function CartButton({
  ref,
  count,
  total,
  currency,
  onClick,
  floating,
}: {
  ref?: React.Ref<HTMLButtonElement>;
  count: number;
  total: Decimal;
  currency: string;
  onClick: () => void;
  floating?: boolean;
}) {
  return (
    <Button
      ref={ref}
      type="button"
      variant={count ? "default" : "outline"}
      size={floating ? "lg" : "default"}
      className={cn("relative tabular-nums", floating && "h-12 rounded-full px-5 text-base shadow-lg")}
      aria-label={count ? `Open the sale: ${count} ${count === 1 ? "product" : "products"}, total ${currency} ${formatAmount(total)}` : "Open the sale (empty)"}
      onClick={onClick}
    >
      <ShoppingCartIcon aria-hidden />
      Cart
      {count > 0 && (
        <span className="border-l border-primary-foreground/30 pl-2" aria-hidden>
          {currency} {formatAmount(total)}
        </span>
      )}
      <span
        // A new key replays the pop-in, so each added product is noticed.
        key={count}
        aria-hidden
        className={cn(
          "absolute -top-2 -right-2 flex h-5 min-w-5 items-center justify-center rounded-full px-1 text-[11px] font-semibold ring-2 ring-background",
          count ? "animate-in bg-destructive text-white zoom-in-50" : "bg-muted text-muted-foreground",
        )}
      >
        {count}
      </span>
    </Button>
  );
}

/**
 * A code box inside the sale panel: scan or type a barcode, SKU or part number and press Enter.
 * Without it a scan with the panel open would land in whatever field has focus (a quantity box).
 */
function ScanToAdd({ inputRef, onAdd }: { inputRef: React.RefObject<HTMLInputElement | null>; onAdd: (row: SaleLookupRow) => void }) {
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);

  async function lookUp() {
    const q = code.trim();
    if (!q || busy) return;
    setBusy(true);
    try {
      const rows = await api<SaleLookupRow[]>(`/api/sales/lookup?q=${encodeURIComponent(q)}`);
      const exact = rows.filter((r) => r.exact);
      const pick = exact.length === 1 ? exact[0] : rows.length === 1 ? rows[0] : null;
      if (pick) {
        onAdd(pick);
        setCode("");
      } else {
        toast.error(rows.length ? `"${q}" matches ${rows.length} products: close the panel and pick one from the grid.` : `No product found for "${q}".`);
      }
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setBusy(false);
      inputRef.current?.focus();
    }
  }

  return (
    <div className="relative">
      <ScanBarcodeIcon className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
      <Input
        ref={inputRef}
        aria-label="Scan or type a code to add"
        autoComplete="off"
        placeholder="Scan or type a barcode, SKU or part number, then Enter"
        className="h-9 pr-9 pl-8"
        value={code}
        onChange={(e) => setCode(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter" && !e.ctrlKey && !e.metaKey) {
            e.preventDefault();
            void lookUp();
          }
        }}
      />
      {busy && <Spinner className="absolute top-1/2 right-2.5 -translate-y-1/2 text-muted-foreground" />}
    </div>
  );
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex justify-between gap-4">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="tabular-nums">{value}</dd>
    </div>
  );
}

// ── Customer ─────────────────────────────────────────────────────────────

type CustomerRow = { id: string; code: string; name: string; phone: string | null };

function CustomerPanel({
  inputRef,
  customer,
  onChange,
  walkInName,
  walkInPhone,
  onWalkIn,
  canAdd,
  error,
  account,
  currency,
}: {
  inputRef: React.RefObject<HTMLInputElement | null>;
  customer: Customer | null;
  onChange: (c: Customer | null) => void;
  /** The chosen customer's balance and credit (null while loading or without access). */
  account: Account | null;
  currency: string;
  walkInName: string;
  walkInPhone: string;
  onWalkIn: (name: string, phone: string) => void;
  canAdd: boolean;
  error?: string;
}) {
  const [q, setQ] = useState("");
  const [rows, setRows] = useState<CustomerRow[]>([]);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const [loading, setLoading] = useState(false);
  const [adding, setAdding] = useState(false);
  const [showWalkIn, setShowWalkIn] = useState(false);

  useEffect(() => {
    const term = q.trim();
    if (!term) return;
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      setLoading(true);
      try {
        const result = await api<{ rows: CustomerRow[] }>(`/api/customers?q=${encodeURIComponent(term)}&status=active&pageSize=8`, { signal: controller.signal });
        setRows(result.rows);
        setActive(0);
        setOpen(true);
      } catch (e) {
        if (!controller.signal.aborted) toast.error(errorMessage(e));
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    }, 250);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [q]);

  function choose(c: CustomerRow) {
    onChange({ id: c.id, code: c.code, name: c.name, phone: c.phone });
    onWalkIn("", "");
    setQ("");
    setRows([]);
    setOpen(false);
  }

  return (
    <div className="space-y-3">
      {customer ? (
        <div className="flex items-start justify-between gap-3">
          <div className="flex min-w-0 items-start gap-2">
            <UserIcon className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden />
            <div className="min-w-0">
              <p className="truncate font-medium">{customer.name}</p>
              <p className="text-xs text-muted-foreground">
                <span className="font-mono">{customer.code}</span>
                {customer.phone && ` · ${customer.phone}`}
              </p>
            </div>
          </div>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => {
              onChange(null);
              setTimeout(() => inputRef.current?.focus(), 0);
            }}
          >
            Change
          </Button>
        </div>
      ) : null}
      {customer && account && (
        <dl className="grid grid-cols-2 gap-x-3 gap-y-1 rounded-md bg-muted/50 px-3 py-2 text-xs">
          <dt className="text-muted-foreground">Owes</dt>
          <dd className="text-right font-medium tabular-nums">
            {currency} {formatAmount(account.balance)}
          </dd>
          <dt className="text-muted-foreground">Credit available</dt>
          <dd className="text-right tabular-nums">{account.available === null ? "No credit" : formatAmount(account.available)}</dd>
          {dec(account.overdueAmount).gt(0) && (
            <>
              <dt className="text-destructive">Overdue</dt>
              <dd className="text-right font-medium text-destructive tabular-nums">
                {formatAmount(account.overdueAmount)}
                {account.onHold && " · on hold"}
              </dd>
            </>
          )}
        </dl>
      )}
      {!customer && (
        <>
          <div className="flex items-center gap-2">
            <div className="relative flex-1">
              <Input
                ref={inputRef}
                role="combobox"
                aria-expanded={open && rows.length > 0}
                aria-label="Customer"
                autoComplete="off"
                placeholder="Walk-in customer · search name or phone (F4)"
                className="h-9"
                value={q}
                onChange={(e) => {
                  setQ(e.target.value);
                  if (!e.target.value.trim()) setOpen(false);
                }}
                onKeyDown={(e) => {
                  if (e.key === "ArrowDown") {
                    e.preventDefault();
                    setActive((i) => Math.min(i + 1, rows.length - 1));
                  } else if (e.key === "ArrowUp") {
                    e.preventDefault();
                    setActive((i) => Math.max(i - 1, 0));
                  } else if (e.key === "Enter" && !e.ctrlKey && !e.metaKey) {
                    e.preventDefault();
                    if (open && rows[active]) choose(rows[active]);
                  } else if (e.key === "Escape") {
                    setOpen(false);
                  }
                }}
                onBlur={() => setTimeout(() => setOpen(false), 150)}
              />
              {loading && <Spinner className="absolute top-1/2 right-2.5 -translate-y-1/2 text-muted-foreground" />}
              {open && q.trim() && !loading && (
                <ul role="listbox" className="absolute z-30 mt-1 max-h-72 w-full overflow-auto rounded-md border bg-popover p-1 text-sm shadow-lg">
                  {rows.length === 0 ? (
                    <li className="px-3 py-2 text-muted-foreground">No active customer found.</li>
                  ) : (
                    rows.map((c, i) => (
                      <li
                        key={c.id}
                        role="option"
                        aria-selected={i === active}
                        className={`cursor-pointer rounded-sm px-3 py-2 ${i === active ? "bg-accent text-accent-foreground" : ""}`}
                        onMouseEnter={() => setActive(i)}
                        onMouseDown={(e) => e.preventDefault()}
                        onClick={() => choose(c)}
                      >
                        <span className="block truncate font-medium">{c.name}</span>
                        <span className="block text-xs text-muted-foreground">
                          <span className="font-mono">{c.code}</span>
                          {c.phone && ` · ${c.phone}`}
                        </span>
                      </li>
                    ))
                  )}
                </ul>
              )}
            </div>
            {canAdd && (
              <Button type="button" variant="outline" size="icon" className="size-9" aria-label="Add a new customer" title="Add a new customer" onClick={() => setAdding(true)}>
                <UserPlusIcon />
              </Button>
            )}
          </div>
          {showWalkIn || walkInName || walkInPhone ? (
            <div className="grid grid-cols-2 gap-2">
              <Input aria-label="Walk-in name (optional)" placeholder="Name (optional)" maxLength={100} className="h-8" value={walkInName} onChange={(e) => onWalkIn(e.target.value, walkInPhone)} />
              <Input aria-label="Walk-in phone (optional)" placeholder="Phone (optional)" type="tel" className="h-8" value={walkInPhone} onChange={(e) => onWalkIn(walkInName, e.target.value)} />
            </div>
          ) : (
            <button type="button" className="text-xs text-muted-foreground underline-offset-2 hover:underline" onClick={() => setShowWalkIn(true)}>
              Add a name or phone for the receipt
            </button>
          )}
        </>
      )}
      {error && <p className="text-sm text-destructive">{error}</p>}
      {canAdd && (
        <CustomerDialog
          customer={null}
          open={adding}
          onOpenChange={setAdding}
          initialName={q.trim() && !/\d/.test(q) ? q.trim() : undefined}
          onCreated={(c) => {
            onChange(c);
            onWalkIn("", "");
            setQ("");
          }}
        />
      )}
    </div>
  );
}

// ── After the sale ─────────────────────────────────────────────────────────

function SaleDoneDialog({ done, currency, onClose }: { done: Done | null; currency: string; onClose: () => void }) {
  const printReceipt = (id: string) => window.open(`/sales/${id}/receipt?autoprint=1`, "_blank", "noopener");
  return (
    <Dialog open={done !== null} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-md">
        {done && (
          <>
            <DialogHeader>
              <DialogTitle className="flex items-center gap-2">
                <CheckCircle2Icon className="size-5 text-emerald-600" aria-hidden />
                {done.replayed ? "This sale was already completed" : "Sale completed"}
              </DialogTitle>
              <DialogDescription>
                Invoice <span className="font-mono font-medium text-foreground">{done.invoiceNumber}</span> · {currency} {formatAmount(done.grandTotal)}
              </DialogDescription>
            </DialogHeader>
            {dec(done.changeAmount).gt(0) && (
              <div className="rounded-lg bg-emerald-50 p-4 text-center text-emerald-900 dark:bg-emerald-950 dark:text-emerald-100">
                <p className="text-sm">Give change</p>
                <p className="text-4xl font-semibold tabular-nums">
                  {currency} {formatAmount(done.changeAmount)}
                </p>
              </div>
            )}
            {dec(done.onAccount).gt(0) && (
              <div className="rounded-lg bg-amber-50 p-4 text-amber-950 dark:bg-amber-950 dark:text-amber-100">
                <p className="text-sm">Put on the customer&apos;s account</p>
                <p className="text-3xl font-semibold tabular-nums">
                  {currency} {formatAmount(done.onAccount)}
                </p>
                {done.dueDate && <p className="text-sm">Due by {formatDateOnly(done.dueDate)}</p>}
                <p className="mt-2 text-xs">Print the receipt and have the customer sign it for the goods taken on credit.</p>
              </div>
            )}
            <div className="grid grid-cols-2 gap-2">
              <Button type="button" variant="outline" onClick={() => printReceipt(done.id)}>
                <PrinterIcon /> Receipt
              </Button>
              <Button type="button" variant="outline" asChild>
                <a href={`/sales/${done.id}/invoice`} target="_blank" rel="noopener">
                  <FileTextIcon /> A4 invoice
                </a>
              </Button>
            </div>
            <DialogFooter className="sm:justify-between">
              <Button type="button" variant="ghost" asChild>
                <Link href={`/sales/${done.id}`}>View sale</Link>
              </Button>
              <Button type="button" autoFocus onClick={onClose}>
                New sale <kbd className="ml-1 rounded border bg-primary-foreground/15 px-1.5 text-xs">Enter</kbd>
              </Button>
            </DialogFooter>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
