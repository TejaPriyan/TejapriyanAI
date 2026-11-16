// Prisma singleton — avoids exhausting connections during Next.js hot reload.
import { PrismaClient } from "@prisma/client";
import fs from "fs";
import path from "path";
import os from "os";

const SQLITE_SCHEMA_STATEMENTS = [
  `CREATE TABLE IF NOT EXISTS "User" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "name" TEXT NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`,
  `CREATE TABLE IF NOT EXISTS "Chat" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "title" TEXT NOT NULL DEFAULT 'New chat',
    "userId" TEXT NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "Chat_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User" ("id") ON DELETE CASCADE ON UPDATE CASCADE
  )`,
  `CREATE TABLE IF NOT EXISTS "Message" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "chatId" TEXT NOT NULL,
    "role" TEXT NOT NULL,
    "content" TEXT NOT NULL,
    "imageData" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "Message_chatId_fkey" FOREIGN KEY ("chatId") REFERENCES "Chat" ("id") ON DELETE CASCADE ON UPDATE CASCADE
  )`,
];

const initializedClients = new WeakMap<PrismaClient, Promise<void>>();

/**
 * Ensures SQLite tables exist before running queries so an unseeded database
 * in serverless /tmp or local dev never fails with "no such table".
 */
export async function ensureSqliteSchema(client: PrismaClient): Promise<void> {
  let pending = initializedClients.get(client);
  if (!pending) {
    pending = (async () => {
      try {
        for (const stmt of SQLITE_SCHEMA_STATEMENTS) {
          await client.$executeRawUnsafe(stmt);
        }
      } catch (err) {
        initializedClients.delete(client);
        throw err;
      }
    })();
    initializedClients.set(client, pending);
  }
  return pending;
}

export function resolveServerlessSqlitePath(
  tmpDir: string = os.tmpdir(),
  candidatePaths?: string[]
): string {
  const targetDbPath = path.join(tmpDir, "dev.db");

  // Discard any broken 0-byte file left behind by an earlier failed bootstrap.
  if (fs.existsSync(targetDbPath) && fs.statSync(targetDbPath).size === 0) {
    fs.unlinkSync(targetDbPath);
  }

  if (!fs.existsSync(targetDbPath)) {
    const candidates = candidatePaths ?? [
      path.join(process.cwd(), "prisma", "dev.db"),
      path.join(process.cwd(), "dev.db"),
      path.join(__dirname, "..", "prisma", "dev.db"),
      path.join(__dirname, "dev.db"),
    ];

    for (const candidate of candidates) {
      if (fs.existsSync(candidate) && fs.statSync(candidate).size > 0) {
        fs.copyFileSync(candidate, targetDbPath);
        break;
      }
    }
  }

  return targetDbPath;
}

export function createPrismaClient(explicitUrl?: string) {
  const dbUrl = explicitUrl ?? (process.env.DATABASE_URL || "");
  const isServerless =
    !explicitUrl &&
    (Boolean(process.env.VERCEL) ||
      Boolean(process.env.AWS_LAMBDA_FUNCTION_NAME) ||
      Boolean(process.env.LAMBDA_TASK_ROOT));

  let baseClient: PrismaClient;
  let useSqliteBootstrap = !dbUrl || dbUrl.startsWith("file:");

  if (isServerless && (!dbUrl || dbUrl.startsWith("file:"))) {
    const targetDbPath = resolveServerlessSqlitePath();
    const formattedUrl = `file:${targetDbPath.replace(/\\/g, "/")}`;
    useSqliteBootstrap = true;
    baseClient = new PrismaClient({
      datasources: {
        db: {
          url: formattedUrl,
        },
      },
    });
  } else if (explicitUrl) {
    baseClient = new PrismaClient({
      datasources: {
        db: {
          url: explicitUrl,
        },
      },
    });
  } else {
    baseClient = new PrismaClient();
  }

  if (!useSqliteBootstrap) {
    return baseClient;
  }

  return baseClient.$extends({
    query: {
      $allModels: {
        async $allOperations({ args, query }) {
          await ensureSqliteSchema(baseClient);
          return query(args);
        },
      },
    },
  });
}

type AppPrismaClient = ReturnType<typeof createPrismaClient>;
const globalForPrisma = globalThis as unknown as { prisma?: AppPrismaClient };

export const prisma = globalForPrisma.prisma ?? createPrismaClient();

if (process.env.NODE_ENV !== "production") globalForPrisma.prisma = prisma;
