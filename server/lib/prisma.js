import { PrismaPg } from '@prisma/adapter-pg';
import prismaPackage from '../generated/prisma/index.js';
import { getEnv } from '../config/env.js';

const { PrismaClient, Prisma } = prismaPackage;

export { Prisma };

function createPrismaClient() {
  const env = getEnv();
  const adapter = new PrismaPg({
    connectionString: env.DATABASE_URL,
    max: env.NODE_ENV === 'production' ? 1 : 5,
    connectionTimeoutMillis: 5000,
  });
  return new PrismaClient({
    adapter,
    // Do not enable Prisma query logging: error logs can include query values.
    log: [],
  });
}

const globalForPrisma = globalThis;

/** Shared Prisma client. Uses the transaction pooler URL at runtime. */
export const prisma = globalForPrisma.__opdflowPrisma || createPrismaClient();

if (getEnv().NODE_ENV !== 'production') {
  globalForPrisma.__opdflowPrisma = prisma;
}

export async function disconnectPrisma() {
  await prisma.$disconnect();
}
