import { describe, expect, it, vi } from "vitest";
import { parseSignOutScope, signOutUser } from "./auth";
import { createSupabaseStub } from "./testing/supabase-stub";

function authStub() {
  const signOut = vi.fn(async () => ({ error: null }));
  return { supabase: { auth: { signOut } } as never, signOut };
}

describe("parseSignOutScope", () => {
  it("is global only when asked for exactly", () => {
    expect(parseSignOutScope("global")).toBe("global");
    expect(parseSignOutScope("local")).toBe("local");
    expect(parseSignOutScope("GLOBAL")).toBe("local");
    expect(parseSignOutScope(null)).toBe("local");
    expect(parseSignOutScope(undefined)).toBe("local");
  });
});

describe("signOutUser", () => {
  it("signs out this device only by default and leaves push subscriptions alone", async () => {
    const { supabase, signOut } = authStub();
    const getAdmin = vi.fn();
    await signOutUser({ supabase, scope: "local", userId: "user-1", getAdmin });
    expect(signOut).toHaveBeenCalledWith({ scope: "local" });
    expect(getAdmin).not.toHaveBeenCalled();
  });

  it("signs out everywhere and deletes every push subscription for the user", async () => {
    const { supabase, signOut } = authStub();
    const admin = createSupabaseStub();
    await signOutUser({ supabase, scope: "global", userId: "user-1", getAdmin: () => admin.client });
    expect(signOut).toHaveBeenCalledWith({ scope: "global" });
    expect(admin.calls).toEqual([
      expect.objectContaining({ table: "push_subscriptions", op: "delete", filters: [["user_id", "user-1"]] }),
    ]);
  });

  it("still signs out when deleting subscriptions fails", async () => {
    const { supabase, signOut } = authStub();
    const errorLog = vi.spyOn(console, "error").mockImplementation(() => {});
    await signOutUser({
      supabase,
      scope: "global",
      userId: "user-1",
      getAdmin: () => {
        throw new Error("missing env");
      },
    });
    const failing = createSupabaseStub(() => ({ data: null, error: { message: "boom" } }));
    await signOutUser({ supabase, scope: "global", userId: "user-1", getAdmin: () => failing.client });
    expect(signOut).toHaveBeenCalledTimes(2);
    expect(errorLog).toHaveBeenCalledTimes(2);
    errorLog.mockRestore();
  });

  it("skips the delete without a signed-in user", async () => {
    const { supabase, signOut } = authStub();
    const getAdmin = vi.fn();
    await signOutUser({ supabase, scope: "global", userId: null, getAdmin });
    expect(getAdmin).not.toHaveBeenCalled();
    expect(signOut).toHaveBeenCalledWith({ scope: "global" });
  });
});
