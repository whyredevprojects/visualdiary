import { describe, expect, it } from "vitest";
import { signInEmail } from "../src/server/email-templates";

const brand = { productName: "Tidemark", accountName: "Desk Drawer" };
const LINK = "https://t.example/api/auth/magic-link/verify?token=abc";

describe("sign-in email", () => {
  const email = signInEmail(brand, "a@example.com", LINK, "123456");

  it("brands the subject and heading, and keeps the code out of the subject", () => {
    expect(email.to).toBe("a@example.com");
    expect(email.subject).toBe("Sign in to Tidemark");
    expect(email.subject).not.toMatch(/\d/);
    expect(email.html).toContain(">Tidemark<");
    expect(email.html).toContain("Sign in to Tidemark");
  });

  it("carries both the link and the code, and says either works", () => {
    expect(email.text).toContain("click the link, or enter this code");
    expect(email.text).toContain(`Link: ${LINK}`);
    expect(email.text).toContain("Code: 123456");
    expect(email.html).toContain("Click the button below, or enter this code in Tidemark:");
    expect(email.html).toContain("123 456");
    expect(email.html).toContain(`href="${LINK}"`);
    expect(email.text).toContain("expire in 15 minutes");
  });

  it("mentions the shared account only when there is one", () => {
    expect(email.text).toContain("Desk Drawer account works in all of its apps");
    const plain = signInEmail({ productName: "Sprint Diary" }, "a@example.com", LINK, "123456");
    expect(plain.text).not.toContain("account works");
  });

  it("escapes interpolated values", () => {
    const evil = signInEmail(
      { productName: "<b>x</b>" },
      "a@example.com",
      'https://x/"><script>',
      "<i>1</i>",
    );
    expect(evil.html).not.toContain("<script>");
    expect(evil.html).not.toContain("<b>x</b>");
    expect(evil.html).not.toContain("<i>1</i>");
  });

  it("carries only the link while codes are locked for the address", () => {
    const linkOnly = signInEmail(brand, "a@example.com", LINK, null);
    expect(linkOnly.text).toContain(`Link: ${LINK}`);
    expect(linkOnly.text).not.toContain("Code:");
    expect(linkOnly.text).toContain("no code this time");
    expect(linkOnly.html).not.toContain("enter this code");
    expect(linkOnly.text).toContain("The link expires in 15 minutes and works once.");
  });
});

describe("the button's accent", () => {
  it("is the app's colour when it is a plain hex colour", () => {
    const mail = signInEmail({ ...brand, accent: "#356246" }, "a@example.com", LINK, "123456");
    expect(mail.html).toContain("background:#356246");
  });

  it.each([undefined, "red", "#fff", "#356246;background-image:url(https://evil.example/x)"])(
    "falls back to the neutral colour for %s",
    (accent) => {
      const mail = signInEmail(
        accent === undefined ? brand : { ...brand, accent },
        "a@example.com",
        LINK,
        "123456",
      );
      expect(mail.html).toContain("background:#1a1a19");
      expect(mail.html).not.toContain("evil.example");
    },
  );
});
