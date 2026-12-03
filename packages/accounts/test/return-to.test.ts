import { describe, expect, it } from "vitest";
import { consumeReturnTo, returnRowIdentifier, storeReturnTo } from "../src/central/return-to";

/** The slice of better-auth's internal adapter return-to.ts uses, in memory. */
function memoryStore() {
  const rows = new Map<string, { value: string; expiresAt: Date }>();
  return {
    rows,
    async createVerificationValue(data: { identifier: string; value: string; expiresAt: Date }) {
      rows.set(data.identifier, { value: data.value, expiresAt: data.expiresAt });
    },
    async findVerificationValue(identifier: string) {
      return rows.get(identifier) ?? null;
    },
    async deleteVerificationByIdentifier(identifier: string) {
      rows.delete(identifier);
    },
  };
}

const soon = () => new Date(Date.now() + 60_000);
const TIDEMARK = "https://tidemark.deskdrawer.work/entries/7";
const HOME = "https://deskdrawer.work/";

describe("return rows", () => {
  it("are keyed by a hash of the token, never the token", async () => {
    const id = await returnRowIdentifier("tok");
    expect(id).toMatch(/^sign-in-return:[0-9a-f]{64}$/);
    expect(id).not.toContain("tok");
    expect(await returnRowIdentifier("tok")).toBe(id);
    expect(await returnRowIdentifier("tok2")).not.toBe(id);
  });

  it("lead to the stored destination once", async () => {
    const store = memoryStore();
    await storeReturnTo(store, "tok", { app: "tidemark", returnTo: TIDEMARK }, soon());
    expect(await consumeReturnTo(store, "tok", { dev: false })).toBe(TIDEMARK);
    expect(store.rows.size).toBe(0);
    expect(await consumeReturnTo(store, "tok", { dev: false })).toBe(HOME);
  });

  it("lead home when missing, expired, malformed or no longer valid", async () => {
    const store = memoryStore();
    expect(await consumeReturnTo(store, "none", { dev: false })).toBe(HOME);

    await storeReturnTo(store, "old", { app: "tidemark", returnTo: TIDEMARK }, new Date(0));
    expect(await consumeReturnTo(store, "old", { dev: false })).toBe(HOME);
    expect(store.rows.size).toBe(0);

    store.rows.set(await returnRowIdentifier("bad"), { value: "{not json", expiresAt: soon() });
    expect(await consumeReturnTo(store, "bad", { dev: false })).toBe(HOME);

    await storeReturnTo(
      store,
      "evil",
      { app: "tidemark", returnTo: "https://evil.example/" },
      soon(),
    );
    expect(await consumeReturnTo(store, "evil", { dev: false })).toBe(HOME);
  });

  it("accept a localhost destination only in development", async () => {
    const store = memoryStore();
    const local = "http://localhost:5174/today";
    await storeReturnTo(store, "a", { app: "tidemark", returnTo: local }, soon());
    expect(await consumeReturnTo(store, "a", { dev: true })).toBe(local);
    await storeReturnTo(store, "b", { app: "tidemark", returnTo: local }, soon());
    expect(await consumeReturnTo(store, "b", { dev: false })).toBe(HOME);
  });
});
