import { NextRequest } from "next/server";
import { describe, expect, it } from "vitest";
import { GET } from "@/app/api/health/route";

describe("GET /api/health", () => {
  it("answers ok with no sensitive details when the database is reachable", async () => {
    const res = await GET(new NextRequest("http://shop.local/api/health"), { params: Promise.resolve({}) });
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(res.headers.get("x-request-id")).toBeTruthy();
    const body = (await res.json()) as { data: Record<string, unknown> };
    expect(body.data).toMatchObject({ status: "ok", database: "ok" });
    expect(Object.keys(body.data).sort()).toEqual(["database", "latencyMs", "status"]);
  });
});
