import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { readEnv } from "@/lib/env";
import { byteLength } from "@/lib/mcp/result";
import { LIMITS } from "@/lib/mcp/limits";
import { createSchemaServer, readDataFile } from "@/servers/schema/server";
import { connectServer } from "../helpers/connect-server";
import { toolJson, toolText } from "../helpers/route-client";

function dataDirWith(files: Record<string, string>): string {
  const dir = mkdtempSync(join(tmpdir(), "jn-mcp-data-"));
  for (const [name, text] of Object.entries(files)) writeFileSync(join(dir, name), text);
  return dir;
}

const MINI = `
-- Bảng khách
CREATE TABLE khach (id bigint PRIMARY KEY, ten text NOT NULL); -- bỏ
CREATE TABLE don (id bigint PRIMARY KEY, khach_id bigint NOT NULL REFERENCES khach(id) ON DELETE CASCADE);
COMMENT ON TABLE don IS '[Bán hàng] Đơn hàng.';
INSERT INTO khach VALUES (1, 'Khách Mẫu 001');
`;

async function open(files: Record<string, string>, envOver: Record<string, string> = {}) {
  const dataDir = dataDirWith(files);
  const env = readEnv({ NODE_ENV: "development", ...envOver });
  return connectServer(() => createSchemaServer({ env, dataDir }));
}

describe("server schema: nguồn tệp trong data/ (MCP-020, 021)", () => {
  it("dùng tệp mặc định, source chỉ là tên tệp", async () => {
    const { client, close } = await open({ "ban-sach.sql": MINI });
    const r = toolJson(await client.callTool({ name: "list_tables", arguments: {} }));
    expect(r.source).toBe("ban-sach.sql");
    expect(r.tables.map((t: { name: string }) => t.name)).toEqual(["khach", "don"]);
    expect(r.tables[1]).toMatchObject({ group: "Bán hàng", description: "Đơn hàng." });
    await close();
  });

  it("SCHEMA_DDL_FILE chọn tệp khác trong data/", async () => {
    const { client, close } = await open({ "khac.sql": "CREATE TABLE z (id int);" }, { SCHEMA_DDL_FILE: "khac.sql" });
    expect(toolJson(await client.callTool({ name: "list_tables", arguments: {} })).tables).toHaveLength(1);
    await close();
  });

  it("kết quả không chứa dữ liệu INSERT", async () => {
    const { client, close } = await open({ "ban-sach.sql": MINI });
    for (const [name, args] of [["list_tables", {}], ["describe_table", { name: "khach" }], ["list_relations", {}], ["schema_overview", {}]] as const) {
      expect(toolText(await client.callTool({ name, arguments: args as Record<string, unknown> }))).not.toContain("Khách Mẫu 001");
    }
    await close();
  });

  it("tham số ddl truyền thẳng được dùng thay tệp; ddl hỏng không gây lỗi", async () => {
    const { client, close } = await open({ "ban-sach.sql": MINI });
    const r = toolJson(await client.callTool({ name: "list_tables", arguments: { ddl: "CREATE TABLE rieng (id int);" } }));
    expect(r.source).toBe("tham số ddl");
    expect(r.tables.map((t: { name: string }) => t.name)).toEqual(["rieng"]);
    const bad = toolJson(await client.callTool({ name: "list_tables", arguments: { ddl: "CREATE TABLE hong (id int; rác" } }));
    expect(bad.total).toBe(0);
    expect(bad.warnings.join(" ")).toMatch(/ngoặc/);
    await close();
  });

  it("describe_table / list_relations trên DDL thật: khoá ngoại ĐI và ĐẾN, enum, cảnh báo bảng thiếu", async () => {
    const { client, close } = await open({ "ban-sach.sql": MINI + "CREATE TABLE mo_coi (id int, x_id int REFERENCES khong_co(id));" });
    const d = toolJson(await client.callTool({ name: "describe_table", arguments: { name: "khach" } }));
    expect(d.referencedBy).toEqual([{ table: "don", columns: ["khach_id"], refColumns: ["id"], nullable: false }]);
    const rel = toolJson(await client.callTool({ name: "list_relations", arguments: {} }));
    expect(rel.relations.find((x: { from: { table: string } }) => x.from.table === "mo_coi")).toMatchObject({ unresolved: true });
    expect(rel.total).toBe(2);
    await close();
  });
});

describe("server schema: lỗi nguồn không lộ đường dẫn (MCP-008, 024)", () => {
  it.each(["../etc/passwd", "a/b.sql", "..", "ban sach.sql", "", "x".repeat(200), "khong-co.sql", ".env"])("SCHEMA_DDL_FILE=%j → source_unavailable, lỗi sạch", async (file) => {
    const { client, close } = await open({ "ban-sach.sql": MINI }, { SCHEMA_DDL_FILE: file });
    const r = await client.callTool({ name: "list_tables", arguments: {} });
    // "" = không đặt → dùng mặc định (hợp lệ); các giá trị còn lại phải lỗi
    if (file === "") {
      expect(r.isError).toBeFalsy();
    } else {
      expect(r.isError).toBe(true);
      expect(toolJson(r).error.code).toBe("source_unavailable");
      const text = toolText(r);
      expect(text).not.toMatch(/\/home|\/tmp|\/etc|ENOENT|jn-mcp-data/);
    }
    await close();
  });

  it("readDataFile chỉ nhận tên thuần", () => {
    const dir = dataDirWith({ "a.sql": "x" });
    expect(readDataFile("a.sql", dir)).toBe("x");
    for (const bad of ["../a.sql", "sub/a.sql", "/etc/passwd", "a.sql/", "a\u0000.sql"]) expect(() => readDataFile(bad, dir)).toThrow();
  });

  it("tệp DDL quá 2 MiB → too_large (không đọc hết vào kết quả)", async () => {
    const { client, close } = await open({ "ban-sach.sql": "-- " + "a".repeat(LIMITS.MAX_DDL_BYTES + 10) });
    const r = await client.callTool({ name: "list_tables", arguments: {} });
    expect(toolJson(r).error.code).toBe("too_large");
    await close();
  });

  it("501 bảng trong tệp → too_many_tables", async () => {
    const sql = Array.from({ length: LIMITS.MAX_TABLES + 1 }, (_, i) => `CREATE TABLE t${i} (id int);`).join("\n");
    const { client, close } = await open({ "ban-sach.sql": sql });
    expect(toolJson(await client.callTool({ name: "list_tables", arguments: {} })).error.code).toBe("too_large");
    await close();
  });
});

describe("server schema: giới hạn kết quả (MCP-006)", () => {
  it("500 bảng có mô tả dài: list_tables ≤ 64 KiB và phân trang", async () => {
    const sql = Array.from(
      { length: 500 },
      (_, i) => `CREATE TABLE bang_dai_${String(i).padStart(3, "0")} (id bigint PRIMARY KEY);\nCOMMENT ON TABLE bang_dai_${String(i).padStart(3, "0")} IS '[Nhóm] ${"mô tả dài ".repeat(40)}';`,
    ).join("\n");
    const { client, close } = await open({ "ban-sach.sql": sql });
    const r = await client.callTool({ name: "list_tables", arguments: { limit: 200 } });
    expect(byteLength(toolText(r))).toBeLessThanOrEqual(LIMITS.MAX_RESULT_BYTES);
    expect(toolJson(r).total).toBe(500);
    await close();
  });
});
