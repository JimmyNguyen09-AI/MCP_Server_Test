import { neon, types } from "@neondatabase/serverless";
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
/** Tối đa 3 lần thử (chờ 0,8 s rồi 1,6 s) khi lỗi kết nối: gói miễn phí vừa ngủ dậy có thể cần vài giây. */
const MAX_ATTEMPTS = 3;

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

/** date, time, timestamp, timestamptz, timetz, interval: giữ nguyên chuỗi của Postgres (driver mặc định đổi thành Date theo múi giờ máy chủ). */
// Driver 1.2.2: trong transaction(), `types` chỉ có tác dụng khi truyền ở TỪNG câu (tham số thứ ba của txn.query), không lấy từ neon() hay từ tuỳ chọn của transaction().
const RAW_TEXT_OIDS = new Set([1082, 1083, 1114, 1184, 1186, 1266]);
const QUERY_OPTIONS = {
  types: {
    getTypeParser: (oid: number, format?: "text" | "binary") => (RAW_TEXT_OIDS.has(oid) ? (v: string) => v : types.getTypeParser(oid, format)),
  },
};

/** Bản thật: `neon()` qua HTTP, `sql.transaction` với readOnly. `channel_binding` trong chuỗi kết nối được bỏ qua ở đường HTTP. */
export function createNeonClient(
  env: Pick<Env, "databaseUrl" | "dbSchema">,
  neonFactory: NeonFactory = neon,
  opts: { retryDelayMs?: number } = {},
): DbClient {
  const retryDelayMs = opts.retryDelayMs ?? 800;
  return {
    async readOnly(queries, opts = {}) {
      if (!env.databaseUrl) throw new DbUnavailableError("Chưa cấu hình cơ sở dữ liệu (thiếu DATABASE_URL).");
      const timeoutMs = opts.timeoutMs ?? DEFAULT_TIMEOUT_MS;
      const prelude: DbQuery[] = [
        { text: "SELECT set_config('statement_timeout', $1, true)", params: [String(timeoutMs)] },
        { text: "SELECT set_config('idle_in_transaction_session_timeout', $1, true)", params: [String(timeoutMs)] },
        { text: "SELECT set_config('search_path', $1, true)", params: [env.dbSchema] },
      ];
      // Gói miễn phí tự ngủ sau 5 phút rảnh: lời gọi đầu có thể lỗi mạng ("fetch failed") khi compute đang thức dậy.
      // Chỉ thử lại lỗi KẾT NỐI (an toàn vì mọi truy vấn đều chỉ-đọc); không thử lại lỗi SQL hay hết giờ.
      for (let attempt = 1; ; attempt++) {
        try {
          const sql = neonFactory(env.databaseUrl);
          const results = await sql.transaction((txn) => [...prelude, ...queries].map((q) => (txn as unknown as { query(t: string, p: unknown[], o: unknown): never }).query(q.text, q.params ?? [], QUERY_OPTIONS)), {
            readOnly: true,
            fetchOptions: { signal: AbortSignal.timeout(timeoutMs + 3000) },

          });
          return (results as Row[][]).slice(prelude.length);
        } catch (err) {
          const mapped = mapDbError(err, env);
          if (attempt >= MAX_ATTEMPTS || !(mapped instanceof DbUnavailableError)) throw mapped;
          await new Promise((resolve) => setTimeout(resolve, retryDelayMs * attempt));
        }
      }
    },
  };
}
