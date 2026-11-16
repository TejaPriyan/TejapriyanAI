// GET  /api/user -> the session's user { id, name } (401 when signed out)
// POST /api/user -> name-only onboarding: creates or updates the authenticated
//                   user, or mints a fresh user id when no session exists.
import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { nanoid } from "nanoid";
import { createSessionToken, getSessionUserId, sessionCookie } from "@/lib/session";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const userId = getSessionUserId(req);
  if (!userId) return NextResponse.json({ user: null }, { status: 401 });

  try {
    const user = await prisma.user.findUnique({ where: { id: userId } });
    if (!user) {
      // In serverless environments where /tmp SQLite can reset between cold starts,
      // honor the signed session cookie rather than locking out the user.
      return NextResponse.json({ id: userId, name: "Friend" });
    }
    return NextResponse.json({ id: user.id, name: user.name });
  } catch (err) {
    console.warn("[/api/user GET] Database query failed:", err);
    return NextResponse.json({ error: "Conversation storage unavailable" }, { status: 503 });
  }
}

export async function POST(req: NextRequest) {
  const rawBody = await req.json().catch(() => null);
  const name =
    rawBody &&
    typeof rawBody === "object" &&
    !Array.isArray(rawBody) &&
    typeof (rawBody as Record<string, unknown>).name === "string"
      ? (rawBody as Record<string, unknown>).name
      : "";
  const clean = String(name).trim().slice(0, 40);
  if (!clean) return NextResponse.json({ error: "Name required" }, { status: 400 });

  const sessionId = getSessionUserId(req);
  const targetId = sessionId || nanoid(16);

  try {
    const user = await prisma.user.upsert({
      where: { id: targetId },
      create: { id: targetId, name: clean },
      update: { name: clean },
    });

    const res = NextResponse.json({ id: user.id, name: user.name });
    res.cookies.set(sessionCookie(createSessionToken(user.id)));
    return res;
  } catch (err) {
    console.warn("[/api/user POST] Database write failed:", err);
    return NextResponse.json({ error: "Conversation storage unavailable" }, { status: 503 });
  }
}
