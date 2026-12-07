import { describe, expect, it } from "vitest";
import { ForbiddenError } from "@/lib/errors";
import { customerInputSchema, supplierInputSchema } from "@/lib/validations/parties";
import { createCustomer, listCustomers, updateCustomer } from "@/services/customer.service";
import { createSupplier, listSuppliers } from "@/services/supplier.service";
import { newContext, uniq } from "./helpers";

const supplier = (name: string) => supplierInputSchema.parse({ name, phone: "011 234-5678", paymentTermsDays: "30" });
const customer = (name: string, phone: string | null = null) => customerInputSchema.parse({ name, phone, creditLimit: "50000", creditDays: 30 });

describe("suppliers", () => {
  it("generates sequential codes and stores phone numbers without spaces or dashes", async () => {
    const owner = await newContext("owner");
    const a = await createSupplier(owner, supplier(`Lanka Auto ${uniq()}`));
    const b = await createSupplier(owner, supplier(`Colombo Parts ${uniq()}`));
    expect(a.code).toMatch(/^SUP-\d{4,}$/);
    expect(Number(b.code.slice(4))).toBe(Number(a.code.slice(4)) + 1);
    expect(a.phone).toBe("0112345678");
    expect(a.paymentTermsDays).toBe(30);
  });

  it("a stock manager can view suppliers but not edit them; a cashier can't see them", async () => {
    const stockManager = await newContext("stock_manager");
    const cashier = await newContext("cashier");
    await expect(listSuppliers(stockManager.user, { page: 1, pageSize: 5 })).resolves.toBeTruthy();
    await expect(createSupplier(stockManager, supplier("Nope"))).rejects.toBeInstanceOf(ForbiddenError);
    await expect(listSuppliers(cashier.user, { page: 1, pageSize: 5 })).rejects.toBeInstanceOf(ForbiddenError);
  });
});

describe("customers", () => {
  it("warns before a second customer gets the same phone number, and allows it once confirmed", async () => {
    const cashier = await newContext("cashier"); // cashiers can manage customers
    const phone = `07${String(Date.now()).slice(-8)}`;
    const first = await createCustomer(cashier, customer(`Nimal ${uniq()}`, phone));
    const warning = await createCustomer(cashier, customer(`Kamala ${uniq()}`, phone)).catch((e) => e);
    expect(warning.code).toBe("PHONE_IN_USE");
    expect(warning.details.matches[0].id).toBe(first.id);
    const second = await createCustomer(cashier, { ...customer(`Kamala ${uniq()}`, phone), confirmDuplicatePhone: true });
    expect(second.code).not.toBe(first.code);

    // Editing other fields doesn't repeat the warning.
    await expect(updateCustomer(cashier, second.id, { ...customer("Kamala P", phone) })).resolves.toBeTruthy();
  });

  it("stores the credit limit as an exact decimal and finds customers by phone digits", async () => {
    const owner = await newContext("owner");
    const phone = `077${String(Date.now()).slice(-7)}`;
    const c = await createCustomer(owner, { ...customer(`Sunil ${uniq()}`, phone), creditLimit: "12345.67" });
    expect(c.creditLimit?.toString()).toBe("12345.67");
    const byDigits = await listCustomers(owner.user, { page: 1, pageSize: 5, q: phone });
    expect(byDigits.rows.map((r) => r.id)).toContain(c.id);
  });
});
