// GET    /api/chats/:id -> full message thread
// PATCH  /api/chats/:id -> rename
// DELETE /api/chats/:id -> delete (cascades messages)
import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { getSessionUserId } from "@/lib/session";
import { isValidChatId } from "@/lib/chatValidation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const userId = getSessionUserId(req);
  if (!userId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (!isValidChatId(id)) return NextResponse.json({ error: "Invalid chat id" }, { status: 400 });

  try {
    const chat = await prisma.chat.findUnique({
      where: { id },
      include: { messages: { orderBy: { createdAt: "asc" } } },
    });
    if (!chat) return NextResponse.json({ error: "Not found" }, { status: 404 });
    if (chat.userId !== userId) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    return NextResponse.json({ chat });
  } catch (err) {
    console.error("[/api/chats/:id GET] DB query failed:", err);
    return NextResponse.json({ error: "Conversation storage unavailable" }, { status: 503 });
  }
}

export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const userId = getSessionUserId(req);
  if (!userId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (!isValidChatId(id)) return NextResponse.json({ error: "Invalid chat id" }, { status: 400 });

  const rawBody = await req.json().catch(() => null);
  const rawTitle =
    rawBody &&
    typeof rawBody === "object" &&
    !Array.isArray(rawBody) &&
    typeof (rawBody as Record<string, unknown>).title === "string"
      ? (rawBody as Record<string, unknown>).title
      : "";
  const clean = String(rawTitle).trim().slice(0, 80) || "New chat";

  try {
    const chat = await prisma.chat.findUnique({ where: { id } });
    if (!chat) return NextResponse.json({ error: "Not found" }, { status: 404 });
    if (chat.userId !== userId) return NextResponse.json({ error: "Forbidden" }, { status: 403 });

    const updated = await prisma.chat.update({ where: { id }, data: { title: clean } });
    return NextResponse.json({ chat: { id: updated.id, title: updated.title } });
  } catch (err) {
    console.error("[/api/chats/:id PATCH] DB update failed:", err);
    return NextResponse.json({ error: "Conversation storage unavailable" }, { status: 503 });
  }
}

export async function DELETE(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const userId = getSessionUserId(req);
  if (!userId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (!isValidChatId(id)) return NextResponse.json({ error: "Invalid chat id" }, { status: 400 });

  try {
    const chat = await prisma.chat.findUnique({ where: { id } });
    if (!chat) return NextResponse.json({ ok: true });
    if (chat.userId !== userId) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    await prisma.chat.delete({ where: { id } });
    return NextResponse.json({ ok: true });
  } catch (err) {
    console.error("[/api/chats/:id DELETE] DB delete failed:", err);
    return NextResponse.json({ error: "Conversation storage unavailable" }, { status: 503 });
  }
}
