import { randomUUID } from "node:crypto";
import { beforeAll, describe, expect, it } from "vitest";
import { prisma } from "@/lib/prisma";
import { customerInputSchema, partyListQuery } from "@/lib/validations/parties";
import { userListQuery } from "@/lib/validations/users";
import { createCustomer, listCustomers } from "@/services/customer.service";
import { listUsers } from "@/services/user.service";
import { newContext, roleId, uniq } from "./helpers";

type Ctx = Awaited<ReturnType<typeof newContext>>;
let owner: Ctx;

/** Every page of a list, one after the other, as the page links would fetch them. */
type PageFetch = (page: number) => Promise<{ rows: { id: string }[]; total: number; pageSize: number }>;

async function allPages(fetch: PageFetch) {
  const first = await fetch(1);
  const ids = first.rows.map((r) => r.id);
  const pages = Math.ceil(first.total / first.pageSize);
  for (let p = 2; p <= pages; p++) ids.push(...(await fetch(p)).rows.map((r) => r.id));
  return { ids, total: first.total };
}

beforeAll(async () => {
  owner = await newContext("owner");
});

describe("pagination", () => {
  it("pages through rows with the same name: every row exactly once, in a stable order", async () => {
    const name = `Kamal Perera ${uniq()}`;
    const role = await roleId("cashier");
    await prisma.userProfile.createMany({
      data: Array.from({ length: 13 }, () => ({ id: randomUUID(), email: `same-${uniq()}@test.local`, fullName: name, roleId: role })),
    });
    for (let i = 0; i < 13; i++) await createCustomer(owner, customerInputSchema.parse({ name }));

    const lists: PageFetch[] = [
      (page: number) => listUsers(owner.user, userListQuery.parse({ q: name, page: String(page), pageSize: "5" })),
      (page: number) => listCustomers(owner.user, partyListQuery.parse({ q: name, page: String(page), pageSize: "5" })),
    ];
    for (const list of lists) {
      const { ids, total } = await allPages(list);
      expect(total).toBe(13);
      expect(ids).toHaveLength(13);
      expect(new Set(ids).size).toBe(13);
      expect((await allPages(list)).ids).toEqual(ids); // same order every time
    }
  });

  it("a page past the end is empty with the real total (the page redirects to the last page)", async () => {
    const result = await listCustomers(owner.user, partyListQuery.parse({ q: "no-such-customer-zzz", page: "4" }));
    expect(result).toMatchObject({ rows: [], total: 0, page: 4 });
  });
});
