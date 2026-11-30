import { env } from "cloudflare:workers";
import { base64Url, fromBase64Url } from "@workspace/accounts/server";
import { describe, expect, it } from "vitest";
import { KEY_VERSION, KeyVaultError, openKey, sealKey } from "../../src/worker/coach/key-vault";

const SECRET = env.COACH_KEY_ENCRYPTION_KEY;
const API_KEY = "sk-ant-api03-abcdefghijklmnopqrstuvwxyz0123456789-WXYZ";

describe("coach key vault", () => {
  it("round-trips and keeps only a hint in clear", async () => {
    const sealed = await sealKey(SECRET, "user-1", API_KEY);
    expect(sealed.keyVersion).toBe(KEY_VERSION);
    expect(sealed.hint).toBe("WXYZ");
    expect(fromBase64Url(sealed.iv).length).toBe(12);
    expect(sealed.ciphertext).not.toContain("sk-ant");
    expect(await openKey(SECRET, "user-1", sealed)).toBe(API_KEY);
  });

  it("uses a fresh IV per record", async () => {
    const a = await sealKey(SECRET, "user-1", API_KEY);
    const b = await sealKey(SECRET, "user-1", API_KEY);
    expect(a.iv).not.toBe(b.iv);
    expect(a.ciphertext).not.toBe(b.ciphertext);
  });

  it("binds the ciphertext to the user id (AAD)", async () => {
    const sealed = await sealKey(SECRET, "user-1", API_KEY);
    await expect(openKey(SECRET, "user-2", sealed)).rejects.toBeInstanceOf(KeyVaultError);
  });

  it("detects tampering with the ciphertext or IV", async () => {
    const sealed = await sealKey(SECRET, "user-1", API_KEY);
    const bytes = fromBase64Url(sealed.ciphertext);
    bytes[0] = (bytes[0] ?? 0) ^ 1;
    await expect(
      openKey(SECRET, "user-1", { ...sealed, ciphertext: base64Url(bytes) }),
    ).rejects.toBeInstanceOf(KeyVaultError);
    const iv = fromBase64Url(sealed.iv);
    iv[0] = (iv[0] ?? 0) ^ 1;
    await expect(openKey(SECRET, "user-1", { ...sealed, iv: base64Url(iv) })).rejects.toThrow();
  });

  it("rejects an unknown key version and a different master key", async () => {
    const sealed = await sealKey(SECRET, "user-1", API_KEY);
    await expect(openKey(SECRET, "user-1", { ...sealed, keyVersion: 2 })).rejects.toThrow(
      "Unknown key version",
    );
    const other = btoa(String.fromCharCode(...new Uint8Array(32).fill(7)));
    await expect(openKey(other, "user-1", sealed)).rejects.toBeInstanceOf(KeyVaultError);
  });

  it("requires a 32-byte base64 master key", async () => {
    await expect(sealKey(undefined, "u", API_KEY)).rejects.toThrow("not set");
    await expect(sealKey(btoa("short"), "u", API_KEY)).rejects.toThrow("32 bytes");
  });
});
