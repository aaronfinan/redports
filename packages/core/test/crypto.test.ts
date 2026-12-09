import { describe, expect, it } from "vitest";
import { decryptSecret, encryptSecret, isLegacyCiphertext, sha256Hex } from "../src/crypto.js";

const TEST_KEY = "MDEyMzQ1Njc4OTAxMjM0NTY3ODkwMTIzNDU2Nzg5MDE="; // 32 bytes, base64

describe("encryptSecret / decryptSecret", () => {
  it("round-trips a plaintext value", async () => {
    const plaintext = "super-secret-red61-password";
    const ciphertext = await encryptSecret(plaintext, TEST_KEY);
    expect(ciphertext).not.toContain(plaintext);
    const decrypted = await decryptSecret(ciphertext, TEST_KEY);
    expect(decrypted).toBe(plaintext);
  });

  it("produces different ciphertext for the same plaintext (random IV)", async () => {
    const a = await encryptSecret("hello", TEST_KEY);
    const b = await encryptSecret("hello", TEST_KEY);
    expect(a).not.toBe(b);
  });

  it("rejects a key that isn't 32 bytes", async () => {
    await expect(encryptSecret("hello", "dG9vc2hvcnQ=")).rejects.toThrow();
  });

  it("fails to decrypt with the wrong key", async () => {
    const ciphertext = await encryptSecret("hello", TEST_KEY);
    const wrongKey = "OTg3NjU0MzIxMDk4NzY1NDMyMTA5ODc2NTQzMjEwOTg=";
    await expect(decryptSecret(ciphertext, wrongKey)).rejects.toThrow();
  });
});

describe("context-bound (v2) ciphertext", () => {
  const reportId = "8d6f2c1e-0000-4000-8000-000000000001";

  it("round-trips with a context and uses the v2 prefix", async () => {
    const ciphertext = await encryptSecret("pw", TEST_KEY, reportId);
    expect(ciphertext.startsWith("v2:")).toBe(true);
    expect(isLegacyCiphertext(ciphertext)).toBe(false);
    expect(await decryptSecret(ciphertext, TEST_KEY, reportId)).toBe("pw");
  });

  it("fails with the wrong context", async () => {
    const ciphertext = await encryptSecret("pw", TEST_KEY, reportId);
    await expect(decryptSecret(ciphertext, TEST_KEY, "another-report")).rejects.toThrow();
  });

  it("throws when a v2 ciphertext is decrypted without a context", async () => {
    const ciphertext = await encryptSecret("pw", TEST_KEY, reportId);
    await expect(decryptSecret(ciphertext, TEST_KEY)).rejects.toThrow(/context/);
  });

  it("still decrypts legacy ciphertext, with or without a context", async () => {
    const legacy = await encryptSecret("pw", TEST_KEY);
    expect(legacy.startsWith("v2:")).toBe(false);
    expect(isLegacyCiphertext(legacy)).toBe(true);
    expect(await decryptSecret(legacy, TEST_KEY)).toBe("pw");
    expect(await decryptSecret(legacy, TEST_KEY, reportId)).toBe("pw");
  });

  it("binds the empty-string context distinctly from no context", async () => {
    const ciphertext = await encryptSecret("pw", TEST_KEY, "");
    expect(ciphertext.startsWith("v2:")).toBe(true);
    expect(await decryptSecret(ciphertext, TEST_KEY, "")).toBe("pw");
    await expect(decryptSecret(ciphertext, TEST_KEY, "x")).rejects.toThrow();
  });
});

describe("sha256Hex", () => {
  it("produces a stable, deterministic hex digest", async () => {
    const a = await sha256Hex("123456");
    const b = await sha256Hex("123456");
    expect(a).toBe(b);
    expect(a).toMatch(/^[0-9a-f]{64}$/);
  });

  it("produces different digests for different input", async () => {
    expect(await sha256Hex("123456")).not.toBe(await sha256Hex("654321"));
  });
});
