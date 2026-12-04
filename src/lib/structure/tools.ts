import type { CallToolResult, McpServer } from "@modelcontextprotocol/server";
import * as z from "zod/v4";
import { LIMITS } from "@/lib/mcp/limits";
import { byteLength, capList, errorResult, jsonResult, type ToolErrorCode } from "@/lib/mcp/result";
import { buildManyToMany, buildRelations, findTable, findView, foldVi, neighborhood, suggestNames } from "./model";
import type { StructureModel, TableSummary } from "./types";

/** Nguồn ném lỗi này để công cụ trả đúng mã và thông điệp (đã được viết sạch, không chứa bí mật). */
export class StructureError extends Error {
  constructor(
    public readonly code: ToolErrorCode,
    message: string,
  ) {
    super(message);
    this.name = "StructureError";
  }
}

export interface StructureToolsOptions {
  load(args: { ddl?: string }): StructureModel | Promise<StructureModel>;
  /** Thêm tham số `ddl` (văn bản truyền thẳng) vào mọi công cụ. */
  inline: boolean;
}

const READ_ONLY = { readOnlyHint: true, openWorldHint: false } as const;
/** Chừa chỗ cho các trường ngoài danh sách (tóm tắt, nguồn, cảnh báo…). */
const LIST_BUDGET = LIMITS.MAX_RESULT_BYTES - 6144;
const NO_GROUP = "(không nhóm)";

export function registerStructureTools(server: McpServer, opts: StructureToolsOptions): void {
  const ddlField = z
    .string()
    .max(LIMITS.MAX_INLINE_CHARS)
    .optional()
    .describe(`Văn bản DDL (SQL CREATE TABLE…) dùng thay tệp mẫu, tối đa ${LIMITS.MAX_INLINE_CHARS} ký tự; không được lưu.`);
  // Khi inline=false tham số không có trong schema nên args.ddl luôn undefined (ép kiểu để các công cụ dùng chung một dạng).
  const inlineShape = (opts.inline ? { ddl: ddlField } : {}) as { ddl: typeof ddlField };
  const name = z.string().min(1).max(LIMITS.MAX_NAME_CHARS).describe("Tên bảng (không phân biệt hoa thường).");

  async function withModel(args: { ddl?: string }, run: (m: StructureModel) => CallToolResult): Promise<CallToolResult> {
    try {
      const model = await opts.load(opts.inline && args.ddl !== undefined ? { ddl: args.ddl } : {});
      return run(model);
    } catch (err) {
      if (err instanceof StructureError) return errorResult(err.code, err.message);
      return errorResult("source_unavailable", "Không đọc được nguồn cấu trúc.");
    }
  }

  const notFound = (kind: "bảng" | "view", input: string, names: string[]) =>
    errorResult("not_found", `Không có ${kind} tên "${input.slice(0, 60)}".`, { suggestions: suggestNames(names, input) });

  // ---- list_tables ----
  server.registerTool(
    "list_tables",
    {
      title: "Liệt kê bảng",
      description:
        "Liệt kê các bảng (kèm nhóm, mô tả lấy từ comment, số cột, khoá chính, số dòng ước tính). " +
        "Lọc bằng filter (chữ trong tên hoặc mô tả, không phân biệt dấu) và group; phân trang bằng limit/offset. Chỉ trả cấu trúc, không có dữ liệu.",
      inputSchema: z.object({
        filter: z.string().max(100).optional().describe("Chữ cần tìm trong tên hoặc mô tả bảng."),
        group: z.string().max(60).optional().describe('Tên nhóm (mảng), ví dụ "Nhân sự"; "(không nhóm)" cho bảng chưa có nhóm.'),
        limit: z.number().int().min(1).max(LIMITS.LIST_MAX_LIMIT).optional().describe(`Mặc định ${LIMITS.LIST_DEFAULT_LIMIT}.`),
        offset: z.number().int().min(0).optional(),
        ...inlineShape,
      }),
      annotations: READ_ONLY,
    },
    (args) =>
      withModel(args, (m) => {
        const f = args.filter ? foldVi(args.filter) : undefined;
        const g = args.group ? foldVi(args.group) : undefined;
        const matched = m.tables.filter((t) => {
          if (g !== undefined && foldVi(t.group ?? NO_GROUP) !== g) return false;
          if (f !== undefined && !foldVi(`${t.name} ${t.description ?? t.comment ?? ""}`).includes(f)) return false;
          return true;
        });
        const offset = args.offset ?? 0;
        const limit = args.limit ?? LIMITS.LIST_DEFAULT_LIMIT;
        const page: TableSummary[] = matched.slice(offset, offset + limit).map((t) => ({
          name: t.name,
          ...(t.group ? { group: t.group } : {}),
          ...(t.description ? { description: t.description } : {}),
          columns: t.columns.length,
          primaryKey: t.primaryKey,
          ...(t.approxRows !== undefined ? { approxRows: t.approxRows } : {}),
          ...(t.junction ? { junction: true } : {}),
        }));
        const capped = capList(page, LIST_BUDGET);
        const end = offset + capped.items.length;
        const hasMore = end < matched.length;
        const groups = new Set(matched.map((t) => t.group ?? NO_GROUP));
        const summary =
          `${matched.length} bảng${args.filter || args.group ? " khớp bộ lọc" : ""} thuộc ${groups.size} nhóm` +
          (capped.items.length > 0 ? `; hiển thị ${offset + 1}–${end}.` : ".");
        return jsonResult({
          source: m.source,
          summary,
          total: matched.length,
          offset,
          tables: capped.items,
          ...(hasMore ? { nextOffset: end } : {}),
          ...(capped.truncated ? { truncated: true } : {}),
          ...(m.warnings.length ? { warnings: m.warnings.slice(0, 20) } : {}),
        });
      }),
  );

  // ---- describe_table ----
  server.registerTool(
    "describe_table",
    {
      title: "Mô tả bảng",
      description:
        "Mô tả một bảng: cột (kiểu, NOT NULL, mặc định, enum, comment), khoá chính, UNIQUE, CHECK, chỉ mục, khoá ngoại ĐI (từ bảng này) và ĐẾN (bảng khác trỏ vào đây). Chỉ cấu trúc.",
      inputSchema: z.object({ name, ...inlineShape }),
      annotations: READ_ONLY,
    },
    (args) =>
      withModel(args, (m) => {
        const t = findTable(m, args.name);
        if (!t) return notFound("bảng", args.name, m.tables.map((x) => x.name));
        const cols = capList(t.columns, 40_000);
        const idx = capList(t.indexes ?? [], 8_000);
        const fks = capList(t.foreignKeys, 6_000);
        const refs = capList(t.referencedBy, 6_000);
        const checks = capList(t.checks, 3_000);
        const summary =
          `${t.name}: ${t.columns.length} cột, khoá chính (${t.primaryKey.join(", ") || "không có"}), ` +
          `${t.foreignKeys.length} khoá ngoại đi, ${t.referencedBy.length} khoá ngoại đến` +
          (t.junction ? ", bảng nối nhiều-nhiều." : ".");
        return jsonResult({
          source: m.source,
          summary,
          name: t.name,
          ...(t.schema ? { schema: t.schema } : {}),
          ...(t.group ? { group: t.group } : {}),
          ...(t.description ? { description: t.description } : {}),
          ...(t.approxRows !== undefined ? { approxRows: t.approxRows } : {}),
          ...(t.junction ? { junction: true } : {}),
          columns: cols.items,
          ...(cols.truncated ? { columnsTruncated: true, columnsTotal: cols.total } : {}),
          primaryKey: t.primaryKey,
          uniques: t.uniques,
          checks: checks.items,
          foreignKeys: fks.items,
          referencedBy: refs.items,
          ...(t.indexes ? { indexes: idx.items } : {}),
        });
      }),
  );

  // ---- list_relations ----
  server.registerTool(
    "list_relations",
    {
      title: "Liệt kê quan hệ khoá ngoại",
      description:
        "Liệt kê các cạnh khoá ngoại (bảng → bảng, cột, tên ràng buộc, có cho NULL không, nhiều-một hay một-một) và quan hệ nhiều-nhiều suy ra từ bảng nối. " +
        "Có thể giới hạn quanh một bảng (table) với độ sâu depth 1–3.",
      inputSchema: z.object({
        table: name.optional().describe("Chỉ lấy quan hệ quanh bảng này."),
        depth: z.number().int().min(1).max(3).optional().describe("Độ sâu quanh bảng (mặc định 1 = chỉ cạnh chạm bảng)."),
        limit: z.number().int().min(1).max(500).optional().describe("Số cạnh tối đa (mặc định 200)."),
        ...inlineShape,
      }),
      annotations: READ_ONLY,
    },
    (args) =>
      withModel(args, (m) => {
        let relations = buildRelations(m);
        let manyToMany = buildManyToMany(m);
        let center: string | undefined;
        const depth = args.depth ?? 1;
        if (args.table !== undefined) {
          const t = findTable(m, args.table);
          if (!t) return notFound("bảng", args.table, m.tables.map((x) => x.name));
          center = t.name;
          const near = neighborhood(relations, t.name, depth - 1);
          relations = relations.filter((r) => near.has(r.from.table) || near.has(r.to.table));
          const nodes = neighborhood(buildRelations(m), t.name, depth);
          manyToMany = manyToMany.filter((x) => nodes.has(x.a) || nodes.has(x.b) || nodes.has(x.via));
        }
        const limit = args.limit ?? 200;
        const sliced = relations.slice(0, limit);
        const capped = capList(sliced, LIST_BUDGET);
        const truncated = capped.items.length < relations.length;
        return jsonResult({
          source: m.source,
          summary:
            `${relations.length} quan hệ khoá ngoại` +
            (center ? ` quanh ${center} (độ sâu ${depth})` : "") +
            `, ${manyToMany.length} quan hệ nhiều-nhiều suy ra.` +
            (truncated ? ` Hiển thị ${capped.items.length}.` : ""),
          ...(center ? { table: center, depth } : {}),
          total: relations.length,
          relations: capped.items,
          manyToMany,
          ...(truncated ? { truncated: true } : {}),
        });
      }),
  );

  // ---- list_views / describe_view ----
  server.registerTool(
    "list_views",
    {
      title: "Liệt kê view",
      description: "Liệt kê các view (báo cáo, tổng hợp) kèm nhóm, mô tả và số cột. Lọc bằng filter; phân trang bằng limit/offset.",
      inputSchema: z.object({
        filter: z.string().max(100).optional(),
        limit: z.number().int().min(1).max(LIMITS.LIST_MAX_LIMIT).optional(),
        offset: z.number().int().min(0).optional(),
        ...inlineShape,
      }),
      annotations: READ_ONLY,
    },
    (args) =>
      withModel(args, (m) => {
        const f = args.filter ? foldVi(args.filter) : undefined;
        const matched = m.views.filter((v) => f === undefined || foldVi(`${v.name} ${v.description ?? v.comment ?? ""}`).includes(f));
        const offset = args.offset ?? 0;
        const limit = args.limit ?? LIMITS.LIST_DEFAULT_LIMIT;
        const page = matched.slice(offset, offset + limit).map((v) => ({
          name: v.name,
          ...(v.group ? { group: v.group } : {}),
          ...(v.description ? { description: v.description } : {}),
          columns: v.columns.length,
        }));
        const capped = capList(page, LIST_BUDGET);
        const end = offset + capped.items.length;
        return jsonResult({
          source: m.source,
          summary: `${matched.length} view.`,
          total: matched.length,
          offset,
          views: capped.items,
          ...(end < matched.length ? { nextOffset: end } : {}),
        });
      }),
  );

  server.registerTool(
    "describe_view",
    {
      title: "Mô tả view",
      description: "Mô tả một view: cột (kiểu) và câu SELECT định nghĩa (cấu trúc, không phải dữ liệu).",
      inputSchema: z.object({ name, ...inlineShape }),
      annotations: READ_ONLY,
    },
    (args) =>
      withModel(args, (m) => {
        const v = findView(m, args.name);
        if (!v) return notFound("view", args.name, m.views.map((x) => x.name));
        const definition = v.definition ?? "";
        const cut = definition.length > 4000;
        return jsonResult({
          source: m.source,
          summary: `${v.name}: view ${v.columns.length} cột.`,
          name: v.name,
          ...(v.group ? { group: v.group } : {}),
          ...(v.description ? { description: v.description } : {}),
          columns: capList(v.columns, 30_000).items,
          ...(definition ? { definition: cut ? definition.slice(0, 4000) + "…" : definition, ...(cut ? { definitionTruncated: true } : {}) } : {}),
        });
      }),
  );

  // ---- schema_overview ----
  server.registerTool(
    "schema_overview",
    {
      title: "Tổng quan schema",
      description:
        "Bức tranh nhanh về toàn schema: số bảng / view / enum / quan hệ, các nhóm (mảng) và bảng thuộc nhóm, các bảng trung tâm (nhiều khoá ngoại nhất), enum, quan hệ nhiều-nhiều. Nên gọi đầu tiên.",
      inputSchema: z.object({ ...inlineShape }),
      annotations: READ_ONLY,
    },
    (args) =>
      withModel(args, (m) => {
        const relations = buildRelations(m);
        const groupMap = new Map<string, string[]>();
        for (const t of m.tables) {
          const g = t.group ?? NO_GROUP;
          groupMap.set(g, [...(groupMap.get(g) ?? []), t.name]);
        }
        const groups = [...groupMap.entries()]
          .map(([gName, names]) => ({ name: gName, tables: names.length, sample: [...names].sort().slice(0, 12) }))
          .sort((a, b) => b.tables - a.tables || a.name.localeCompare(b.name));
        const hubs = m.tables
          .map((t) => ({ table: t.name, outgoing: t.foreignKeys.length, incoming: t.referencedBy.length }))
          .filter((h) => h.outgoing + h.incoming > 0)
          .sort((a, b) => b.outgoing + b.incoming - (a.outgoing + a.incoming) || a.table.localeCompare(b.table))
          .slice(0, 5);
        const manyToMany = buildManyToMany(m);
        const columns = m.tables.reduce((n, t) => n + t.columns.length, 0);
        const summary =
          `${m.schema ? `Schema ${m.schema}: ` : ""}${m.tables.length} bảng, ${m.views.length} view, ${m.enums.length} enum, ${relations.length} quan hệ khoá ngoại; ` +
          `${groups.length} nhóm (${groups.map((g) => `${g.name} ${g.tables}`).join(", ")}).` +
          (hubs.length ? ` Bảng trung tâm: ${hubs.map((h) => h.table).join(", ")}.` : "");
        const body = {
          source: m.source,
          summary,
          counts: { tables: m.tables.length, views: m.views.length, enums: m.enums.length, relations: relations.length, columns },
          groups: groups.slice(0, 30),
          hubs,
          enums: capList(m.enums.map((e) => ({ name: e.name, values: e.values.length })), 6_000).items,
          manyToMany: capList(manyToMany, 6_000).items,
          ...(m.warnings.length ? { warnings: m.warnings.slice(0, 10) } : {}),
        };
        return byteLength(JSON.stringify(body)) > LIMITS.MAX_RESULT_BYTES ? errorResult("too_large", "Tổng quan quá lớn.") : jsonResult(body);
      }),
  );
}
