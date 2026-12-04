import { quoteIdent } from "@/servers/db/sql-guard";
import type { Cell, Row } from "./types";

/** Chuỗi SQL cho một giá trị. Giá trị do script giả lập sinh ra (không phải đầu vào người dùng) nhưng vẫn thoát đầy đủ. */
export function sqlLiteral(v: Cell): string {
  if (v === null) return "NULL";
  if (typeof v === "boolean") return v ? "true" : "false";
  if (typeof v === "number") {
    if (!Number.isFinite(v)) throw new Error("số không hữu hạn");
    return String(v);
  }
  if (typeof v === "string") return quoteString(v);
  if (Array.isArray(v) && v.every((x) => typeof x === "string")) {
    return v.length === 0 ? "ARRAY[]::text[]" : `ARRAY[${(v as string[]).map(quoteString).join(", ")}]::text[]`;
  }
  return `${quoteString(JSON.stringify(v))}::jsonb`;
}

function quoteString(s: string): string {
  if (s.includes("\u0000")) throw new Error("chuỗi chứa NUL");
  return `'${s.replaceAll("'", "''")}'`;
}

/** Các câu INSERT nhiều dòng (mỗi câu ≤ `batch` dòng). Cột lấy theo dòng đầu tiên. */
export function insertStatements(table: string, rows: Row[], batch = 200): string[] {
  if (rows.length === 0) return [];
  const cols = Object.keys(rows[0]);
  const head = `INSERT INTO ${quoteIdent(table)} (${cols.map(quoteIdent).join(", ")}) VALUES `;
  const out: string[] = [];
  for (let i = 0; i < rows.length; i += batch) {
    const values = rows.slice(i, i + batch).map((r) => `(${cols.map((c) => sqlLiteral(r[c] ?? null)).join(", ")})`);
    out.push(head + values.join(", "));
  }
  return out;
}
