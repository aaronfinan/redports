import type { SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it, vi } from "vitest";
import { createSupabaseStub, type StubResolver } from "../testing/supabase-stub";
import { grantAdminIfConfirmed, inviteUser, type InviteUserInput } from "./invites";

function client(options: {
  invite?: { data: unknown; error: unknown };
  user?: { email_confirmed_at: string | null } | null;
  resolve?: StubResolver;
}) {
  const stub = createSupabaseStub(
    options.resolve ??
      ((call) => {
        if (call.table === "profiles" && call.op === "update") return { data: [{ id: "user-1" }], error: null };
        if (call.table === "profiles" && call.op === "select") return { data: { id: "user-1" }, error: null };
        return undefined;
      }),
  );
  const getUserById = vi.fn(async () =>
    options.user === null
      ? { data: { user: null }, error: { message: "User not found" } }
      : { data: { user: { id: "user-1", ...(options.user ?? { email_confirmed_at: "2026-01-01T00:00:00Z" }) } }, error: null },
  );
  const inviteUserByEmail = vi.fn(async () => options.invite ?? { data: { user: { id: "user-1" } }, error: null });
  const supabase = {
    ...(stub.client as unknown as Record<string, unknown>),
    auth: { admin: { getUserById, inviteUserByEmail } },
  } as unknown as SupabaseClient;
  return { supabase, calls: stub.calls, getUserById, inviteUserByEmail };
}

const input: InviteUserInput = {
  email: "new@example.com",
  isAdmin: true,
  maxReports: null,
  reason: "",
  appliedBy: "admin-1",
  siteOrigin: "https://redports.app",
};

const alreadyRegistered = { data: { user: null }, error: { message: "A user with this email address has already been registered", code: "email_exists" } };

describe("grantAdminIfConfirmed", () => {
  it("grants admin to a confirmed account", async () => {
    const { supabase, calls } = client({});
    expect(await grantAdminIfConfirmed(supabase, "user-1")).toBe("granted");
    expect(calls).toEqual([
      expect.objectContaining({ table: "profiles", op: "update", values: { is_admin: true }, filters: [["id", "user-1"]] }),
    ]);
  });

  it("grants nothing while the email address is unconfirmed", async () => {
    const { supabase, calls } = client({ user: { email_confirmed_at: null } });
    expect(await grantAdminIfConfirmed(supabase, "user-1")).toBe("not_confirmed");
    expect(calls).toEqual([]);
  });

  it("reports a failed update instead of ignoring it", async () => {
    const { supabase } = client({ resolve: () => ({ data: null, error: { message: "permission denied" } }) });
    expect(await grantAdminIfConfirmed(supabase, "user-1")).toEqual({ error: "permission denied" });
  });

  it("reports an update that matched no profile", async () => {
    const { supabase } = client({ resolve: () => ({ data: [], error: null }) });
    expect(await grantAdminIfConfirmed(supabase, "user-1")).toEqual({ error: "profile not found" });
  });

  it("reports a missing account", async () => {
    const { supabase } = client({ user: null });
    expect(await grantAdminIfConfirmed(supabase, "user-1")).toEqual({ error: "User not found" });
  });
});

describe("inviteUser with admin access", () => {
  it("doesn't make a brand-new invitee an admin", async () => {
    const { supabase, calls } = client({ user: { email_confirmed_at: null } });
    const result = await inviteUser(supabase, input);
    expect(result).toEqual(
      expect.objectContaining({ ok: true, existingAccount: false, message: expect.stringContaining("Admin access not granted") }),
    );
    expect(calls.some((call) => call.op === "update")).toBe(false);
  });

  it("doesn't make an existing but unconfirmed account an admin", async () => {
    const { supabase, calls } = client({ invite: alreadyRegistered, user: { email_confirmed_at: null } });
    const result = await inviteUser(supabase, input);
    expect(result.ok && result.message).toContain("Admin access not granted");
    expect(calls.some((call) => call.op === "update")).toBe(false);
  });

  it("makes an existing confirmed account an admin", async () => {
    const { supabase } = client({ invite: alreadyRegistered });
    const result = await inviteUser(supabase, input);
    expect(result).toEqual(
      expect.objectContaining({ ok: true, existingAccount: true, message: "Account already exists; no email sent. Admin access granted." }),
    );
  });

  it("surfaces a failed grant", async () => {
    const { supabase } = client({
      invite: alreadyRegistered,
      resolve: (call) =>
        call.op === "update"
          ? { data: null, error: { message: "permission denied" } }
          : { data: { id: "user-1" }, error: null },
    });
    const result = await inviteUser(supabase, input);
    expect(result).toEqual({ ok: false, error: expect.stringContaining("Admin access couldn't be granted: permission denied") });
  });

  it("doesn't check the account when admin access wasn't asked for", async () => {
    const { supabase, getUserById } = client({});
    const result = await inviteUser(supabase, { ...input, isAdmin: false });
    expect(result).toEqual(expect.objectContaining({ ok: true, message: "Invitation sent." }));
    expect(getUserById).not.toHaveBeenCalled();
  });
});
