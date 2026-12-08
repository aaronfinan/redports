import type { SupabaseClient } from "@supabase/supabase-js";

/** Test-only stand-in for the supabase-js query builder. Not imported by app code. */

export interface StubCall {
  table: string;
  op: "select" | "insert" | "update" | "delete" | "upsert" | "rpc";
  values?: unknown;
  columns?: string;
  /** Options passed to upsert (onConflict, ignoreDuplicates). */
  options?: Record<string, unknown>;
  /** eq filters, plus `is`/`in`/`gte`/`lt`/... as `["col:op", value]`. */
  filters: Array<[string, unknown]>;
}

export interface StubResult {
  data: unknown;
  error: { message: string; code?: string; hint?: string } | null;
  count?: number | null;
}

export type StubResolver = (call: StubCall) => StubResult | undefined;

export function createSupabaseStub(resolve: StubResolver = () => undefined) {
  const calls: StubCall[] = [];

  function builderFor(call: StubCall) {
    const result = (): Promise<StubResult> =>
      Promise.resolve(resolve(call) ?? { data: null, error: null });

    const filter =
      (op: string) =>
      (column: string, value: unknown) => {
        call.filters.push([`${column}:${op}`, value]);
        return builder;
      };

    const builder = {
      select(columns?: string) {
        if (call.op === "select") call.columns = columns;
        return builder;
      },
      insert(values: unknown) {
        call.op = "insert";
        call.values = values;
        return builder;
      },
      upsert(values: unknown, options?: Record<string, unknown>) {
        call.op = "upsert";
        call.values = values;
        call.options = options;
        return builder;
      },
      update(values: unknown) {
        call.op = "update";
        call.values = values;
        return builder;
      },
      delete() {
        call.op = "delete";
        return builder;
      },
      eq(column: string, value: unknown) {
        call.filters.push([column, value]);
        return builder;
      },
      is: filter("is"),
      in: filter("in"),
      neq: filter("neq"),
      gt: filter("gt"),
      gte: filter("gte"),
      lt: filter("lt"),
      lte: filter("lte"),
      or(expression: string) {
        call.filters.push(["or", expression]);
        return builder;
      },
      contains: filter("contains"),
      order() {
        return builder;
      },
      limit() {
        return builder;
      },
      range() {
        return builder;
      },
      single: result,
      maybeSingle: result,
      then<T1, T2>(
        onFulfilled?: (value: StubResult) => T1 | PromiseLike<T1>,
        onRejected?: (reason: unknown) => T2 | PromiseLike<T2>,
      ) {
        return result().then(onFulfilled, onRejected);
      },
    };
    return builder;
  }

  function from(table: string) {
    const call: StubCall = { table, op: "select", filters: [] };
    calls.push(call);
    return builderFor(call);
  }

  function rpc(fn: string, args?: unknown) {
    const call: StubCall = { table: fn, op: "rpc", values: args, filters: [] };
    calls.push(call);
    return builderFor(call);
  }

  return { client: { from, rpc } as unknown as SupabaseClient, calls };
}
