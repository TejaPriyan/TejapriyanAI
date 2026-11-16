import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { createSessionToken, verifySessionToken } from "@/lib/session";

describe("session token signing and verification", () => {
  it("creates and verifies a valid session token", () => {
    const token = createSessionToken("user_abc_123");
    assert.equal(verifySessionToken(token), "user_abc_123");
  });

  it("rejects tampered tokens and malformed payloads", () => {
    const token = createSessionToken("user_123");
    const [uid, exp, sig] = token.split(".");
    assert.equal(verifySessionToken(`other.${exp}.${sig}`), null);
    assert.equal(verifySessionToken(`${uid}.${exp}.${sig.slice(0, -1)}x`), null);
    assert.equal(verifySessionToken("not-a-token"), null);
    assert.equal(verifySessionToken(""), null);
    assert.equal(verifySessionToken(null), null);
    assert.equal(verifySessionToken(undefined), null);
  });

  it("rejects expired tokens", () => {
    const token = createSessionToken("user_123");
    const [uid, , sig] = token.split(".");
    assert.equal(verifySessionToken(`${uid}.1.${sig}`), null);
  });

  it("rejects unsafe userId characters", () => {
    const bad = createSessionToken("../admin");
    assert.equal(verifySessionToken(bad), null);
  });

  it("requires a >=32 char AUTH_SECRET in production", () => {
    const prevEnv = process.env.NODE_ENV;
    const prevSecret = process.env.AUTH_SECRET;
    try {
      (process.env as Record<string, string | undefined>).NODE_ENV = "production";
      process.env.AUTH_SECRET = "short-secret";
      assert.throws(() => createSessionToken("u1"), /AUTH_SECRET/);

      process.env.AUTH_SECRET = "a".repeat(32);
      const token = createSessionToken("u1");
      assert.equal(verifySessionToken(token), "u1");
    } finally {
      (process.env as Record<string, string | undefined>).NODE_ENV = prevEnv;
      if (prevSecret === undefined) delete process.env.AUTH_SECRET;
      else process.env.AUTH_SECRET = prevSecret;
    }
  });
});
