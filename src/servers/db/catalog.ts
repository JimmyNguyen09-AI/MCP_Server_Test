// Đọc cấu trúc từ pg_catalog của MỘT schema. Mọi giá trị đi qua tham số $1; không nối chuỗi.
import { finalizeModel, type RawForeignKey, type RawTable } from "@/lib/structure/model";
import type { CheckInfo, ColumnInfo, EnumInfo, IndexInfo, StructureModel, ViewInfo } from "@/lib/structure/types";
import type { DbClient, DbQuery, Row } from "./client";

const q = (text: string): Omit<DbQuery, "params"> => ({ text: text.replace(/\s+/g, " ").trim() });

export const CATALOG_QUERIES = {
  tables: q(`
    SELECT c.relname AS name, obj_description(c.oid, 'pg_class') AS comment, c.reltuples::float8 AS approx_rows
    FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = $1 AND c.relkind IN ('r', 'p') ORDER BY c.relname`),
  columns: q(`
    SELECT c.relname AS table_name, c.relkind AS relkind, a.attnum::int AS num, a.attname AS name,
           format_type(a.atttypid, a.atttypmod) AS type, a.attnotnull AS not_null,
           pg_get_expr(d.adbin, d.adrelid) AS default_expr, col_description(a.attrelid, a.attnum) AS comment,
           a.attidentity AS identity, a.attgenerated AS generated
    FROM pg_attribute a
    JOIN pg_class c ON c.oid = a.attrelid JOIN pg_namespace n ON n.oid = c.relnamespace
    LEFT JOIN pg_attrdef d ON d.adrelid = a.attrelid AND d.adnum = a.attnum
    WHERE n.nspname = $1 AND c.relkind IN ('r', 'p', 'v', 'm') AND a.attnum > 0 AND NOT a.attisdropped
    ORDER BY c.relname, a.attnum`),
  constraints: q(`
    SELECT c.relname AS table_name, con.conname AS name, con.contype AS type,
           (SELECT array_agg(att.attname::text ORDER BY k.ord) FROM unnest(con.conkey) WITH ORDINALITY AS k(attnum, ord)
              JOIN pg_attribute att ON att.attrelid = con.conrelid AND att.attnum = k.attnum) AS columns,
           rc.relname AS ref_table,
           (SELECT array_agg(att.attname::text ORDER BY k.ord) FROM unnest(con.confkey) WITH ORDINALITY AS k(attnum, ord)
              JOIN pg_attribute att ON att.attrelid = con.confrelid AND att.attnum = k.attnum) AS ref_columns,
           con.confdeltype AS on_delete, con.confupdtype AS on_update, pg_get_constraintdef(con.oid) AS definition
    FROM pg_constraint con
    JOIN pg_class c ON c.oid = con.conrelid JOIN pg_namespace n ON n.oid = c.relnamespace
    LEFT JOIN pg_class rc ON rc.oid = con.confrelid
    WHERE n.nspname = $1 AND con.contype IN ('p', 'u', 'f', 'c') AND c.relkind IN ('r', 'p')
    ORDER BY c.relname, con.conname`),
  indexes: q(`
    SELECT c.relname AS table_name, i.relname AS name, ix.indisunique AS is_unique, ix.indisprimary AS is_primary,
           am.amname AS method, pg_get_indexdef(ix.indexrelid) AS definition,
           (SELECT array_agg(att.attname::text ORDER BY k.ord) FROM unnest(ix.indkey::int2[]) WITH ORDINALITY AS k(attnum, ord)
              JOIN pg_attribute att ON att.attrelid = ix.indrelid AND att.attnum = k.attnum WHERE k.attnum > 0) AS columns,
           pg_get_expr(ix.indpred, ix.indrelid) AS predicate
    FROM pg_index ix
    JOIN pg_class c ON c.oid = ix.indrelid JOIN pg_class i ON i.oid = ix.indexrelid
    JOIN pg_namespace n ON n.oid = c.relnamespace JOIN pg_am am ON am.oid = i.relam
    WHERE n.nspname = $1 AND c.relkind IN ('r', 'p') ORDER BY c.relname, i.relname`),
  views: q(`
    SELECT c.relname AS name, obj_description(c.oid, 'pg_class') AS comment, pg_get_viewdef(c.oid, true) AS definition
    FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = $1 AND c.relkind IN ('v', 'm') ORDER BY c.relname`),
  enums: q(`
    SELECT t.typname AS name, array_agg(e.enumlabel::text ORDER BY e.enumsortorder) AS "values", obj_description(t.oid, 'pg_type') AS comment
    FROM pg_type t JOIN pg_enum e ON e.enumtypid = t.oid JOIN pg_namespace n ON n.oid = t.typnamespace
    WHERE n.nspname = $1 GROUP BY t.oid, t.typname ORDER BY t.typname`),
} as const;

/** Tên bảng / view hợp lệ, dùng làm danh sách cho phép cho sample_rows. */
export const RELATION_NAMES_QUERY = q(`
  SELECT c.relname AS name FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
  WHERE n.nspname = $1 AND c.relkind IN ('r', 'p', 'v', 'm') ORDER BY c.relname`);

/** Mảng từ driver có thể là mảng thật hoặc chuỗi "{a,b}". */
export function toStrArray(v: unknown): string[] {
  if (Array.isArray(v)) return v.map(String);
  if (typeof v === "string") {
    const inner = v.replace(/^\{|\}$/g, "");
    return inner === "" ? [] : inner.split(",").map((s) => s.replace(/^"|"$/g, ""));
  }
  return [];
}

const ACTIONS: Record<string, string | undefined> = { a: undefined, r: "RESTRICT", c: "CASCADE", n: "SET NULL", d: "SET DEFAULT" };
const str = (v: unknown): string | undefined => (typeof v === "string" && v !== "" ? v : undefined);

export function buildModelFromRows(schema: string, r: Record<keyof typeof CATALOG_QUERIES, Row[]>): StructureModel {
  const warnings: string[] = [];
  const colsByTable = new Map<string, ColumnInfo[]>();
  const viewCols = new Map<string, ViewInfo["columns"]>();
  for (const row of r.columns) {
    const table = String(row.table_name);
    const relkind = String(row.relkind);
    if (relkind === "v" || relkind === "m") {
      const list = viewCols.get(table) ?? [];
      list.push({ name: String(row.name), type: String(row.type), ...(str(row.comment) ? { comment: str(row.comment) } : {}) });
      viewCols.set(table, list);
      continue;
    }
    const identity = row.identity === "a" || row.identity === "d";
    const generated = row.generated === "s";
    const list = colsByTable.get(table) ?? [];
    list.push({
      name: String(row.name),
      type: String(row.type),
      nullable: row.not_null !== true,
      ...(!identity && !generated && str(row.default_expr) ? { default: str(row.default_expr) } : {}),
      primaryKey: false,
      unique: false,
      ...(str(row.comment) ? { comment: str(row.comment) } : {}),
      ...(identity ? { identity: true } : {}),
      ...(generated && str(row.default_expr) ? { generated: str(row.default_expr) } : {}),
    });
    colsByTable.set(table, list);
  }

  const pk = new Map<string, string[]>();
  const uniques = new Map<string, string[][]>();
  const fks = new Map<string, RawForeignKey[]>();
  const checks = new Map<string, CheckInfo[]>();
  for (const row of r.constraints) {
    const table = String(row.table_name);
    const cols = toStrArray(row.columns);
    switch (row.type) {
      case "p":
        pk.set(table, cols);
        break;
      case "u":
        uniques.set(table, [...(uniques.get(table) ?? []), cols]);
        break;
      case "f":
        fks.set(table, [
          ...(fks.get(table) ?? []),
          {
            name: String(row.name),
            columns: cols,
            refTable: String(row.ref_table),
            refColumns: toStrArray(row.ref_columns),
            ...(ACTIONS[String(row.on_delete)] ? { onDelete: ACTIONS[String(row.on_delete)] } : {}),
            ...(ACTIONS[String(row.on_update)] ? { onUpdate: ACTIONS[String(row.on_update)] } : {}),
          },
        ]);
        break;
      case "c":
        checks.set(table, [
          ...(checks.get(table) ?? []),
          { name: String(row.name), expression: String(row.definition ?? "").replace(/^CHECK\s*/i, "") },
        ]);
        break;
    }
  }

  const idx = new Map<string, IndexInfo[]>();
  for (const row of r.indexes) {
    const table = String(row.table_name);
    idx.set(table, [
      ...(idx.get(table) ?? []),
      {
        name: String(row.name),
        columns: toStrArray(row.columns),
        unique: row.is_unique === true,
        primary: row.is_primary === true,
        method: String(row.method),
        ...(str(row.predicate) ? { predicate: str(row.predicate) } : {}),
        definition: String(row.definition),
      },
    ]);
  }

  const tables: RawTable[] = r.tables.map((row) => {
    const name = String(row.name);
    const approx = Number(row.approx_rows);
    return {
      name,
      schema,
      ...(str(row.comment) ? { comment: str(row.comment) } : {}),
      ...(Number.isFinite(approx) && approx >= 0 ? { approxRows: Math.round(approx) } : {}),
      columns: colsByTable.get(name) ?? [],
      primaryKey: pk.get(name) ?? [],
      uniques: uniques.get(name) ?? [],
      checks: checks.get(name) ?? [],
      foreignKeys: fks.get(name) ?? [],
      indexes: idx.get(name) ?? [],
    };
  });

  const views: ViewInfo[] = r.views.map((row) => ({
    name: String(row.name),
    ...(str(row.comment) ? { comment: str(row.comment) } : {}),
    columns: viewCols.get(String(row.name)) ?? [],
    ...(str(row.definition) ? { definition: str(row.definition)!.trim() } : {}),
  }));

  const enums: EnumInfo[] = r.enums.map((row) => ({
    name: String(row.name),
    values: toStrArray(row.values),
    ...(str(row.comment) ? { comment: str(row.comment) } : {}),
  }));

  return finalizeModel({ source: `schema ${schema} (Postgres)`, schema, tables, views, enums, warnings });
}

/** Nạp toàn bộ cấu trúc của schema bằng MỘT giao dịch READ ONLY (một lượt HTTP). */
export async function loadCatalog(db: DbClient, schema: string): Promise<StructureModel> {
  const keys = Object.keys(CATALOG_QUERIES) as Array<keyof typeof CATALOG_QUERIES>;
  const results = await db.readOnly(keys.map((k) => ({ ...CATALOG_QUERIES[k], params: [schema] })));
  const rows = Object.fromEntries(keys.map((k, i) => [k, results[i] ?? []])) as Record<keyof typeof CATALOG_QUERIES, Row[]>;
  return buildModelFromRows(schema, rows);
}

export async function listRelationNames(db: DbClient, schema: string): Promise<string[]> {
  const [rows] = await db.readOnly([{ ...RELATION_NAMES_QUERY, params: [schema] }]);
  return (rows ?? []).map((r) => String(r.name));
}
