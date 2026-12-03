import "dotenv/config";

// Point the app's Prisma client at the test database before any app module is imported.
process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;

// Integration tests assert that audit rows are written, whatever the developer's .env says.
process.env.AUDIT_LOG_ENABLED = "true";
