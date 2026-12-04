// Tích hợp THẬT với Neon (schema jn_mock đã nạp bằng `npm run db:seed -- --yes`).
// Tự BỎ QUA có báo rõ khi không có DATABASE_URL: không được im lặng xanh.
import { existsSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { readEnv } from "@/lib/env";
import { byteLength } from "@/lib/mcp/result";
import { LIMITS } from "@/lib/mcp/limits";
import { DbQueryError, createNeonClient } from "@/servers/db/client";
import { createDbServer } from "@/servers/db/server";
import { planTouchesOnlySchema } from "@/servers/db/sql-guard";
import { connectServer } from "../helpers/connect-server";
import { toolJson, toolText } from "../helpers/route-client";

const envFile = join(process.cwd(), ".env.local");
if (existsSync(envFile)) process.loadEnvFile(envFile);
const HAS_DB = Boolean(process.env.DATABASE_URL_READONLY || process.env.DATABASE_URL);

// Test này luôn chạy để vitest in rõ lý do khi phần tích hợp bị bỏ qua (tệp bị bỏ qua hoàn toàn thì vitest không in stderr).
it(`trạng thái: tích hợp Neon thật ${HAS_DB ? "ĐANG CHẠY" : "BỊ BỎ QUA vì thiếu DATABASE_URL"}`, () => {
  if (!HAS_DB) {
    console.warn("[BỊ BỎ QUA] 11 test tích hợp Neon (tests/integration/db.neon.test.ts): thiếu DATABASE_URL trong .env.local, KHÔNG kiểm gì với Neon thật.");
  }
  expect(true).toBe(true);
});

const env = readEnv({ ...process.env, NODE_ENV: "development", ENABLE_ROW_TOOLS: "true" });
const real = () => createDbServer({ db: createNeonClient(env), env });
const SCHEMA = env.dbSchema;

describe.skipIf(!HAS_DB)("Neon thật: công cụ MCP trên schema jn_mock (MCP-010…016)", () => {
  it("tools/list có 8 công cụ; schema_overview cho bức tranh đúng", async () => {
    const { client, close } = await connectServer(real);
    expect((await client.listTools()).tools.map((t) => t.name).sort()).toEqual(
      ["describe_table", "describe_view", "list_relations", "list_tables", "list_views", "run_select", "sample_rows", "schema_overview"],
    );
    const t0 = Date.now();
    const o = toolJson(await client.callTool({ name: "schema_overview", arguments: {} }));
    console.log(`[tích hợp] schema_overview: ${Date.now() - t0} ms; ${o.summary}`);
    expect(o.counts).toMatchObject({ tables: 48, views: 5, enums: 29 });
    expect(o.counts.relations).toBeGreaterThan(60);
    expect(o.groups.map((g: { name: string }) => g.name).sort()).toEqual(["Hạ tầng & tài sản", "Hệ thống", "Kinh doanh", "Nhân sự", "Quản lý dự án", "Sản phẩm & kỹ thuật"].sort());
    expect(o.hubs[0].table).toBe("hr_employees");
    expect(o.manyToMany.length).toBe(3);
    await close();
  });

  it("list_tables: nhóm, mô tả, số dòng ước tính (đã ANALYZE), lọc không dấu, phân trang", async () => {
    const { client, close } = await connectServer(real);
    const all = toolJson(await client.callTool({ name: "list_tables", arguments: { limit: 200 } }));
    expect(all.total).toBe(48);
    expect(byteLength(JSON.stringify(all))).toBeLessThanOrEqual(LIMITS.MAX_RESULT_BYTES);
    const emp = all.tables.find((t: { name: string }) => t.name === "hr_employees");
    expect(emp).toMatchObject({ group: "Nhân sự", columns: 13, primaryKey: ["id"], approxRows: 320 });
    expect(emp.description).toContain("Nhân viên");
    const filtered = toolJson(await client.callTool({ name: "list_tables", arguments: { filter: "hoa don" } }));
    expect(filtered.tables.map((t: { name: string }) => t.name)).toEqual(expect.arrayContaining(["crm_invoices", "crm_invoice_lines"]));
    const grp = toolJson(await client.callTool({ name: "list_tables", arguments: { group: "kinh doanh" } }));
    expect(grp.total).toBe(10);
    const page = toolJson(await client.callTool({ name: "list_tables", arguments: { limit: 10, offset: 40 } }));
    expect(page.tables).toHaveLength(8);
    expect(page.nextOffset).toBeUndefined();
    await close();
  });

  it("describe_table: cột, enum, mặc định, cột sinh, check, chỉ mục một phần, khoá ngoại đi và đến", async () => {
    const { client, close } = await connectServer(real);
    const e = toolJson(await client.callTool({ name: "describe_table", arguments: { name: "hr_employees" } }));
    expect(e.primaryKey).toEqual(["id"]);
    expect(e.uniques).toEqual(expect.arrayContaining([["email"], ["employee_code"]]));
    expect(e.columns.find((c: { name: string }) => c.name === "status")).toMatchObject({ enumValues: ["probation", "active", "on_leave", "terminated"], nullable: false });
    expect(e.columns.find((c: { name: string }) => c.name === "manager_id").comment).toContain("Quản lý trực tiếp");
    expect(e.foreignKeys.map((f: { refTable: string }) => f.refTable).sort()).toEqual(["hr_departments", "hr_employees", "hr_job_titles"]);
    expect(e.referencedBy.length).toBeGreaterThan(20);
    expect(e.indexes.find((i: { name: string }) => i.name === "ix_employees_active")).toMatchObject({ predicate: expect.stringContaining("active"), columns: ["department_id", "hired_on"] });
    expect(e.indexes.find((i: { name: string }) => i.name === "ix_employees_profile").method).toBe("gin");
    expect(e.checks.length).toBeGreaterThan(0);
    const p = toolJson(await client.callTool({ name: "describe_table", arguments: { name: "hr_payslips" } }));
    expect(p.columns.find((c: { name: string }) => c.name === "net").generated).toContain("gross");
    const i = toolJson(await client.callTool({ name: "describe_table", arguments: { name: "pm_issues" } }));
    expect(i.columns.find((c: { name: string }) => c.name === "is_open").generated).toContain("resolved_at");
    expect(i.foreignKeys.find((f: { columns: string[] }) => f.columns[0] === "epic_id").nullable).toBe(true);
    expect(toolJson(await client.callTool({ name: "describe_table", arguments: { name: "khong_co" } })).error.code).toBe("not_found");
    await close();
  });

  it("list_relations: toàn schema trong giới hạn kích thước; quanh một bảng; tự tham chiếu; nhiều-nhiều", async () => {
    const { client, close } = await connectServer(real);
    const all = await client.callTool({ name: "list_relations", arguments: {} });
    expect(byteLength(toolText(all))).toBeLessThanOrEqual(LIMITS.MAX_RESULT_BYTES);
    const j = toolJson(all);
    expect(j.total).toBeGreaterThan(60);
    expect(j.relations.some((r: { from: { table: string }; to: { table: string } }) => r.from.table === "hr_employees" && r.to.table === "hr_employees")).toBe(true);
    expect(j.manyToMany.map((m: { via: string }) => m.via).sort()).toEqual(["hr_employee_skills", "hr_employee_trainings", "pm_issue_labels"]);
    const near = toolJson(await client.callTool({ name: "list_relations", arguments: { table: "crm_invoices" } }));
    expect(near.relations.map((r: { from: { table: string } }) => r.from.table).sort()).toEqual(["crm_invoice_lines", "crm_invoices", "crm_invoices", "crm_payments"]);
    const deep = toolJson(await client.callTool({ name: "list_relations", arguments: { table: "crm_invoices", depth: 3, limit: 50 } }));
    expect(deep.relations.length).toBeLessThanOrEqual(50);
    expect(deep.total).toBeGreaterThan(near.total);
    await close();
  });

  it("list_views / describe_view", async () => {
    const { client, close } = await connectServer(real);
    const l = toolJson(await client.callTool({ name: "list_views", arguments: {} }));
    expect(l.views.map((v: { name: string }) => v.name)).toEqual(["crm_v_open_receivables", "crm_v_revenue_monthly", "eng_v_deploy_frequency", "hr_v_headcount_by_department", "pm_v_workload"]);
    const d = toolJson(await client.callTool({ name: "describe_view", arguments: { name: "crm_v_revenue_monthly" } }));
    expect(d.columns.map((c: { name: string }) => c.name)).toEqual(["month", "revenue", "payments"]);
    expect(d.definition).toContain("crm_payments");
    expect(d.group).toBe("Kinh doanh");
    await close();
  });

  it("sample_rows và run_select trả dữ liệu giả; WITH RECURSIVE (cây phòng ban) và view chạy được", async () => {
    const { client, close } = await connectServer(real);
    const s = toolJson(await client.callTool({ name: "sample_rows", arguments: { table: "hr_departments", limit: 3 } }));
    expect(s.rowCount).toBe(3);
    expect(s.rows[0]).toHaveProperty("cost_center");
    const q = async (sql: string) => toolJson(await client.callTool({ name: "run_select", arguments: { sql } }));
    const byDept = await q("SELECT d.name, count(e.id) AS headcount FROM hr_departments d LEFT JOIN hr_employees e ON e.department_id = d.id AND e.status <> 'terminated' GROUP BY d.name ORDER BY headcount DESC");
    expect(byDept.rowCount).toBe(14);
    const tree = await q("WITH RECURSIVE tree AS (SELECT id, name, parent_id, 1 AS depth FROM hr_departments WHERE parent_id IS NULL UNION ALL SELECT d.id, d.name, d.parent_id, t.depth + 1 FROM hr_departments d JOIN tree t ON d.parent_id = t.id) SELECT id, name, depth FROM tree ORDER BY depth, id");
    expect(tree.rowCount).toBe(14);
    expect(Math.max(...tree.rows.map((r: { depth: number }) => r.depth))).toBe(2);
    const revenue = await q("SELECT month, revenue FROM crm_v_revenue_monthly ORDER BY month DESC LIMIT 6");
    expect(revenue.rowCount).toBe(6);
    expect(revenue.rows[0].month).toMatch(/^\d{4}-\d{2}-01$/); // date giữ nguyên chuỗi Postgres, không bị đổi múi giờ thành ISO của JS
    const ts = await q("SELECT opened_at FROM crm_tickets ORDER BY id LIMIT 1");
    expect(ts.rows[0].opened_at).toMatch(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}(\.\d+)?\+00$/);
    const sprint = await q("SELECT s.number, count(i.id) AS issues, sum(i.story_points) AS points FROM pm_sprints s JOIN pm_issues i ON i.sprint_id = s.id WHERE s.project_id = 7 GROUP BY s.number ORDER BY s.number");
    expect(sprint.rowCount).toBeGreaterThan(0);
    const cap = await q("SELECT * FROM pm_issues");
    expect(cap.truncated).toBe(true);
    expect(cap.rowCount).toBeLessThanOrEqual(100);
    await close();
  });

  it("các ca tấn công vẫn bị từ chối với DB thật (và không để lại dấu vết)", async () => {
    const { client, close } = await connectServer(real);
    for (const sql of ["SELECT 1; DROP TABLE hr_employees", "SELECT pg_read_file('/etc/passwd')", "DELETE FROM hr_employees", "SELECT * FROM pg_shadow", "SELECT * FROM information_schema.tables", "SELECT * FROM hr_employees FOR UPDATE", "SELECT 1 /* x */"]) {
      const r = await client.callTool({ name: "run_select", arguments: { sql } });
      expect(toolJson(r).error.code, sql).toBe("rejected");
    }
    const after = toolJson(await client.callTool({ name: "list_tables", arguments: { filter: "hr_employees" } }));
    expect(after.tables[0].approxRows).toBe(320);
    await close();
  });
});

describe.skipIf(!HAS_DB)("Neon thật: từng lớp an toàn tự đứng được (không dựa vào bộ lọc)", () => {
  const db = createNeonClient(env);

  it("giao dịch READ ONLY chặn ghi dù chuỗi kết nối có quyền ghi (owner)", async () => {
    const ownerUrl = process.env.DATABASE_URL;
    if (!ownerUrl) return;
    const owner = createNeonClient({ databaseUrl: ownerUrl, dbSchema: SCHEMA });
    for (const text of ["DELETE FROM hr_skills", "INSERT INTO hr_skills (name, category) VALUES ('x', 'y')", "CREATE TABLE zz_must_not_exist (a int)", "TRUNCATE hr_skills"]) {
      const err = await owner.readOnly([{ text }]).catch((e: unknown) => e);
      expect(err, text).toBeInstanceOf(DbQueryError);
      expect((err as DbQueryError).sqlState, text).toBe("25006");
    }
    const [[n]] = await owner.readOnly([{ text: "SELECT count(*)::int AS n FROM hr_skills" }]);
    expect(n.n).toBe(40);
  });

  it("search_path cố định và (khi có role chỉ-đọc) role đó không ghi được", async () => {
    const [[sp]] = await db.readOnly([{ text: "SELECT current_setting('search_path') AS sp" }]);
    expect(sp.sp).toBe(SCHEMA);
    if (process.env.DATABASE_URL_READONLY) {
      const err = await db.readOnly([{ text: "DELETE FROM hr_skills" }]).catch((e: unknown) => e);
      expect(err).toBeInstanceOf(DbQueryError);
    }
  });

  it("statement_timeout cắt truy vấn nặng (1 s)", async () => {
    const t0 = Date.now();
    const err = await db.readOnly([{ text: "SELECT count(*) FROM generate_series(1, 2000000000)" }], { timeoutMs: 1000 }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(DbQueryError);
    expect((err as DbQueryError).sqlState).toBe("57014");
    expect(Date.now() - t0).toBeLessThan(8000);
  });

  it("EXPLAIN (VERBOSE, FORMAT JSON) trên Neon có dạng mà planTouchesOnlySchema đọc được, và nhận ra bảng ngoài schema", async () => {
    const [mine] = await db.readOnly([{ text: "EXPLAIN (VERBOSE, FORMAT JSON) SELECT * FROM hr_employees e JOIN hr_departments d ON d.id = e.department_id" }]);
    expect(planTouchesOnlySchema(mine, SCHEMA)).toEqual({ ok: true });
    const [other] = await db.readOnly([{ text: "EXPLAIN (VERBOSE, FORMAT JSON) SELECT * FROM pg_catalog.pg_class" }]);
    const verdict = planTouchesOnlySchema(other, SCHEMA);
    expect(verdict.ok).toBe(false);
  });
});
