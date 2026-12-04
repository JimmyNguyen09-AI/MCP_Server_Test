// Phần THUẦN của script seed: kiểm database đích và dựng chuỗi lệnh. Không chạm DB (kiểm bằng test).
import { parseDdl, splitSqlStatements } from "@/servers/schema/ddl-parser";
import { quoteIdent } from "@/servers/db/sql-guard";
import { insertStatements } from "./mock/sql";
import type { Dataset } from "./mock/types";

export const MOCK_MARKER = "JN MCP mock data v1";
const SCHEMA_NAME = /^[a-z_][a-z0-9_]{0,62}$/;

export interface SchemaInfo {
  name: string;
  relations: number;
  sequences: number;
  functions: number;
  enums: number;
  comment: string | null;
}
export interface DbSnapshot {
  schemas: SchemaInfo[];
}
export type SeedPlan =
  | { action: "create" | "replace"; reason: string }
  | { action: "stop"; reason: string; foreign: string[] };

export interface Stmt {
  text: string;
  params?: unknown[];
}

/** Schema hệ thống của Postgres / Neon: không tính là "thứ lạ". */
const SYSTEM = (name: string) => name === "information_schema" || name.startsWith("pg_") || name === "neon" || name === "neon_auth";

/** Quyết định hành động từ ảnh chụp trạng thái (chỉ đọc) của database đích. KHÔNG bao giờ gợi ý xoá thứ không phải của mình. */
export function planSeed(snapshot: DbSnapshot, schema = "jn_mock"): SeedPlan {
  const foreign: string[] = [];
  let mock: SchemaInfo | undefined;
  for (const s of snapshot.schemas) {
    if (SYSTEM(s.name)) continue;
    if (s.name === schema) {
      mock = s;
      continue;
    }
    const empty = s.relations === 0 && s.sequences === 0 && s.functions === 0 && s.enums === 0;
    if (s.name === "public" && empty) continue;
    foreign.push(s.name);
  }
  if (foreign.length > 0) {
    return { action: "stop", foreign, reason: `Database đích có schema ngoài ${schema}: ${foreign.join(", ")}. Dừng, không ghi và không xoá gì.` };
  }
  if (!mock) return { action: "create", reason: `Database trống: tạo schema ${schema}.` };
  if (mock.comment === MOCK_MARKER) return { action: "replace", reason: `Schema ${schema} có dấu "${MOCK_MARKER}" (của script này): thay mới.` };
  return { action: "stop", foreign: [schema], reason: `Schema ${schema} đã có nhưng KHÔNG mang dấu "${MOCK_MARKER}" nên không phải của script này. Dừng, không ghi và không xoá gì.` };
}

export interface SeedInput {
  ddl: string;
  data: Dataset;
  post: string[];
  order: readonly string[];
  schema: string;
}

/** Chuỗi lệnh chạy trong MỘT giao dịch. Chỉ chạm schema đích; DROP chỉ khi `replace` (schema có dấu của ta). */
export function buildSeedStatements(plan: SeedPlan, input: SeedInput): Stmt[] {
  if (plan.action === "stop") throw new Error("Kế hoạch là DỪNG: không dựng lệnh ghi.");
  if (!SCHEMA_NAME.test(input.schema)) throw new Error("Tên schema không hợp lệ.");
  const schema = quoteIdent(input.schema);
  const out: Stmt[] = [];
  if (plan.action === "replace") out.push({ text: `DROP SCHEMA ${schema} CASCADE` });
  out.push({ text: `CREATE SCHEMA ${schema}` });
  out.push({ text: `COMMENT ON SCHEMA ${schema} IS '${MOCK_MARKER}'` });
  out.push({ text: "SELECT set_config('search_path', $1, true)", params: [`${input.schema}, pg_catalog`] });
  for (const text of splitSqlStatements(input.ddl)) out.push({ text });
  for (const table of input.order) for (const text of insertStatements(table, input.data[table] ?? [])) out.push({ text });
  for (const text of input.post) out.push({ text });
  const identityTables = parseDdl(input.ddl).tables.filter((t) => t.columns.some((c) => c.name === "id" && c.identity));
  for (const t of identityTables) {
    if ((input.data[t.name] ?? []).length === 0) continue;
    out.push({ text: `SELECT setval(pg_get_serial_sequence('${t.name}', 'id'), (SELECT max(id) FROM ${quoteIdent(t.name)}))` });
  }
  for (const table of input.order) out.push({ text: `ANALYZE ${quoteIdent(table)}` });
  return out;
}
