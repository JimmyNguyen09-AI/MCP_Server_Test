import type {
  CheckInfo,
  ColumnInfo,
  EnumInfo,
  IndexInfo,
  ManyToMany,
  Relation,
  StructureModel,
  TableDetail,
  ViewInfo,
} from "./types";

// ----- Đầu vào thô của hai bộ nạp (DDL / catalog) -----
export interface RawForeignKey {
  name?: string;
  columns: string[];
  refTable: string;
  refColumns: string[];
  onDelete?: string;
  onUpdate?: string;
}
export interface RawTable {
  name: string;
  schema?: string;
  comment?: string;
  approxRows?: number;
  columns: ColumnInfo[];
  primaryKey: string[];
  uniques?: string[][];
  checks?: CheckInfo[];
  foreignKeys?: RawForeignKey[];
  indexes?: IndexInfo[];
}
export interface RawModel {
  source: string;
  schema?: string;
  tables: RawTable[];
  views: ViewInfo[];
  enums: EnumInfo[];
  warnings: string[];
}

// ----- Tiện ích chữ -----
/** Bỏ dấu tiếng Việt, đ → d, chữ thường: để tìm "nhan vien" ra "Nhân viên". */
export function foldVi(s: string): string {
  return s
    .normalize("NFD")
    .replace(/\p{M}+/gu, "")
    .replace(/đ/g, "d")
    .replace(/Đ/g, "d")
    .toLowerCase();
}

/** Thẻ nhóm ở đầu comment: "[Nhân sự] Phòng ban." → { group, description }. */
export function parseGroupTag(comment: string | undefined): { group?: string; description?: string } {
  if (comment === undefined) return {};
  const m = /^\[([^\]]+)\]\s*([\s\S]*)$/.exec(comment.trim());
  if (!m || m[1].trim() === "") return { description: comment.trim() };
  return { group: m[1].trim(), description: m[2].trim() || undefined };
}

function levenshtein(a: string, b: string): number {
  if (a === b) return 0;
  const prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    let diag = prev[0];
    prev[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const tmp = prev[j];
      prev[j] = Math.min(prev[j] + 1, prev[j - 1] + 1, diag + (a[i - 1] === b[j - 1] ? 0 : 1));
      diag = tmp;
    }
  }
  return prev[b.length];
}

/** Gợi ý tên gần đúng (tối đa 5): chứa chuỗi tìm trước, rồi theo khoảng cách chỉnh sửa. */
export function suggestNames(names: readonly string[], query: string, max = 5): string[] {
  const q = foldVi(query).replace(/["'`]/g, "").trim();
  if (q === "" || q.length > 128) return [];
  const threshold = Math.max(2, Math.floor(q.length / 3));
  const scored: Array<{ name: string; rank: number; dist: number }> = [];
  for (const name of names) {
    const f = foldVi(name);
    if (f.includes(q)) scored.push({ name, rank: 0, dist: Math.abs(f.length - q.length) });
    else {
      const d = levenshtein(f, q);
      if (d <= threshold) scored.push({ name, rank: 1, dist: d });
    }
  }
  scored.sort((x, y) => x.rank - y.rank || x.dist - y.dist || x.name.localeCompare(y.name));
  return scored.slice(0, max).map((s) => s.name);
}

// ----- Dựng mô hình -----
const unquote = (s: string) => s.replace(/^["`\[]|["`\]]$/g, "");

export function finalizeModel(raw: RawModel): StructureModel {
  const warnings = [...raw.warnings];
  const byLower = new Map(raw.tables.map((t) => [t.name.toLowerCase(), t.name]));
  const enumByName = new Map(raw.enums.map((e) => [e.name.toLowerCase(), e]));

  const tables: TableDetail[] = raw.tables.map((t) => {
    const { group, description } = parseGroupTag(t.comment);
    const pk = new Set(t.primaryKey);
    const singleUnique = new Set((t.uniques ?? []).filter((u) => u.length === 1).map((u) => u[0]));
    const columns = t.columns.map((c): ColumnInfo => {
      const base = c.type.replace(/\[\]$/, "").replace(/^[\w"]+\./, "").replace(/"/g, "").toLowerCase();
      const en = enumByName.get(base);
      return {
        ...c,
        primaryKey: c.primaryKey || pk.has(c.name),
        nullable: pk.has(c.name) ? false : c.nullable,
        unique: c.unique || singleUnique.has(c.name),
        ...(en ? { enumValues: en.values } : {}),
      };
    });
    const colNullable = new Map(columns.map((c) => [c.name, c.nullable]));
    const foreignKeys = (t.foreignKeys ?? []).map((fk) => {
      const resolved = byLower.has(fk.refTable.toLowerCase());
      if (!resolved) warnings.push(`Khoá ngoại của bảng ${t.name} trỏ tới bảng không có trong nguồn: ${fk.refTable}.`);
      return {
        ...(fk.name ? { name: fk.name } : {}),
        columns: fk.columns,
        refTable: resolved ? byLower.get(fk.refTable.toLowerCase())! : fk.refTable,
        refColumns: fk.refColumns,
        nullable: fk.columns.every((c) => colNullable.get(c) !== false),
        ...(fk.onDelete ? { onDelete: fk.onDelete } : {}),
        ...(fk.onUpdate ? { onUpdate: fk.onUpdate } : {}),
        ...(resolved ? {} : { unresolved: true }),
      };
    });
    const fkCols = new Set(foreignKeys.flatMap((f) => f.columns));
    const junction = t.primaryKey.length >= 2 && foreignKeys.length >= 2 && t.primaryKey.every((c) => fkCols.has(c));
    return {
      name: t.name,
      ...(t.schema ? { schema: t.schema } : {}),
      ...(t.comment ? { comment: t.comment } : {}),
      ...(group ? { group } : {}),
      ...(description ? { description } : {}),
      columns,
      primaryKey: t.primaryKey,
      uniques: t.uniques ?? [],
      checks: t.checks ?? [],
      foreignKeys,
      referencedBy: [],
      ...(t.indexes ? { indexes: t.indexes } : {}),
      ...(t.approxRows !== undefined ? { approxRows: t.approxRows } : {}),
      ...(junction ? { junction: true } : {}),
    };
  });

  const byName = new Map(tables.map((t) => [t.name, t]));
  for (const t of tables) {
    for (const fk of t.foreignKeys) {
      byName.get(fk.refTable)?.referencedBy.push({
        table: t.name,
        columns: fk.columns,
        refColumns: fk.refColumns,
        ...(fk.name ? { name: fk.name } : {}),
        nullable: fk.nullable,
      });
    }
  }

  const views = raw.views.map((v) => {
    const { group, description } = parseGroupTag(v.comment);
    return { ...v, ...(group ? { group } : {}), ...(description ? { description } : {}) };
  });

  return { source: raw.source, ...(raw.schema ? { schema: raw.schema } : {}), tables, views, enums: raw.enums, warnings };
}

/** Tìm bảng theo tên: khớp đúng, hoặc không phân biệt hoa thường khi duy nhất; bỏ ngoặc kép và tiền tố schema. */
export function findTable(model: StructureModel, input: string): TableDetail | undefined {
  const parts = input.trim().split(".").map(unquote);
  const name = parts[parts.length - 1];
  if (!name) return undefined;
  const exact = model.tables.find((t) => t.name === name);
  if (exact) return exact;
  const ci = model.tables.filter((t) => t.name.toLowerCase() === name.toLowerCase());
  return ci.length === 1 ? ci[0] : undefined;
}

export function findView(model: StructureModel, input: string): ViewInfo | undefined {
  const parts = input.trim().split(".").map(unquote);
  const name = parts[parts.length - 1];
  const exact = model.views.find((v) => v.name === name);
  if (exact) return exact;
  const ci = model.views.filter((v) => v.name.toLowerCase() === name.toLowerCase());
  return ci.length === 1 ? ci[0] : undefined;
}

export function buildRelations(model: StructureModel): Relation[] {
  const out: Relation[] = [];
  for (const t of model.tables) {
    const pk = new Set(t.primaryKey);
    for (const fk of t.foreignKeys) {
      const sameSet = (cols: string[]) => cols.length === fk.columns.length && fk.columns.every((c) => cols.includes(c));
      const oneToOne = sameSet(t.primaryKey) || t.uniques.some(sameSet) || (fk.columns.length === 1 && pk.size === 1 && pk.has(fk.columns[0]));
      out.push({
        ...(fk.name ? { name: fk.name } : {}),
        from: { table: t.name, columns: fk.columns },
        to: { table: fk.refTable, columns: fk.refColumns },
        nullable: fk.nullable,
        ...(fk.onDelete ? { onDelete: fk.onDelete } : {}),
        ...(fk.onUpdate ? { onUpdate: fk.onUpdate } : {}),
        cardinality: oneToOne ? "one-to-one" : "many-to-one",
        ...(t.junction ? { junction: true } : {}),
        ...(fk.unresolved ? { unresolved: true } : {}),
      });
    }
  }
  return out;
}

export function buildManyToMany(model: StructureModel): ManyToMany[] {
  const out: ManyToMany[] = [];
  for (const t of model.tables) {
    if (!t.junction) continue;
    const targets = [...new Set(t.foreignKeys.filter((f) => !f.unresolved).map((f) => f.refTable))];
    for (let i = 0; i < targets.length; i++) for (let j = i + 1; j < targets.length; j++) out.push({ via: t.name, a: targets[i], b: targets[j] });
  }
  return out;
}

/** Các bảng trong bán kính `depth` quanh `start` (đồ thị vô hướng). Luôn gồm `start`. */
export function neighborhood(relations: readonly Relation[], start: string, depth: number): Set<string> {
  const adj = new Map<string, Set<string>>();
  const link = (a: string, b: string) => {
    if (!adj.has(a)) adj.set(a, new Set());
    adj.get(a)!.add(b);
  };
  for (const r of relations) {
    link(r.from.table, r.to.table);
    link(r.to.table, r.from.table);
  }
  const seen = new Set([start]);
  let frontier = [start];
  for (let d = 0; d < depth && frontier.length > 0; d++) {
    const next: string[] = [];
    for (const t of frontier) {
      for (const n of adj.get(t) ?? []) {
        if (!seen.has(n)) {
          seen.add(n);
          next.push(n);
        }
      }
    }
    frontier = next;
  }
  return seen;
}
