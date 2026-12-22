import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { NextRequest } from "next/server";

const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "tp-api-test-"));
const dbFile = path.join(tmpRoot, "test.db");

process.env.AUTH_SECRET = "test-secret-with-more-than-thirty-two-characters";
process.env.DATABASE_URL = `file:${dbFile.replace(/\\/g, "/")}`;

function extractSessionCookie(setCookieHeader: string | null): string {
  assert.ok(setCookieHeader, "Expected Set-Cookie header");
  const match = /tp_session=([^;]+)/.exec(setCookieHeader);
  assert.ok(match, "Expected tp_session cookie");
  return `tp_session=${match[1]}`;
}

describe("API routes, session security, and serverless SQLite handling", () => {
  let userRoute: typeof import("@/app/api/user/route");
  let chatsRoute: typeof import("@/app/api/chats/route");
  let chatByIdRoute: typeof import("@/app/api/chats/[id]/route");
  let chatRoute: typeof import("@/app/api/chat/route");
  let dbModule: typeof import("@/lib/db");
  let sessionModule: typeof import("@/lib/session");

  before(async () => {
    dbModule = await import("@/lib/db");
    sessionModule = await import("@/lib/session");
    userRoute = await import("@/app/api/user/route");
    chatsRoute = await import("@/app/api/chats/route");
    chatByIdRoute = await import("@/app/api/chats/[id]/route");
    chatRoute = await import("@/app/api/chat/route");
  });

  after(async () => {
    await dbModule.prisma.$disconnect();
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  });

  it("resolveServerlessSqlitePath never creates a 0-byte empty DB and discards stale 0-byte files", () => {
    const serverlessTmp = path.join(tmpRoot, "serverless-tmp");
    fs.mkdirSync(serverlessTmp, { recursive: true });
    const stalePath = path.join(serverlessTmp, "dev.db");
    fs.writeFileSync(stalePath, "");
    assert.equal(fs.statSync(stalePath).size, 0);

    const resolved = dbModule.resolveServerlessSqlitePath(serverlessTmp, [
      path.join(tmpRoot, "nonexistent.db"),
    ]);
    assert.equal(resolved, stalePath);
    assert.equal(fs.existsSync(resolved), false);
  });

  it("POST /api/user ignores client-supplied userId when unauthenticated (prevents session hijacking)", async () => {
    // Seed a victim user directly in DB
    await dbModule.prisma.user.create({
      data: { id: "victim_user_1", name: "Victim Original" },
    });

    const req = new NextRequest("http://localhost/api/user", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: "Attacker", userId: "victim_user_1" }),
    });

    const res = await userRoute.POST(req);
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.notEqual(body.id, "victim_user_1");
    assert.equal(body.name, "Attacker");

    const cookie = extractSessionCookie(res.headers.get("set-cookie"));
    const tokenVal = cookie.replace("tp_session=", "");
    assert.equal(sessionModule.verifySessionToken(tokenVal), body.id);

    const victim = await dbModule.prisma.user.findUnique({ where: { id: "victim_user_1" } });
    assert.equal(victim?.name, "Victim Original");
  });

  it("POST /api/user updates authenticated user from signed cookie even if body has another userId", async () => {
    const aliceToken = sessionModule.createSessionToken("alice_user");
    const req = new NextRequest("http://localhost/api/user", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Cookie: `tp_session=${aliceToken}`,
      },
      body: JSON.stringify({ name: "Alice Updated", userId: "victim_user_1" }),
    });

    const res = await userRoute.POST(req);
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.id, "alice_user");
    assert.equal(body.name, "Alice Updated");

    const victim = await dbModule.prisma.user.findUnique({ where: { id: "victim_user_1" } });
    assert.equal(victim?.name, "Victim Original");
  });

  it("enforces authentication and ownership across /api/chats and /api/chats/[id]", async () => {
    const unauth = await chatsRoute.GET(new NextRequest("http://localhost/api/chats"));
    assert.equal(unauth.status, 401);

    const ownerToken = sessionModule.createSessionToken("owner_user");
    const otherToken = sessionModule.createSessionToken("other_user");

    const createRes = await chatsRoute.POST(
      new NextRequest("http://localhost/api/chats", {
        method: "POST",
        headers: { Cookie: `tp_session=${ownerToken}` },
      })
    );
    assert.equal(createRes.status, 200);
    const created = await createRes.json();
    const chatId = created.chat.id;
    assert.ok(chatId);

    const forbiddenGet = await chatByIdRoute.GET(
      new NextRequest(`http://localhost/api/chats/${chatId}`, {
        headers: { Cookie: `tp_session=${otherToken}` },
      }),
      { params: Promise.resolve({ id: chatId }) }
    );
    assert.equal(forbiddenGet.status, 403);

    const ownerGet = await chatByIdRoute.GET(
      new NextRequest(`http://localhost/api/chats/${chatId}`, {
        headers: { Cookie: `tp_session=${ownerToken}` },
      }),
      { params: Promise.resolve({ id: chatId }) }
    );
    assert.equal(ownerGet.status, 200);

    const patchRes = await chatByIdRoute.PATCH(
      new NextRequest(`http://localhost/api/chats/${chatId}`, {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          Cookie: `tp_session=${ownerToken}`,
        },
        body: JSON.stringify({ title: "Renamed Thread" }),
      }),
      { params: Promise.resolve({ id: chatId }) }
    );
    assert.equal(patchRes.status, 200);
    const patched = await patchRes.json();
    assert.equal(patched.chat.title, "Renamed Thread");

    const delRes = await chatByIdRoute.DELETE(
      new NextRequest(`http://localhost/api/chats/${chatId}`, {
        method: "DELETE",
        headers: { Cookie: `tp_session=${ownerToken}` },
      }),
      { params: Promise.resolve({ id: chatId }) }
    );
    assert.equal(delRes.status, 200);
  });

  it("returns HTTP 503 on DB failures instead of silent empty 200 stubs", async () => {
    const token = sessionModule.createSessionToken("owner_user");
    const origFindMany = dbModule.prisma.chat.findMany;
    const origFindUnique = dbModule.prisma.chat.findUnique;
    const origCreate = dbModule.prisma.chat.create;

    try {
      (dbModule.prisma.chat as any).findMany = async () => {
        throw new Error("Simulated SQLite error");
      };
      (dbModule.prisma.chat as any).findUnique = async () => {
        throw new Error("Simulated SQLite error");
      };
      (dbModule.prisma.chat as any).create = async () => {
        throw new Error("Simulated SQLite error");
      };

      const listRes = await chatsRoute.GET(
        new NextRequest("http://localhost/api/chats", {
          headers: { Cookie: `tp_session=${token}` },
        })
      );
      assert.equal(listRes.status, 503);

      const postRes = await chatsRoute.POST(
        new NextRequest("http://localhost/api/chats", {
          method: "POST",
          headers: { Cookie: `tp_session=${token}` },
        })
      );
      assert.equal(postRes.status, 503);

      const getRes = await chatByIdRoute.GET(
        new NextRequest("http://localhost/api/chats/abc123", {
          headers: { Cookie: `tp_session=${token}` },
        }),
        { params: Promise.resolve({ id: "abc123" }) }
      );
      assert.equal(getRes.status, 503);

      const patchRes = await chatByIdRoute.PATCH(
        new NextRequest("http://localhost/api/chats/abc123", {
          method: "PATCH",
          headers: {
            "Content-Type": "application/json",
            Cookie: `tp_session=${token}`,
          },
          body: JSON.stringify({ title: "New" }),
        }),
        { params: Promise.resolve({ id: "abc123" }) }
      );
      assert.equal(patchRes.status, 503);

      const delRes = await chatByIdRoute.DELETE(
        new NextRequest("http://localhost/api/chats/abc123", {
          method: "DELETE",
          headers: { Cookie: `tp_session=${token}` },
        }),
        { params: Promise.resolve({ id: "abc123" }) }
      );
      assert.equal(delRes.status, 503);
    } finally {
      dbModule.prisma.chat.findMany = origFindMany;
      dbModule.prisma.chat.findUnique = origFindUnique;
      dbModule.prisma.chat.create = origCreate;
    }
  });

  it("POST /api/chat validates effort, history imageData, and handles chatId: null", async () => {
    const token = sessionModule.createSessionToken("chat_tester");

    const unauth = await chatRoute.POST(
      new NextRequest("http://localhost/api/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ message: "hi" }),
      })
    );
    assert.equal(unauth.status, 401);

    const badEffort = await chatRoute.POST(
      new NextRequest("http://localhost/api/chat", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Cookie: `tp_session=${token}`,
        },
        body: JSON.stringify({ message: "hi", effort: "invalid_mode" }),
      })
    );
    assert.equal(badEffort.status, 400);

    const badHistoryImage = await chatRoute.POST(
      new NextRequest("http://localhost/api/chat", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Cookie: `tp_session=${token}`,
        },
        body: JSON.stringify({
          message: "hi",
          effort: "fast",
          history: [{ role: "user", content: "prev", imageData: "https://evil.example/a.png" }],
        }),
      })
    );
    assert.equal(badHistoryImage.status, 413);

    // Clear provider keys so /api/chat streams NO_KEYS_MESSAGE deterministically offline
    const savedKeys: Record<string, string | undefined> = {};
    for (const k of [
      "GROQ_API_KEY",
      "OPENROUTER_API_KEY",
      "NVIDIA_API_KEY",
      "BYTEZ_API_KEY",
      "GOOGLE_API_KEY",
      "CLOUDFLARE_API_TOKEN",
      "HF_TOKEN",
    ]) {
      savedKeys[k] = process.env[k];
      delete process.env[k];
    }

    try {
      const validNullChatId = await chatRoute.POST(
        new NextRequest("http://localhost/api/chat", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Cookie: `tp_session=${token}`,
          },
          body: JSON.stringify({
            chatId: null,
            message: "Hello!",
            effort: "fast",
            history: [{ role: "user", content: "Hello!", imageData: null }],
          }),
        })
      );
      assert.equal(validNullChatId.status, 200);
      const sseText = await validNullChatId.text();
      assert.equal(sseText.includes("event: meta"), true);
      assert.equal(sseText.includes("event: done"), true);
    } finally {
      for (const [k, v] of Object.entries(savedKeys)) {
        if (v === undefined) delete process.env[k];
        else process.env[k] = v;
      }
    }
  });

  it("createPrismaClient initializes tables automatically on an unseeded SQLite path", async () => {
    const freshDb = path.join(tmpRoot, "fresh-unseeded.db");
    assert.equal(fs.existsSync(freshDb), false);
    const freshClient = dbModule.createPrismaClient(`file:${freshDb.replace(/\\/g, "/")}`);
    try {
      const created = await freshClient.user.create({
        data: { id: "fresh_u1", name: "Fresh User" },
      });
      assert.equal(created.id, "fresh_u1");
      assert.equal(fs.existsSync(freshDb), true);
      assert.ok(fs.statSync(freshDb).size > 0);
    } finally {
      await freshClient.$disconnect();
    }
  });
});
