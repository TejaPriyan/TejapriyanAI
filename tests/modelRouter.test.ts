import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  generateTitle,
  getOpenRouterReferer,
  selectRoutes,
  streamChatCompletion,
} from "@/lib/modelRouter";

describe("modelRouter configuration and validation", () => {
  it("resolves OpenRouter HTTP-Referer from NEXT_PUBLIC_SITE_URL with APP_URL fallback", () => {
    const prevSite = process.env.NEXT_PUBLIC_SITE_URL;
    const prevApp = process.env.APP_URL;
    try {
      process.env.NEXT_PUBLIC_SITE_URL = "https://tejapriyan-ai.vercel.app";
      process.env.APP_URL = "https://fallback.example";
      assert.equal(getOpenRouterReferer(), "https://tejapriyan-ai.vercel.app");

      delete process.env.NEXT_PUBLIC_SITE_URL;
      assert.equal(getOpenRouterReferer(), "https://fallback.example");

      delete process.env.APP_URL;
      assert.equal(getOpenRouterReferer(), "http://localhost:3000");
    } finally {
      if (prevSite === undefined) delete process.env.NEXT_PUBLIC_SITE_URL;
      else process.env.NEXT_PUBLIC_SITE_URL = prevSite;
      if (prevApp === undefined) delete process.env.APP_URL;
      else process.env.APP_URL = prevApp;
    }
  });

  it("rejects unknown or prototype effort values without crashing on undefined profile", async () => {
    await assert.rejects(
      () => streamChatCompletion([{ role: "user", content: "hi" }], "unknown" as any),
      /Invalid effort level/
    );
    await assert.rejects(
      () => streamChatCompletion([{ role: "user", content: "hi" }], "toString" as any),
      /Invalid effort level/
    );
  });

  it("filters vision routes when needsVision is true", () => {
    const prevOr = process.env.OPENROUTER_API_KEY;
    try {
      process.env.OPENROUTER_API_KEY = "test-key";
      const routes = selectRoutes("fast", true, new Set());
      assert.ok(routes.length > 0);
      assert.equal(routes.every((r) => r.vision), true);
    } finally {
      if (prevOr === undefined) delete process.env.OPENROUTER_API_KEY;
      else process.env.OPENROUTER_API_KEY = prevOr;
    }
  });

  it("generates concise titles", () => {
    assert.equal(generateTitle(""), "New chat");
    assert.equal(generateTitle("Explain quantum entanglement simply"), "Explain quantum entanglement simply");
  });
});
