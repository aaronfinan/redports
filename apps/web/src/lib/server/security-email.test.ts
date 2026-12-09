import { describe, expect, it, vi } from "vitest";
import { passkeyAddedEmail, sendPasskeyAddedEmail, type EmailSender } from "./security-email";

describe("passkeyAddedEmail", () => {
  it("names the passkey, links to the account page and escapes the HTML", () => {
    const email = passkeyAddedEmail({
      passkeyName: "<b>Laptop</b>",
      siteUrl: "https://redports.app/",
      when: new Date("2026-12-09T16:00:00Z"),
    });
    expect(email.subject).toBe("Passkey added to Redports account");
    expect(email.text).toContain("A passkey (<b>Laptop</b>) was added");
    expect(email.text).toContain("https://redports.app/dashboard/account#passkeys");
    expect(email.html).toContain("&#60;b&#62;Laptop&#60;/b&#62;");
    expect(email.html).not.toContain("<b>Laptop");
  });
});

describe("sendPasskeyAddedEmail", () => {
  it("sends from the no-reply address", async () => {
    const send = vi.fn(async () => ({ messageId: "m" }));
    const sent = await sendPasskeyAddedEmail({ send } as EmailSender, "a@example.com", {
      passkeyName: "Phone",
      siteUrl: "https://www.redports.app",
    });
    expect(sent).toBe(true);
    expect(send).toHaveBeenCalledWith(
      expect.objectContaining({ from: { email: "no-reply@redports.app", name: "Redports" }, to: "a@example.com" }),
    );
  });

  it("does nothing without a binding or address, and never throws", async () => {
    expect(await sendPasskeyAddedEmail(undefined, "a@example.com", { passkeyName: "P", siteUrl: "x" })).toBe(false);
    const send = vi.fn(async () => {
      throw Object.assign(new Error("nope"), { code: "E_RECIPIENT_NOT_ALLOWED" });
    });
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    expect(await sendPasskeyAddedEmail({ send } as EmailSender, null, { passkeyName: "P", siteUrl: "x" })).toBe(false);
    expect(await sendPasskeyAddedEmail({ send } as EmailSender, "a@example.com", { passkeyName: "P", siteUrl: "x" })).toBe(false);
    expect(error).toHaveBeenCalledWith("Passkey-added email failed (E_RECIPIENT_NOT_ALLOWED).");
    error.mockRestore();
  });
});
