import type { DocumentByInfo, GenericTableInfo, OrderedQuery, Query, QueryInitializer } from "convex/server";
import { ConvexError, getConvexSize, type Value } from "convex/values";
import type { DatabaseReader, QueryCtx } from "../../_generated/server";

export const CLASS_RESULT_READ_LIMITS = {
  documentsRead: 16_000,
  databaseQueries: 2_000,
  bytesRead: 8 * 1024 * 1024,
};

export class ClassResultReadBudgetExceeded extends ConvexError<string> {}

// Keep one counter for the mandatory roster evidence and optional live calculation.
// Stop scans at the first over-budget document, rather than metering an array after it is loaded.
export function withClassResultReadBudget(ctx: QueryCtx, message = "Class results exceed the atomic read budget; reconcile before release"): QueryCtx {
  let documentsRead = 0;
  let databaseQueries = 0;
  let bytesRead = 0;
  let tail = Promise.resolve();
  const exceeded = () => new ClassResultReadBudgetExceeded(message);
  function check() {
    if (documentsRead >= CLASS_RESULT_READ_LIMITS.documentsRead ||
        bytesRead >= CLASS_RESULT_READ_LIMITS.bytesRead) throw exceeded();
  }
  function openRead() {
    check();
    if (databaseQueries >= CLASS_RESULT_READ_LIMITS.databaseQueries) throw exceeded();
    databaseQueries++;
  }
  function read<T>(load: () => Promise<T>, document: (value: T) => Value | undefined): Promise<T> {
    // Serializing individual reads prevents a parallel batch of large documents
    // from overshooting the byte limit before any of the results can be counted.
    const next = tail.then(async () => {
      check();
      const value = await load();
      const doc = document(value);
      if (doc !== undefined && doc !== null) {
        documentsRead++;
        bytesRead += getConvexSize(doc);
        if (bytesRead > CLASS_RESULT_READ_LIMITS.bytesRead) throw exceeded();
      }
      return value;
    });
    tail = next.then(() => undefined, () => undefined);
    return next;
  }
  function budgetQuery<Table extends GenericTableInfo>(source: QueryInitializer<Table>): QueryInitializer<Table>;
  function budgetQuery<Table extends GenericTableInfo>(source: Query<Table>): Query<Table>;
  function budgetQuery<Table extends GenericTableInfo>(source: OrderedQuery<Table>): OrderedQuery<Table>;
  function budgetQuery<Table extends GenericTableInfo>(source: OrderedQuery<Table>): OrderedQuery<Table> {
    async function* iterate() {
      openRead();
      const iterator = source[Symbol.asyncIterator]();
      try {
        while (true) {
          const next = await read(() => iterator.next(), row => row.done ? undefined : row.value);
          if (next.done) return;
          yield next.value;
        }
      } finally {
        await iterator.return?.();
      }
    }
    async function take(limit: number) {
      const rows: DocumentByInfo<Table>[] = [];
      if (limit > 0) for await (const row of iterate()) {
        rows.push(row);
        if (rows.length === limit) break;
      }
      return rows;
    }
    return new Proxy(source, {
      get(_target, key) {
        switch (key) {
          case "withIndex": return (...args: Parameters<QueryInitializer<Table>["withIndex"]>) =>
            budgetQuery((source as QueryInitializer<Table>).withIndex(...args));
          case "order": return (order: "asc" | "desc") => budgetQuery((source as Query<Table>).order(order));
          case Symbol.asyncIterator: return iterate;
          case "take": return take;
          case "collect": return () => take(Infinity);
          case "first": return async () => (await take(1))[0] ?? null;
          case "unique": return async () => {
            const rows = await take(2);
            if (rows.length > 1) throw new ConvexError("Expected a unique class result record");
            return rows[0] ?? null;
          };
          // Filters can scan rows that are invisible to this counter.
          default: throw new Error(`Unsupported budgeted class result query method: ${String(key)}`);
        }
      },
    });
  }
  const db: DatabaseReader = new Proxy(ctx.db, {
    get(target, key) {
      switch (key) {
        case "get": return (...args: Parameters<DatabaseReader["get"]>) => {
          openRead();
          return read(() => target.get(...args), doc => doc);
        };
        case "query": return (table: Parameters<DatabaseReader["query"]>[0]) => budgetQuery(target.query(table));
        default: throw new Error(`Unsupported budgeted class result database method: ${String(key)}`);
      }
    },
  });
  return { ...ctx, db };
}
