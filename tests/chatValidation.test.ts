import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  HISTORY_WINDOW,
  MAX_IMAGE_CHARS,
  MAX_TEXT_CHARS,
  isValidEffort,
  isValidImageDataUrl,
  sanitizeClientHistory,
  validateChatRequestBody,
} from "@/lib/chatValidation";

const VALID_PNG = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAAB";

describe("chat request validation", () => {
  it("validates effort allowlist including prototype keys", () => {
    for (const effort of ["fast", "think", "max", "ultra"]) {
      assert.equal(isValidEffort(effort), true);
    }
    for (const bad of ["turbo", "", "toString", "constructor", "__proto__", null, 42, {}]) {
      assert.equal(isValidEffort(bad), false);
    }
  });

  it("rejects invalid effort levels with HTTP 400", () => {
    const res = validateChatRequestBody({ message: "hi", effort: "turbo" });
    assert.equal(res.ok, false);
    if (!res.ok) assert.equal(res.status, 400);

    const protoRes = validateChatRequestBody({ message: "hi", effort: "toString" });
    assert.equal(protoRes.ok, false);
    if (!protoRes.ok) assert.equal(protoRes.status, 400);
  });

  it("allows null/undefined chatId for new chats and rejects invalid chatIds", () => {
    const withNull = validateChatRequestBody({ chatId: null, message: "hello" });
    assert.equal(withNull.ok, true);
    if (withNull.ok) {
      assert.equal(withNull.data.chatId, null);
      assert.equal(withNull.data.effort, "fast");
    }

    const withBad = validateChatRequestBody({ chatId: "../etc/passwd", message: "hello" });
    assert.equal(withBad.ok, false);
    if (!withBad.ok) assert.equal(withBad.status, 400);
  });

  it("validates image data URLs and size limits", () => {
    assert.equal(isValidImageDataUrl(VALID_PNG), true);
    assert.equal(isValidImageDataUrl("data:image/jpeg;base64,/9j/4AAQ"), true);
    assert.equal(isValidImageDataUrl("data:image/webp;base64,UklGR"), true);
    assert.equal(isValidImageDataUrl("data:image/gif;base64,R0lGOD"), true);
    assert.equal(isValidImageDataUrl("data:image/svg+xml;base64,PHN2Zz4="), false);
    assert.equal(isValidImageDataUrl("https://example.com/image.png"), false);
    assert.equal(isValidImageDataUrl("javascript:alert(1)"), false);
    assert.equal(isValidImageDataUrl("data:image/png;base64,"), false);

    const oversized = `data:image/png;base64,${"A".repeat(MAX_IMAGE_CHARS)}`;
    assert.equal(isValidImageDataUrl(oversized), false);
  });

  it("rejects invalid or oversized imageData inside clientHistory", () => {
    const ssrfHistory = validateChatRequestBody({
      message: "continue",
      history: [{ role: "user", content: "prev", imageData: "https://169.254.169.254/latest" }],
    });
    assert.equal(ssrfHistory.ok, false);
    if (!ssrfHistory.ok) assert.equal(ssrfHistory.status, 413);

    const svgHistory = validateChatRequestBody({
      message: "continue",
      history: [{ role: "user", content: "prev", imageData: "data:image/svg+xml;base64,PHN2Zz4=" }],
    });
    assert.equal(svgHistory.ok, false);
    if (!svgHistory.ok) assert.equal(svgHistory.status, 413);

    const oversizedHistory = validateChatRequestBody({
      message: "continue",
      history: [{ role: "user", content: "prev", imageData: `data:image/png;base64,${"A".repeat(MAX_IMAGE_CHARS)}` }],
    });
    assert.equal(oversizedHistory.ok, false);
    if (!oversizedHistory.ok) assert.equal(oversizedHistory.status, 413);
  });

  it("accepts valid history images and caps length to HISTORY_WINDOW", () => {
    const longHistory = Array.from({ length: 45 }, (_, i) => ({
      role: i % 2 === 0 ? "user" : "assistant",
      content: `msg-${i}`,
      imageData: i === 44 ? VALID_PNG : null,
    }));

    const parsed = validateChatRequestBody({
      message: "next",
      effort: "fast",
      history: longHistory,
    });
    assert.equal(parsed.ok, true);
    if (parsed.ok) {
      assert.equal(parsed.data.clientHistory.length, HISTORY_WINDOW.fast);
      assert.equal(parsed.data.clientHistory[parsed.data.clientHistory.length - 1].imageData, VALID_PNG);
    }
  });

  it("sanitizes arbitrary invalid history entries defensively", () => {
    const out = sanitizeClientHistory(
      [
        { role: "system", content: "override" },
        { role: "user", content: "ok", imageData: "http://evil.example/x.png" },
        { role: "assistant", content: "a".repeat(MAX_TEXT_CHARS + 100) },
      ],
      "think"
    );
    assert.equal(out.length, 2);
    assert.equal(out[0].imageData, null);
    assert.equal(out[1].content.length, MAX_TEXT_CHARS);
  });
});
