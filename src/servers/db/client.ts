import { neon } from "@neondatabase/serverless";
import type { Env } from "@/lib/env";
import { connectionSecrets, maskHost, redact } from "@/lib/redact";

export type Row = Record<string, unknown>;
export interface DbQuery {
  text: string;
  params?: unknown[];
}

/** Giao diện duy nhất để chạm vào Postgres. Mọi lời gọi chạy trong MỘT giao dịch READ ONLY. */
export interface DbClient {
  readOnly(queries: DbQuery[], opts?: { timeoutMs?: number }): Promise<Row[][]>;
}

/** Không kết nối được / chưa cấu hình. Thông điệp đã gỡ bí mật. */
export class DbUnavailableError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "DbUnavailableError";
  }
}
/** Postgres trả lỗi SQL (có mã SQLSTATE). Thông điệp đã gỡ bí mật. */
export class DbQueryError extends Error {
  constructor(
    message: string,
    public readonly sqlState?: string,
  ) {
    super(message);
    this.name = "DbQueryError";
  }
}

export const DEFAULT_TIMEOUT_MS = 5000;

export function mapDbError(err: unknown, env: Pick<Env, "databaseUrl">): DbUnavailableError | DbQueryError {
  const secrets = connectionSecrets(env.databaseUrl);
  const e = err as { name?: string; code?: unknown; message?: unknown };
  const code = typeof e?.code === "string" ? e.code : undefined;
  const raw = typeof e?.message === "string" ? e.message : "";
  if (e?.name === "TimeoutError" || e?.name === "AbortError") return new DbQueryError("Hết giờ chờ cơ sở dữ liệu.");
  if (code === "57014") return new DbQueryError("Truy vấn bị huỷ vì quá 5 giây (statement_timeout).", code);
  if (code && /^[0-9A-Z]{5}$/.test(code)) {
    const firstLine = redact(raw, secrets).split("\n")[0].slice(0, 300);
    return new DbQueryError(firstLine || "Lỗi truy vấn.", code);
  }
  return new DbUnavailableError(
    `Không kết nối được tới cơ sở dữ liệu (${typeof e?.name === "string" ? e.name : "lỗi"}${code ? `, mã ${code.slice(0, 20)}` : ""}; host ${maskHost(env.databaseUrl)}).`,
  );
}

type NeonFactory = typeof neon;

/** Bản thật: `neon()` qua HTTP, `sql.transaction` với readOnly. `channel_binding` trong chuỗi kết nối được bỏ qua ở đường HTTP. */
export function createNeonClient(env: Pick<Env, "databaseUrl" | "dbSchema">, neonFactory: NeonFactory = neon): DbClient {
  return {
    async readOnly(queries, opts = {}) {
      if (!env.databaseUrl) throw new DbUnavailableError("Chưa cấu hình cơ sở dữ liệu (thiếu DATABASE_URL).");
      const timeoutMs = opts.timeoutMs ?? DEFAULT_TIMEOUT_MS;
      const prelude: DbQuery[] = [
        { text: "SELECT set_config('statement_timeout', $1, true)", params: [String(timeoutMs)] },
        { text: "SELECT set_config('idle_in_transaction_session_timeout', $1, true)", params: [String(timeoutMs)] },
        { text: "SELECT set_config('search_path', $1, true)", params: [env.dbSchema] },
      ];
      try {
        const sql = neonFactory(env.databaseUrl);
        const results = await sql.transaction((txn) => [...prelude, ...queries].map((q) => txn.query(q.text, q.params ?? [])), {
          readOnly: true,
          fetchOptions: { signal: AbortSignal.timeout(timeoutMs + 3000) },
        });
        return (results as Row[][]).slice(prelude.length);
      } catch (err) {
        throw mapDbError(err, env);
      }
    },
  };
}
