import type { SupabaseClient } from "@supabase/supabase-js";

export interface RecordedCall {
  table: string;
  op: "select" | "update" | "insert" | "delete" | "rpc";
  values?: unknown;
  filters: Array<[string, unknown]>;
}

export interface TableResult {
  data: unknown;
  error: { message: string; code?: string } | null;
}

type Results = Record<string, TableResult> | ((call: RecordedCall) => TableResult | undefined);

/**
 * Minimal chainable stand-in for the supabase-js query builder. Reads
 * return the configured result (per table/RPC name, or from a resolver that
 * sees the whole call); every call is recorded so tests can assert on what
 * would have been written.
 */
export function createSupabaseStub(results: Results) {
  const calls: RecordedCall[] = [];
  const resolve = (call: RecordedCall): TableResult =>
    (typeof results === "function" ? results(call) : results[call.table]) ?? { data: null, error: null };

  function builderFor(call: RecordedCall) {
    const result = async () => resolve(call);
    const builder = {
      select: () => builder,
      update: (values: unknown) => {
        call.op = "update";
        call.values = values;
        return builder;
      },
      insert: (values: unknown) => {
        call.op = "insert";
        call.values = values;
        return builder;
      },
      delete: () => {
        call.op = "delete";
        return builder;
      },
      eq: (column: string, value: unknown) => {
        call.filters.push([column, value]);
        return builder;
      },
      is: (column: string, value: unknown) => {
        call.filters.push([`${column}:is`, value]);
        return builder;
      },
      in: (column: string, value: unknown) => {
        call.filters.push([`${column}:in`, value]);
        return builder;
      },
      maybeSingle: result,
      single: result,
      then: (resolveFn: (value: TableResult) => unknown, reject?: (reason: unknown) => unknown) =>
        result().then(resolveFn, reject),
    };
    return builder;
  }

  function from(table: string) {
    const call: RecordedCall = { table, op: "select", filters: [] };
    calls.push(call);
    return builderFor(call);
  }

  function rpc(name: string, args?: unknown) {
    const call: RecordedCall = { table: name, op: "rpc", values: args, filters: [] };
    calls.push(call);
    return builderFor(call);
  }

  return { client: { from, rpc } as unknown as SupabaseClient, calls };
}
