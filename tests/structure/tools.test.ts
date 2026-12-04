import { McpServer } from "@modelcontextprotocol/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { StructureError, registerStructureTools } from "@/lib/structure/tools";
import { finalizeModel, type RawTable } from "@/lib/structure/model";
import { byteLength } from "@/lib/mcp/result";
import { LIMITS } from "@/lib/mcp/limits";
import type { StructureModel } from "@/lib/structure/types";
import { connectServer } from "../helpers/connect-server";
import { col, miniModel } from "../helpers/mini-model";
import { toolJson, toolText } from "../helpers/route-client";

afterEach(() => vi.unstubAllEnvs());

function serverFor(load: (args: { ddl?: string }) => StructureModel | Promise<StructureModel>, inline = false) {
  return () => {
    const s = new McpServer({ name: "structure-test", version: "0.0.1" });
    registerStructureTools(s, { load, inline });
    return s;
  };
}

async function open(inline = false, model: StructureModel = miniModel()) {
  const load = vi.fn(() => model);
  const conn = await connectServer(serverFor(load, inline));
  return { ...conn, load };
}

describe("công cụ cấu trúc: khai báo (MCP-007, MCP-011, MCP-021)", () => {
  it("đúng 6 công cụ, đều chỉ-đọc", async () => {
    const { client, close } = await open();
    const tools = (await client.listTools()).tools;
    expect(tools.map((t) => t.name).sort()).toEqual(
      ["describe_table", "describe_view", "list_relations", "list_tables", "list_views", "schema_overview"],
    );
    for (const t of tools) expect(t.annotations).toMatchObject({ readOnlyHint: true, openWorldHint: false });
    for (const t of tools) expect(Object.keys((t.inputSchema.properties ?? {}) as object)).not.toContain("ddl");
    await close();
  });

  it("inline=true thêm tham số ddl (≤ 200 000 ký tự) vào mọi công cụ", async () => {
    const { client, close } = await open(true);
    for (const t of (await client.listTools()).tools) {
      const props = t.inputSchema.properties as Record<string, { maxLength?: number }>;
      expect(props.ddl?.maxLength).toBe(LIMITS.MAX_INLINE_CHARS);
    }
    await close();
  });

  it("ddl quá 200 000 ký tự → lỗi xác thực, không gọi nguồn", async () => {
    const { client, close, load } = await open(true);
    const res = await client.callTool({ name: "list_tables", arguments: { ddl: "x".repeat(LIMITS.MAX_INLINE_CHARS + 1) } });
    expect(res.isError).toBe(true);
    expect(load).not.toHaveBeenCalled();
    await close();
  });

  it("tham số ddl được chuyển cho bộ nạp", async () => {
    const { client, close, load } = await open(true);
    await client.callTool({ name: "list_tables", arguments: { ddl: "CREATE TABLE a (id int);" } });
    expect(load).toHaveBeenCalledWith({ ddl: "CREATE TABLE a (id int);" });
    await close();
  });
});

describe("list_tables", () => {
  it("mặc định: đủ 7 bảng kèm nhóm, mô tả, số cột, khoá chính, số dòng ước tính, bảng nối", async () => {
    const { client, close } = await open();
    const r = toolJson(await client.callTool({ name: "list_tables", arguments: {} }));
    expect(r.total).toBe(7);
    expect(r.source).toBe("mini");
    expect(r.summary).toContain("7 bảng");
    const emp = r.tables.find((t: { name: string }) => t.name === "hr_employees");
    expect(emp).toEqual({ name: "hr_employees", group: "Nhân sự", description: "Nhân viên.", columns: 5, primaryKey: ["id"], approxRows: 420 });
    expect(r.tables.find((t: { name: string }) => t.name === "hr_employee_skills").junction).toBe(true);
    await close();
  });

  it("filter không phân biệt dấu và hoa thường, tìm cả trong mô tả", async () => {
    const { client, close } = await open();
    const r = toolJson(await client.callTool({ name: "list_tables", arguments: { filter: "NHAN VIEN" } }));
    expect(r.tables.map((t: { name: string }) => t.name).sort()).toEqual(["hr_employee_skills", "hr_employees"]);
    await close();
  });

  it("group lọc theo nhóm; '(không nhóm)' lấy bảng không có thẻ", async () => {
    const { client, close } = await open();
    const a = toolJson(await client.callTool({ name: "list_tables", arguments: { group: "nhan su" } }));
    expect(a.total).toBe(4);
    const b = toolJson(await client.callTool({ name: "list_tables", arguments: { group: "(không nhóm)" } }));
    expect(b.tables.map((t: { name: string }) => t.name)).toEqual(["sys_audit_log"]);
    await close();
  });

  it("limit / offset / nextOffset", async () => {
    const { client, close } = await open();
    const a = toolJson(await client.callTool({ name: "list_tables", arguments: { limit: 3 } }));
    expect(a.tables).toHaveLength(3);
    expect(a.nextOffset).toBe(3);
    const b = toolJson(await client.callTool({ name: "list_tables", arguments: { limit: 3, offset: 6 } }));
    expect(b.tables).toHaveLength(1);
    expect(b.nextOffset).toBeUndefined();
    await close();
  });

  it.each([[{ limit: 0 }], [{ limit: 201 }], [{ offset: -1 }], [{ limit: "x" }]])("tham số sai %j → lỗi xác thực", async (args) => {
    const { client, close } = await open();
    expect((await client.callTool({ name: "list_tables", arguments: args })).isError).toBe(true);
    await close();
  });

  it("schema 600 bảng: kết quả luôn ≤ 64 KiB, có nextOffset để lấy tiếp", async () => {
    const tables: RawTable[] = Array.from({ length: 600 }, (_, i) => ({
      name: `bang_rat_dai_${String(i).padStart(4, "0")}`,
      comment: "[Nhóm A] " + "mô tả dài ".repeat(30),
      columns: [col("id", "bigint", { nullable: false, primaryKey: true })],
      primaryKey: ["id"],
    }));
    const big = finalizeModel({ source: "big", tables, views: [], enums: [], warnings: [] });
    const { client, close } = await open(false, big);
    const r = await client.callTool({ name: "list_tables", arguments: { limit: 200 } });
    expect(byteLength(toolText(r))).toBeLessThanOrEqual(LIMITS.MAX_RESULT_BYTES);
    const j = toolJson(r);
    expect(j.total).toBe(600);
    expect(j.nextOffset).toBe(j.tables.length);
    await close();
  });
});

describe("describe_table", () => {
  it("trả cột, khoá, ràng buộc, khoá ngoại ĐI và ĐẾN", async () => {
    const { client, close } = await open();
    const r = toolJson(await client.callTool({ name: "describe_table", arguments: { name: "hr_employees" } }));
    expect(r).toMatchObject({ name: "hr_employees", group: "Nhân sự", primaryKey: ["id"], uniques: [["email"]], approxRows: 420 });
    expect(r.columns.find((c: { name: string }) => c.name === "status")).toMatchObject({ enumValues: ["active", "on_leave", "left"], nullable: false });
    expect(r.foreignKeys.map((f: { name: string }) => f.name).sort()).toEqual(["fk_emp_dept", "fk_emp_manager"]);
    expect(r.referencedBy).toHaveLength(4);
    expect(r.summary).toContain("hr_employees");
    await close();
  });

  it("tên không phân biệt hoa thường; tên lạ → not_found + gợi ý; tên tấn công không gây lỗi lạ", async () => {
    const { client, close } = await open();
    expect(toolJson(await client.callTool({ name: "describe_table", arguments: { name: "HR_EMPLOYEES" } })).name).toBe("hr_employees");
    const lost = await client.callTool({ name: "describe_table", arguments: { name: "employee" } });
    expect(lost.isError).toBe(true);
    const err = toolJson(lost).error;
    expect(err.code).toBe("not_found");
    expect(err.suggestions).toContain("hr_employees");
    const evil = await client.callTool({ name: "describe_table", arguments: { name: "'; DROP TABLE x; --" } });
    expect(toolJson(evil).error.code).toBe("not_found");
    const tooLong = await client.callTool({ name: "describe_table", arguments: { name: "x".repeat(129) } });
    expect(tooLong.isError).toBe(true);
    await close();
  });

  it("bảng 500 cột vẫn ≤ 64 KiB", async () => {
    const columns = Array.from({ length: 500 }, (_, i) => col(`cot_${i}`, "character varying(200)", { comment: "ghi chú khá dài ".repeat(8) }));
    const big = finalizeModel({ source: "big", tables: [{ name: "rong", columns, primaryKey: [] }], views: [], enums: [], warnings: [] });
    const { client, close } = await open(false, big);
    const r = await client.callTool({ name: "describe_table", arguments: { name: "rong" } });
    expect(byteLength(toolText(r))).toBeLessThanOrEqual(LIMITS.MAX_RESULT_BYTES);
    expect(toolJson(r).columnsTruncated).toBe(true);
    await close();
  });
});

describe("list_relations", () => {
  it("toàn schema: 8 cạnh, kèm many-to-many suy ra", async () => {
    const { client, close } = await open();
    const r = toolJson(await client.callTool({ name: "list_relations", arguments: {} }));
    expect(r.total).toBe(8);
    expect(r.manyToMany).toEqual([{ via: "hr_employee_skills", a: "hr_employees", b: "hr_skills" }]);
    expect(r.relations.find((x: { name: string }) => x.name === "fk_emp_manager")).toMatchObject({ nullable: true, cardinality: "many-to-one" });
    await close();
  });

  it("lọc theo bảng và độ sâu", async () => {
    const { client, close } = await open();
    const d1 = toolJson(await client.callTool({ name: "list_relations", arguments: { table: "pm_projects" } }));
    expect(d1.relations.map((x: { name: string }) => x.name).sort()).toEqual(["fk_issue_project", "fk_proj_owner"]);
    const d2 = toolJson(await client.callTool({ name: "list_relations", arguments: { table: "pm_projects", depth: 2 } }));
    expect(d2.total).toBe(6);
    await close();
  });

  it("bảng lạ → not_found; depth ngoài 1..3 → lỗi xác thực; limit cắt kèm truncated", async () => {
    const { client, close } = await open();
    expect(toolJson(await client.callTool({ name: "list_relations", arguments: { table: "khong_co" } })).error.code).toBe("not_found");
    expect((await client.callTool({ name: "list_relations", arguments: { table: "pm_projects", depth: 4 } })).isError).toBe(true);
    const cut = toolJson(await client.callTool({ name: "list_relations", arguments: { limit: 2 } }));
    expect(cut.relations).toHaveLength(2);
    expect(cut.truncated).toBe(true);
    expect(cut.total).toBe(8);
    await close();
  });
});

describe("list_views / describe_view", () => {
  it("liệt kê và mô tả view", async () => {
    const { client, close } = await open();
    const l = toolJson(await client.callTool({ name: "list_views", arguments: {} }));
    expect(l.views).toEqual([{ name: "pm_v_workload", group: "Dự án", description: "Tải công việc theo người.", columns: 2 }]);
    const d = toolJson(await client.callTool({ name: "describe_view", arguments: { name: "PM_V_WORKLOAD" } }));
    expect(d.columns).toHaveLength(2);
    expect(d.definition).toContain("GROUP BY");
    expect(toolJson(await client.callTool({ name: "describe_view", arguments: { name: "khong_co" } })).error.code).toBe("not_found");
    await close();
  });
});

describe("schema_overview", () => {
  it("đếm, nhóm, bảng trung tâm, enum và một dòng tóm tắt", async () => {
    const { client, close } = await open();
    const r = toolJson(await client.callTool({ name: "schema_overview", arguments: {} }));
    expect(r.counts).toEqual({ tables: 7, views: 1, enums: 1, relations: 8, columns: 22 });
    expect(r.groups).toEqual([
      { name: "Nhân sự", tables: 4, sample: ["hr_departments", "hr_employee_skills", "hr_employees", "hr_skills"] },
      { name: "Dự án", tables: 2, sample: ["pm_issues", "pm_projects"] },
      { name: "(không nhóm)", tables: 1, sample: ["sys_audit_log"] },
    ]);
    expect(r.hubs[0]).toEqual({ table: "hr_employees", outgoing: 2, incoming: 4 });
    expect(r.enums).toEqual([{ name: "employee_status", values: 3 }]);
    expect(r.manyToMany).toHaveLength(1);
    expect(r.summary).toContain("7 bảng");
    await close();
  });
});

describe("lỗi của nguồn", () => {
  it("StructureError giữ nguyên mã và thông điệp", async () => {
    const conn = await connectServer(
      serverFor(() => {
        throw new StructureError("too_large", "DDL quá lớn.");
      }),
    );
    const r = await conn.client.callTool({ name: "list_tables", arguments: {} });
    expect(toolJson(r).error).toEqual({ code: "too_large", message: "DDL quá lớn." });
    await conn.close();
  });

  it("lỗi bất ngờ → source_unavailable chung, không lộ thông điệp gốc", async () => {
    const conn = await connectServer(
      serverFor(() => {
        throw new Error("ENOENT: /home/bi-mat/x.sql SECRETPW");
      }),
    );
    const r = await conn.client.callTool({ name: "describe_table", arguments: { name: "a" } });
    expect(toolJson(r).error.code).toBe("source_unavailable");
    expect(toolText(r)).not.toContain("SECRETPW");
    expect(toolText(r)).not.toContain("/home/");
    await conn.close();
  });
});
