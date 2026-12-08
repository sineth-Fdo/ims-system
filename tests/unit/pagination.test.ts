import { describe, expect, it } from "vitest";
import { keepPageInRange, pageCount, pageHref, pageWindow } from "@/lib/pagination";
import { paginationQuery } from "@/lib/validations/common";
import { saleListQuery } from "@/lib/validations/sales";

describe("pagination", () => {
  it("counts pages (an empty list still has page 1)", () => {
    expect(pageCount(0, 20)).toBe(1);
    expect(pageCount(20, 20)).toBe(1);
    expect(pageCount(21, 20)).toBe(2);
    expect(pageCount(312, 50)).toBe(7);
  });

  it("builds page links that keep every other filter", () => {
    expect(pageHref("/sales", { q: "brake pad", status: "COMPLETED", page: "4" }, 2)).toBe("/sales?q=brake+pad&status=COMPLETED&page=2");
    expect(pageHref("/sales", { q: "x", page: "4" }, 1)).toBe("/sales?q=x");
    expect(pageHref("/sales", {}, 1)).toBe("/sales");
    expect(pageHref("/products", { tag: ["a", "b"], empty: undefined }, 3)).toBe("/products?tag=a&tag=b&page=3");
  });

  it("shows the first, last and nearby page numbers with gaps", () => {
    expect(pageWindow(1, 1)).toEqual([1]);
    expect(pageWindow(1, 5)).toEqual([1, 2, null, 5]);
    expect(pageWindow(3, 5)).toEqual([1, 2, 3, 4, 5]);
    expect(pageWindow(10, 20)).toEqual([1, null, 9, 10, 11, null, 20]);
    expect(pageWindow(20, 20)).toEqual([1, null, 19, 20]);
    expect(pageWindow(4, 20)).toEqual([1, 2, 3, 4, 5, null, 20]); // a one-page gap shows the page, not "…"
  });

  it("sends a page past the end to the last page, keeping the filters", () => {
    expect(() => keepPageInRange("/sales", { q: "x" }, { page: 3, pageSize: 20, total: 41 })).not.toThrow();
    expect(() => keepPageInRange("/sales", { q: "x" }, { page: 1, pageSize: 20, total: 0 })).not.toThrow();
    let target = "";
    try {
      keepPageInRange("/sales", { q: "x", page: "9" }, { page: 9, pageSize: 20, total: 41 });
    } catch (e) {
      target = String((e as { digest?: string }).digest);
    }
    expect(target).toContain("/sales?q=x&page=3");
    try {
      keepPageInRange("/sales", { q: "x", page: "2" }, { page: 2, pageSize: 20, total: 0 });
    } catch (e) {
      target = String((e as { digest?: string }).digest);
    }
    expect(target).toContain(";/sales?q=x;");
  });

  it("a bad page or page size falls back to the default without losing the other filters", () => {
    expect(paginationQuery.parse({ page: "abc", pageSize: "100000", q: "brake" })).toEqual({ page: 1, pageSize: 20, q: "brake" });
    expect(paginationQuery.parse({ page: "0", pageSize: "2" })).toMatchObject({ page: 1, pageSize: 20 });
    expect(paginationQuery.parse({ page: "3", pageSize: "50" })).toMatchObject({ page: 3, pageSize: 50 });
    const sales = saleListQuery.safeParse({ page: "-1", status: "COMPLETED" });
    expect(sales.success).toBe(true);
    expect(sales.data).toMatchObject({ page: 1, status: "COMPLETED" });
  });
});
