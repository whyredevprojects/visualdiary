import { describe, expect, it } from "vitest";
import { magicLinkEmail, passwordResetEmail } from "../src/server/email-templates";

const brand = { productName: "Tidemark", accountName: "Yehudar Development" };

describe("email templates", () => {
  it("brands the subject, heading and text with the product", () => {
    const email = magicLinkEmail(brand, "a@example.com", "https://t.example/x?token=1");
    expect(email.subject).toBe("Your Tidemark sign-in link");
    expect(email.html).toContain(">Tidemark<");
    expect(email.text).toContain("https://t.example/x?token=1");
    expect(email.text).toContain("Yehudar Development account works in all of its apps");
  });

  it("omits the shared-account note when no account name is given", () => {
    const email = passwordResetEmail({ productName: "Sprint Diary" }, "a@example.com", "https://x");
    expect(email.subject).toBe("Reset your Sprint Diary password");
    expect(email.text).not.toContain("account works");
  });

  it("escapes interpolated values", () => {
    const email = magicLinkEmail(
      { productName: "<b>x</b>" },
      "a@example.com",
      'https://x/"><script>',
    );
    expect(email.html).not.toContain("<script>");
    expect(email.html).not.toContain("<b>x</b>");
  });
});
