import { describe, expect, it } from "vitest";
import { ANONYMOUS_ROOM_PATTERN, anonymousRoomName, normaliseRoomCode } from "./team-api";

describe("normaliseRoomCode", () => {
  it("API-CODE-01: trims and uppercases a complete code", () => {
    expect(normaliseRoomCode("abc123")).toBe("ABC123");
    expect(normaliseRoomCode("  Zz9999 ")).toBe("ZZ9999");
  });

  it.each(["", "AB12C", "ABC1234", "AB 123", "AB-123", "ÄBC123"])(
    "API-CODE-02: %j is not a code",
    (input) => {
      expect(normaliseRoomCode(input)).toBeNull();
    },
  );

  it("API-CODE-03: every normalised code makes a room name the Worker accepts", () => {
    for (const input of ["abc123", "000000", "zzzzzz"]) {
      const code = normaliseRoomCode(input);
      expect(code).not.toBeNull();
      expect(ANONYMOUS_ROOM_PATTERN.test(anonymousRoomName(code ?? ""))).toBe(true);
    }
  });
});
