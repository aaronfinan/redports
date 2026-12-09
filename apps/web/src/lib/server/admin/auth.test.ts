import type { SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it, vi } from "vitest";
import { createSupabaseStub } from "../testing/supabase-stub";
import { adminAssurance, requireAdmin } from "./auth";

function client(options: {
  isAdmin?: boolean;
  session?: boolean;
  aal?: { currentLevel: string | null; nextLevel: string | null } | null;
}) {
  const stub = createSupabaseStub((call) =>
    call.table === "profiles"
      ? { data: { is_admin: options.isAdmin ?? true, email: "admin@example.com" }, error: null }
      : undefined,
  );
  const getAuthenticatorAssuranceLevel = vi.fn(async (_jwt?: string) =>
    options.aal === null
      ? { data: null, error: { message: "invalid JWT" } }
      : { data: { currentAuthenticationMethods: [], ...(options.aal ?? { currentLevel: "aal2", nextLevel: "aal2" }) }, error: null },
  );
  const supabase = {
    ...(stub.client as unknown as Record<string, unknown>),
    auth: {
      getSession: async () => ({
        data: { session: options.session === false ? null : { access_token: "token-1", user: { id: "admin-1" } } },
      }),
      mfa: { getAuthenticatorAssuranceLevel },
    },
  } as unknown as SupabaseClient;
  return { supabase, getAuthenticatorAssuranceLevel };
}

async function thrown(promise: Promise<unknown>): Promise<{ status: number; location?: string }> {
  try {
    await promise;
  } catch (error) {
    return error as { status: number; location?: string };
  }
  throw new Error("expected a throw");
}

describe("adminAssurance", () => {
  it("checks the level against Supabase Auth with the current token", async () => {
    const { supabase, getAuthenticatorAssuranceLevel } = client({});
    expect(await adminAssurance(supabase)).toBe("ok");
    expect(getAuthenticatorAssuranceLevel).toHaveBeenCalledWith("token-1");
  });

  it("asks for a code when a factor exists but the session is AAL1", async () => {
    const { supabase } = client({ aal: { currentLevel: "aal1", nextLevel: "aal2" } });
    expect(await adminAssurance(supabase)).toBe("needs_code");
  });

  it("asks for setup without a verified factor", async () => {
    const { supabase } = client({ aal: { currentLevel: "aal1", nextLevel: "aal1" } });
    expect(await adminAssurance(supabase)).toBe("needs_setup");
  });

  it("fails closed", async () => {
    expect(await adminAssurance(client({ aal: null }).supabase)).toBe("needs_code");
    expect(await adminAssurance(client({ session: false }).supabase)).toBe("needs_code");
  });
});

describe("requireAdmin", () => {
  it("lets an AAL2 admin through", async () => {
    const { supabase } = client({});
    await expect(requireAdmin(supabase, "admin-1")).resolves.toEqual({ userId: "admin-1", email: "admin@example.com" });
  });

  it("refuses non-admins before looking at two-factor", async () => {
    const { supabase, getAuthenticatorAssuranceLevel } = client({ isAdmin: false });
    expect((await thrown(requireAdmin(supabase, "user-1"))).status).toBe(403);
    expect(getAuthenticatorAssuranceLevel).not.toHaveBeenCalled();
  });

  it("sends an admin without a factor to set one up", async () => {
    const { supabase } = client({ aal: { currentLevel: "aal1", nextLevel: "aal1" } });
    const redirect = await thrown(requireAdmin(supabase, "admin-1"));
    expect(redirect).toEqual(expect.objectContaining({ status: 303, location: "/dashboard/account?twoFactor=required#two-factor" }));
  });

  it("sends an AAL1 admin with a factor to the code step, then back", async () => {
    const { supabase } = client({ aal: { currentLevel: "aal1", nextLevel: "aal2" } });
    const redirect = await thrown(requireAdmin(supabase, "admin-1", "/dashboard/admin/tips"));
    expect(redirect).toEqual(
      expect.objectContaining({ status: 303, location: "/two-factor?redirectTo=%2Fdashboard%2Fadmin%2Ftips" }),
    );
  });
});
