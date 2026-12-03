/**
 * Creates a fresh test database, applies all migrations (exactly as production would with
 * `prisma migrate deploy`) and loads reference data. Runs once per `vitest` invocation.
 */
import "dotenv/config";
import { execSync } from "node:child_process";
import { Client } from "pg";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "../../src/generated/prisma/client";
import { seedReferenceData } from "../../prisma/seed-data";

export default async function setup() {
  const testUrl = process.env.TEST_DATABASE_URL;
  if (!testUrl) throw new Error("TEST_DATABASE_URL is not set (see .env.example)");
  const url = new URL(testUrl);
  const dbName = url.pathname.slice(1);
  // Safety: never recreate a database that isn't clearly a test database.
  if (!/_test$/.test(dbName)) throw new Error(`Refusing to recreate "${dbName}": test database names must end with _test`);

  const adminUrl = new URL(testUrl);
  adminUrl.pathname = "/postgres";
  const admin = new Client({ connectionString: adminUrl.toString() });
  await admin.connect();
  await admin.query(`DROP DATABASE IF EXISTS "${dbName}" WITH (FORCE)`);
  await admin.query(`CREATE DATABASE "${dbName}"`);
  await admin.end();

  execSync("npx prisma migrate deploy", {
    env: { ...process.env, DIRECT_URL: testUrl, DATABASE_URL: testUrl },
    stdio: "pipe",
  });

  const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: testUrl }) });
  await seedReferenceData(prisma);
  await prisma.$disconnect();
}
