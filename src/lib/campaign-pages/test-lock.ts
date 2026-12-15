import { prisma } from "../db";

// Test files run in parallel and share the Campaign Pages switch and plan rows,
// so the database tests take turns under one Postgres lock.
export async function withCampaignTestLock<T>(fn: () => Promise<T>): Promise<T> {
  let result: T | undefined;
  await prisma.$transaction(
    async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('campaign-pages-tests'))`;
      result = await fn();
    },
    { maxWait: 300_000, timeout: 300_000 },
  );
  return result as T;
}
