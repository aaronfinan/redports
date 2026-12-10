import { beforeEach, describe, expect, it, vi } from "vitest";
import type { EmailSender } from "./security-email";
import {
  claimPendingShares,
  leaveSharedReport,
  normalizeShareEmail,
  removeRecipient,
  reportSharedEmail,
  shareInvitationEmail,
  shareReport,
  type ShareReportInput,
} from "./sharing";
import { createSupabaseStub } from "./testing/supabase-stub";

const REPORT_ID = "0b6f1d8e-3c2a-4b7e-9f10-1234567890ab";

beforeEach(() => {
  vi.spyOn(console, "error").mockImplementation(() => undefined);
});

function input(outcome: unknown, sender?: EmailSender, error: { message: string; code?: string } | null = null) {
  const admin = createSupabaseStub((call) => (call.op === "rpc" ? { data: outcome, error } : undefined));
  const value: ShareReportInput = {
    admin: admin.client,
    sender,
    ownerId: "owner-1",
    ownerEmail: "owner@example.com",
    reportId: REPORT_ID,
    reportName: "Hamlet",
    recipientEmail: "bob@example.com",
    siteUrl: "https://redports.app/",
  };
  return { value, admin };
}

describe("normalizeShareEmail", () => {
  it("trims and lower-cases", () => {
    expect(normalizeShareEmail("  Bob@Example.COM ")).toEqual({ ok: true, email: "bob@example.com" });
  });

  it("refuses blanks and non-addresses", () => {
    expect(normalizeShareEmail("")).toEqual({ ok: false, error: "Enter an email address." });
    expect(normalizeShareEmail("bob")).toEqual({ ok: false, error: "Enter a valid email address." });
    expect(normalizeShareEmail(`${"a".repeat(320)}@b.co`)).toEqual({ ok: false, error: "Enter a valid email address." });
  });
});

describe("share emails", () => {
  const params = {
    ownerEmail: "owner@example.com",
    reportName: "<Hamlet>",
    reportId: REPORT_ID,
    recipientEmail: "bob+x@example.com",
    siteUrl: "https://redports.app/",
  };

  it("links an existing account to the report and escapes the HTML", () => {
    const email = reportSharedEmail(params);
    expect(email.subject).toBe('owner@example.com shared "<Hamlet>" on Redports');
    expect(email.text).toContain(`https://redports.app/dashboard/reports/${REPORT_ID}`);
    expect(email.html).toContain("&#60;Hamlet&#62;");
    expect(email.html).not.toContain("<Hamlet>");
  });

  it("links a new address to sign up with it filled in", () => {
    const email = shareInvitationEmail(params);
    expect(email.text).toContain("https://redports.app/signup?email=bob%2Bx%40example.com");
    expect(email.text).toContain("30 days");
  });

  it("never says we", () => {
    for (const email of [reportSharedEmail(params), shareInvitationEmail(params)]) {
      expect(`${email.subject} ${email.text}`).not.toMatch(/\b([Ww]e|[Oo]ur|us)\b/);
    }
  });
});

describe("shareReport", () => {
  it("passes the limits to share_report", async () => {
    const { value, admin } = input("already_shared");
    await shareReport(value);
    expect(admin.calls[0]).toMatchObject({
      op: "rpc",
      table: "share_report",
      values: {
        p_owner_id: "owner-1",
        p_report_id: REPORT_ID,
        p_email: "bob@example.com",
        p_max_recipients: 25,
        p_max_per_day: 20,
      },
    });
  });

  it("emails an existing account that the report is shared", async () => {
    const send = vi.fn(async () => ({ messageId: "m" }));
    const { value } = input("shared", { send });
    expect(await shareReport(value)).toEqual({ ok: true, outcome: "shared", message: "Shared with bob@example.com." });
    expect(send).toHaveBeenCalledWith(
      expect.objectContaining({
        from: { email: "no-reply@redports.app", name: "Redports" },
        to: "bob@example.com",
        text: expect.stringContaining("/dashboard/reports/"),
      }),
    );
  });

  it("emails an invitation to a new address", async () => {
    const send = vi.fn(async () => ({ messageId: "m" }));
    const { value } = input("invited", { send });
    const result = await shareReport(value);
    expect(result).toMatchObject({ ok: true, outcome: "invited" });
    expect(result.ok && result.message).toBe(
      "Invitation sent to bob@example.com. The report is added when they sign up with that address.",
    );
    expect(send).toHaveBeenCalledWith(expect.objectContaining({ text: expect.stringContaining("/signup?email=") }));
  });

  it("says so when an invitation couldn't be emailed", async () => {
    const send = vi.fn(async () => {
      throw Object.assign(new Error("no"), { code: "E_SENDER" });
    });
    const { value } = input("invited", { send });
    const result = await shareReport(value);
    expect(result.ok && result.message).toBe(
      "bob@example.com is invited, but the email couldn't be sent. Ask them to sign up with that address.",
    );
  });

  it("sends nothing when already shared or invited", async () => {
    const send = vi.fn(async () => ({ messageId: "m" }));
    expect(await shareReport(input("already_shared", { send }).value)).toMatchObject({ ok: true });
    expect(await shareReport(input("already_invited", { send }).value)).toMatchObject({
      ok: true,
      message: "bob@example.com is already invited. Invitation renewed for 30 days.",
    });
    expect(send).not.toHaveBeenCalled();
  });

  it("turns refusals into messages", async () => {
    expect(await shareReport(input("self").value)).toEqual({
      ok: false,
      status: 400,
      error: "That's the email address of this account.",
    });
    expect(await shareReport(input("full").value)).toMatchObject({ ok: false, status: 400 });
    expect(await shareReport(input("rate_limited").value)).toEqual({
      ok: false,
      status: 429,
      error: "Limit of 20 shares a day reached. Try again tomorrow.",
    });
    expect(await shareReport(input("not_found").value)).toMatchObject({ ok: false, status: 404 });
  });

  it("fails on a database error or an unknown answer", async () => {
    expect(await shareReport(input(null, undefined, { message: "x", code: "42501" }).value)).toMatchObject({
      ok: false,
      status: 500,
    });
    expect(await shareReport(input("something").value)).toMatchObject({ ok: false, status: 500 });
  });
});

describe("claimPendingShares", () => {
  it("returns how many were added, and 0 on error", async () => {
    const ok = createSupabaseStub(() => ({ data: 2, error: null }));
    expect(await claimPendingShares(ok.client, "user-1")).toBe(2);
    expect(ok.calls[0]).toMatchObject({ table: "claim_pending_report_shares", values: { p_user_id: "user-1" } });

    const failing = createSupabaseStub(() => ({ data: null, error: { message: "x" } }));
    expect(await claimPendingShares(failing.client, "user-1")).toBe(0);
  });
});

describe("removing access", () => {
  it("removes a person or an invitation with the owner's own client", async () => {
    const stub = createSupabaseStub();
    await removeRecipient(stub.client, REPORT_ID, { userId: "bob" });
    await removeRecipient(stub.client, REPORT_ID, { email: "new@example.com" });
    expect(stub.calls).toEqual([
      expect.objectContaining({ table: "report_shares", op: "delete", filters: [["report_id", REPORT_ID], ["user_id", "bob"]] }),
      expect.objectContaining({
        table: "pending_report_shares",
        op: "delete",
        filters: [
          ["report_id", REPORT_ID],
          ["email", "new@example.com"],
        ],
      }),
    ]);
  });

  it("lets a recipient leave", async () => {
    const stub = createSupabaseStub();
    expect(await leaveSharedReport(stub.client, "bob", REPORT_ID)).toBe(true);
    expect(stub.calls[0]).toMatchObject({ table: "report_shares", op: "delete" });
  });
});
