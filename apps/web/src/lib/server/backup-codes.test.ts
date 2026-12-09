import { describe, expect, it, vi } from "vitest";
import {
  BACKUP_CODE_ALPHABET,
  BACKUP_CODE_COUNT,
  countUnusedBackupCodes,
  formatBackupCode,
  generateBackupCodes,
  hashBackupCode,
  issueBackupCodes,
  normalizeBackupCode,
  redeemBackupCode,
  removeAllSecondFactors,
} from "./backup-codes";
import { createSupabaseStub, type StubCall, type StubResult } from "./testing/supabase-stub";

const USER_ID = "11111111-2222-4333-8444-555555555555";
const CODE_PATTERN = new RegExp(`^[${BACKUP_CODE_ALPHABET}]{5}-[${BACKUP_CODE_ALPHABET}]{5}$`);

function adminStub(
  resolve: (call: StubCall) => StubResult | undefined = () => undefined,
  factors: { id: string }[] = [{ id: "f-totp" }, { id: "f-passkey" }],
) {
  const stub = createSupabaseStub(resolve);
  const listFactors = vi.fn(async () => ({ data: { factors }, error: null }));
  const deleteFactor = vi.fn(async () => ({ data: {}, error: null }));
  const admin = Object.assign(stub.client, {
    auth: { admin: { mfa: { listFactors, deleteFactor } } },
  }) as never;
  return { admin, calls: stub.calls, listFactors, deleteFactor };
}

describe("generateBackupCodes", () => {
  it("makes 10 distinct codes shaped abcde-fghij from the unambiguous alphabet", () => {
    const codes = generateBackupCodes();
    expect(codes).toHaveLength(BACKUP_CODE_COUNT);
    expect(new Set(codes).size).toBe(BACKUP_CODE_COUNT);
    for (const code of codes) expect(code).toMatch(CODE_PATTERN);
    expect(BACKUP_CODE_ALPHABET).not.toMatch(/[01ilo]/);
  });

  it("skips bytes that would bias the alphabet", () => {
    // 248+ are rejected; 0 maps to the first character.
    const bytes = (length: number) => new Uint8Array(length).map((_, i) => (i % 2 === 0 ? 250 : 0));
    const [code] = generateBackupCodes(1, bytes);
    expect(code).toBe(formatBackupCode(BACKUP_CODE_ALPHABET[0].repeat(10)));
  });
});

describe("normalizeBackupCode", () => {
  it("ignores case, spaces and dashes", () => {
    expect(normalizeBackupCode(" ABCDE-fghjk ")).toBe("abcdefghjk");
    expect(normalizeBackupCode("abcde fghjk")).toBe("abcdefghjk");
  });

  it("refuses anything that can't be a code", () => {
    expect(normalizeBackupCode(null)).toBeNull();
    expect(normalizeBackupCode("abcde")).toBeNull();
    expect(normalizeBackupCode("abcde-fghij")).toBeNull(); // "i" isn't in the alphabet
    expect(normalizeBackupCode("123456")).toBeNull();
  });
});

describe("hashBackupCode", () => {
  it("is hex SHA-256 bound to the user", async () => {
    const a = await hashBackupCode(USER_ID, "abcdefghjk");
    expect(a).toMatch(/^[0-9a-f]{64}$/);
    expect(await hashBackupCode(USER_ID, "abcdefghjk")).toBe(a);
    expect(await hashBackupCode("99999999-2222-4333-8444-555555555555", "abcdefghjk")).not.toBe(a);
  });
});

describe("issueBackupCodes", () => {
  it("stores only hashes, replacing the old set in one call", async () => {
    const { admin, calls } = adminStub((call) =>
      call.table === "replace_two_factor_backup_codes" ? { data: BACKUP_CODE_COUNT, error: null } : undefined,
    );
    const result = await issueBackupCodes(admin, USER_ID);
    expect(result.ok).toBe(true);
    if (!result.ok) return;

    expect(calls).toHaveLength(1);
    const args = calls[0].values as { p_user_id: string; p_code_hashes: string[] };
    expect(args.p_user_id).toBe(USER_ID);
    expect(args.p_code_hashes).toHaveLength(BACKUP_CODE_COUNT);
    expect(args.p_code_hashes[0]).toBe(await hashBackupCode(USER_ID, normalizeBackupCode(result.codes[0])!));
    for (const code of result.codes) {
      expect(args.p_code_hashes.join()).not.toContain(normalizeBackupCode(code)!);
    }
  });

  it("fails when the database didn't store the full set", async () => {
    const { admin } = adminStub(() => ({ data: null, error: { message: "boom", code: "XX000" } }));
    expect(await issueBackupCodes(admin, USER_ID)).toEqual({ ok: false });
  });
});

describe("countUnusedBackupCodes", () => {
  it("counts the user's unused codes", async () => {
    const { admin, calls } = adminStub(() => ({ data: null, error: null, count: 7 }));
    expect(await countUnusedBackupCodes(admin, USER_ID)).toBe(7);
    expect(calls[0].filters).toEqual([
      ["user_id", USER_ID],
      ["used_at:is", null],
    ]);
  });
});

describe("removeAllSecondFactors", () => {
  it("deletes every factor through the admin API", async () => {
    const { admin, deleteFactor } = adminStub();
    expect(await removeAllSecondFactors(admin, USER_ID)).toBe(true);
    expect(deleteFactor.mock.calls).toEqual([
      [{ id: "f-totp", userId: USER_ID }],
      [{ id: "f-passkey", userId: USER_ID }],
    ]);
  });
});

describe("redeemBackupCode", () => {
  const okResolver = (call: StubCall): StubResult | undefined => {
    if (call.table === "claim_two_factor_backup_code_attempt") return { data: 0, error: null };
    if (call.table === "redeem_two_factor_backup_code") return { data: 42, error: null };
    return undefined;
  };

  it("refuses a malformed code without using an attempt", async () => {
    const { admin, calls } = adminStub(okResolver);
    expect(await redeemBackupCode({ admin, userId: USER_ID, input: "nope" })).toEqual({ kind: "invalid" });
    expect(calls).toHaveLength(0);
  });

  it("is rate limited by the database claim", async () => {
    const { admin, calls } = adminStub((call) =>
      call.table === "claim_two_factor_backup_code_attempt" ? { data: 300, error: null } : undefined,
    );
    expect(await redeemBackupCode({ admin, userId: USER_ID, input: "abcde-fghjk" })).toEqual({
      kind: "rate_limited",
      retryAfterSeconds: 300,
    });
    expect(calls.map((call) => call.table)).toEqual(["claim_two_factor_backup_code_attempt"]);
    expect(calls[0].values).toEqual({ p_user_id: USER_ID, p_max_attempts: 5, p_window_seconds: 900 });
  });

  it("doesn't touch factors when the code isn't an unused one", async () => {
    const { admin, deleteFactor } = adminStub((call) =>
      call.table === "claim_two_factor_backup_code_attempt"
        ? { data: 0, error: null }
        : call.table === "redeem_two_factor_backup_code"
          ? { data: null, error: null }
          : undefined,
    );
    expect(await redeemBackupCode({ admin, userId: USER_ID, input: "abcde-fghjk" })).toEqual({ kind: "not_accepted" });
    expect(deleteFactor).not.toHaveBeenCalled();
  });

  it("marks the code used, removes the factors, then the remaining codes", async () => {
    const { admin, calls, deleteFactor } = adminStub(okResolver);
    expect(await redeemBackupCode({ admin, userId: USER_ID, input: "ABCDE FGHJK" })).toEqual({ kind: "reset" });

    expect(calls[1]).toMatchObject({
      table: "redeem_two_factor_backup_code",
      values: { p_user_id: USER_ID, p_code_hash: await hashBackupCode(USER_ID, "abcdefghjk") },
    });
    expect(deleteFactor).toHaveBeenCalledTimes(2);
    expect(calls[2]).toMatchObject({ table: "two_factor_backup_codes", op: "delete", filters: [["user_id", USER_ID]] });
  });

  it("puts the code back if the factors can't be removed", async () => {
    const { admin, calls, deleteFactor } = adminStub(okResolver);
    deleteFactor.mockResolvedValueOnce({ data: null, error: { code: "unexpected_failure" } } as never);

    expect(await redeemBackupCode({ admin, userId: USER_ID, input: "abcde-fghjk" })).toEqual({ kind: "error" });
    expect(calls[2]).toMatchObject({
      table: "two_factor_backup_codes",
      op: "update",
      values: { used_at: null },
      filters: [
        ["id", 42],
        ["user_id", USER_ID],
      ],
    });
    expect(calls.some((call) => call.op === "delete")).toBe(false);
  });

  it("fails closed when the claim errors", async () => {
    const { admin, calls } = adminStub(() => ({ data: null, error: { message: "down" } }));
    expect(await redeemBackupCode({ admin, userId: USER_ID, input: "abcde-fghjk" })).toEqual({ kind: "error" });
    expect(calls).toHaveLength(1);
  });
});
