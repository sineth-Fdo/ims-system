import { describe, expect, it } from "vitest";
import { categorySlug, normalizeName, normalizePartNumber, normalizePhone, searchTokens } from "@/lib/catalog/normalize";
import { vehicleLabel, yearRange } from "@/lib/catalog/format";
import { productInputSchema } from "@/lib/validations/catalog";
import { vehicleInputSchema } from "@/lib/validations/vehicles";
import { customerInputSchema } from "@/lib/validations/parties";
import { IMAGE_INPUT_ACCEPT, publicImageUrl, sourceImageType } from "@/lib/storage/constants";

describe("part number normalization", () => {
  it.each([
    ["90915-YZZE1", "90915YZZE1"],
    ["90915 yzze1", "90915YZZE1"],
    ["  04465.33450 ", "0446533450"],
    ["BKR6E/11", "BKR6E11"],
    ["---", ""],
  ])("%s → %s", (input, expected) => {
    expect(normalizePartNumber(input)).toBe(expected);
  });
});

describe("names, slugs, phones and search words", () => {
  it("treats names differing only in case and spacing as the same", () => {
    expect(normalizeName("  DENSO   Corp ")).toBe(normalizeName("denso corp"));
  });
  it("builds two-level category slugs without stray slashes", () => {
    expect(categorySlug("Brake Pads")).toBe("brake-pads");
    expect(categorySlug("Pads / Shoes", "brakes")).toBe("brakes/pads-shoes");
  });
  it("stores phone numbers without spaces, brackets or dashes", () => {
    expect(normalizePhone("(011) 234-5678")).toBe("0112345678");
    expect(normalizePhone("+94 77 123 4567")).toBe("+94771234567");
    expect(normalizePhone(null)).toBeNull();
  });
  it("splits a search into at most 6 words", () => {
    expect(searchTokens("  brak   pad ")).toEqual(["brak", "pad"]);
    expect(searchTokens("a b c d e f g h")).toHaveLength(6);
    expect(searchTokens("")).toEqual([]);
  });
});

describe("product form rules", () => {
  const base = { name: "Oil filter", unit: "pcs", sellingPrice: "1250", reorderLevel: "5" };

  it("treats a blank SKU as 'generate one' and upper-cases typed SKUs", () => {
    expect(productInputSchema.parse({ ...base, sku: "" }).sku).toBeNull();
    expect(productInputSchema.parse({ ...base, sku: " of-123 " }).sku).toBe("OF-123");
    expect(productInputSchema.safeParse({ ...base, sku: "has space" }).success).toBe(false);
  });

  it("keeps money as exact strings and rejects more than 2 decimals or negatives", () => {
    expect(productInputSchema.parse({ ...base, sellingPrice: "1250.50" }).sellingPrice).toBe("1250.50");
    expect(productInputSchema.safeParse({ ...base, sellingPrice: "12.345" }).success).toBe(false);
    expect(productInputSchema.safeParse({ ...base, sellingPrice: "-1" }).success).toBe(false);
    expect(productInputSchema.parse({ ...base, purchasePrice: "" }).purchasePrice).toBeNull();
  });

  it("requires a part number to contain letters or digits", () => {
    expect(productInputSchema.safeParse({ ...base, manufacturerPartNumber: "--" }).success).toBe(false);
    expect(productInputSchema.parse({ ...base, manufacturerPartNumber: "" }).manufacturerPartNumber).toBeNull();
  });

  it("maps 'none' selections to null", () => {
    expect(productInputSchema.parse({ ...base, brandId: "none", categoryId: "" })).toMatchObject({ brandId: null, categoryId: null });
  });
});

describe("vehicle form rules", () => {
  const modelId = "6f1c1f9e-6a0b-4c1e-9d4a-2d9a2b1c3e4f";
  it("accepts an empty end year (still produced) and rejects reversed ranges", () => {
    expect(vehicleInputSchema.parse({ modelId, yearFrom: "2012", yearTo: "" })).toMatchObject({ yearFrom: 2012, yearTo: null });
    expect(vehicleInputSchema.safeParse({ modelId, yearFrom: 2012, yearTo: 2010 }).success).toBe(false);
    expect(vehicleInputSchema.safeParse({ modelId, yearFrom: 1850 }).success).toBe(false);
  });
});

describe("customer form rules", () => {
  it("blank credit limit means no credit", () => {
    expect(customerInputSchema.parse({ name: "Walk-in regular", creditLimit: "" }).creditLimit).toBeNull();
  });
});

describe("display helpers", () => {
  it("formats year ranges and vehicle labels", () => {
    expect(yearRange(2012, null)).toBe("2012–present");
    expect(yearRange(2012, 2012)).toBe("2012");
    expect(
      vehicleLabel({ model: { name: "Axio", make: { name: "Toyota" } }, chassisCode: "NZE161", yearFrom: 2012, yearTo: 2017, engine: { code: "1NZ-FE" } }),
    ).toBe("Toyota Axio NZE161 (2012–2017) · 1NZ-FE");
  });
  it("builds public image URLs with each path segment encoded", () => {
    expect(publicImageUrl("products/a b/x.webp")).toMatch(/\/storage\/v1\/object\/public\/public-images\/products\/a%20b\/x\.webp$/);
  });
});

describe("picked image types", () => {
  it.each([
    ["photo.jpg", "image/jpeg", "image/jpeg"],
    ["photo.jpeg", "image/jpeg", "image/jpeg"],
    ["photo.JPG", "image/pjpeg", "image/jpeg"],
    ["photo.jpg", "image/jpg", "image/jpeg"],
    ["logo.png", "image/png", "image/png"],
    ["logo.png", "image/x-png", "image/png"],
    ["pic.webp", "image/webp", "image/webp"],
    ["PIC.WEBP", "IMAGE/WEBP", "image/webp"],
  ])("accepts %s labelled %s", (name, type, expected) => {
    expect(sourceImageType(name, type)).toBe(expected);
  });

  it.each([
    ["photo.JPEG", "image/jpeg"],
    ["logo.PNG", "image/png"],
    ["pic.webp", "image/webp"],
  ])("falls back to the extension when the browser gives no type (%s)", (name, expected) => {
    expect(sourceImageType(name, "")).toBe(expected);
  });

  it.each([
    ["icon.svg", "image/svg+xml"],
    ["anim.gif", "image/gif"],
    ["scan.heic", "image/heic"],
    ["doc.pdf", "application/pdf"],
    ["page.html", "text/html"],
    // A real label wins over a misleading extension.
    ["fake.png", "text/html"],
    ["noextension", ""],
    ["archive.png.exe", ""],
  ])("rejects %s labelled %s", (name, type) => {
    expect(sourceImageType(name, type)).toBeNull();
  });

  it("lets file pickers match by type and by extension", () => {
    expect(IMAGE_INPUT_ACCEPT.split(",")).toEqual(
      expect.arrayContaining(["image/jpeg", "image/png", "image/webp", ".jpg", ".jpeg", ".png", ".webp"]),
    );
  });
});
