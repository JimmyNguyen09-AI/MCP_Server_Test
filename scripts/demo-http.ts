// Gọi THẬT qua HTTP bằng client của SDK. Cách dùng (sau `npm run build` và `npm run start`):
//   MCP_BASE_URL=http://localhost:3420 MCP_TOKEN=… npm run demo
// In từng lời gọi với kết quả rút gọn; thoát mã ≠ 0 nếu một kiểm tra sai. Không in token.
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";

const base = (process.env.MCP_BASE_URL ?? "http://localhost:3420").replace(/\/$/, "");
const token = process.env.MCP_TOKEN;
const origin = process.env.MCP_ORIGIN; // giả lập trình duyệt: gửi tiêu đề Origin (ALLOWED_ORIGINS phải có)

let failures = 0;
const check = (ok: boolean, what: string) => {
  console.log(`${ok ? "  ✔" : "  ✘"} ${what}`);
  if (!ok) failures++;
};
const short = (s: string, n = 220) => (s.length > n ? `${s.slice(0, n)}… (${s.length} ký tự)` : s);

async function connect(path: string) {
  const headers: Record<string, string> = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  if (origin) headers.Origin = origin;
  const client = new Client({ name: "jn-demo", version: "0.0.0" });
  await client.connect(new StreamableHTTPClientTransport(new URL(base + path), { requestInit: { headers } }));
  return client;
}

async function call(client: Client, name: string, args: Record<string, unknown> = {}) {
  const t0 = Date.now();
  const res = await client.callTool({ name, arguments: args });
  const text = ((res.content as Array<{ text?: string }>)[0]?.text ?? "");
  console.log(`\n▶ ${name} ${short(JSON.stringify(args), 120)}  [${Date.now() - t0} ms, ${text.length} ký tự${res.isError ? ", LỖI" : ""}]`);
  const json = JSON.parse(text);
  if (json.summary) console.log(`  ${short(json.summary, 300)}`);
  return { json, isError: Boolean(res.isError), bytes: text.length };
}

async function main() {
  console.log(`MCP demo → ${base}${token ? " (có Bearer)" : " (không token)"}${origin ? `, Origin ${origin}` : ""}`);

  const index = (await (await fetch(`${base}/api`, { headers: origin ? { Origin: origin } : {} })).json()) as { servers: Array<{ id: string; path: string; tools: string[] }> };
  console.log("\nGET /api → " + index.servers.map((s) => `${s.id}(${s.tools.length})`).join(", "));

  // ---- db (Neon) ----
  {
    const c = await connect("/api/db");
    const tools = (await c.listTools()).tools.map((t) => t.name);
    console.log("\n[db] công cụ:", tools.join(", "));
    check(tools.includes("schema_overview"), "db có schema_overview");
    const ov = await call(c, "schema_overview");
    check(ov.json.counts?.tables === 48, "48 bảng");
    await call(c, "list_tables", { group: "Nhân sự" });
    const dt = await call(c, "describe_table", { name: "pm_issues" });
    check(dt.json.foreignKeys?.length >= 5, "pm_issues có ≥ 5 khoá ngoại đi");
    await call(c, "list_relations", { table: "crm_invoices", depth: 1 });
    await call(c, "list_views");
    await call(c, "describe_view", { name: "crm_v_revenue_monthly" });
    if (tools.includes("run_select")) {
      const qs: Array<[string, string]> = [
        ["Mỗi phòng ban có bao nhiêu nhân viên đang làm?", "SELECT d.name, count(e.id) AS headcount FROM hr_departments d LEFT JOIN hr_employees e ON e.department_id = d.id AND e.status <> 'terminated' GROUP BY d.name ORDER BY headcount DESC LIMIT 5"],
        ["Tải sprint của dự án đang chạy?", "SELECT p.code, s.number, count(i.id) AS issues, coalesce(sum(i.story_points), 0) AS points FROM pm_projects p JOIN pm_sprints s ON s.project_id = p.id JOIN pm_issues i ON i.sprint_id = s.id WHERE p.status = 'active' AND s.end_date >= '2026-11-30' AND s.start_date <= '2026-11-30' GROUP BY p.code, s.number ORDER BY points DESC LIMIT 5"],
        ["Doanh thu 6 tháng gần nhất?", "SELECT month, revenue, payments FROM crm_v_revenue_monthly ORDER BY month DESC LIMIT 6"],
        ["Vẽ cây phòng ban.", "WITH RECURSIVE tree AS (SELECT id, name, parent_id, 1 AS depth FROM hr_departments WHERE parent_id IS NULL UNION ALL SELECT d.id, d.name, d.parent_id, t.depth + 1 FROM hr_departments d JOIN tree t ON d.parent_id = t.id) SELECT id, name, parent_id, depth FROM tree ORDER BY depth, id"],
        ["Khách hàng nào đang nợ nhiều nhất?", "SELECT customer_name, outstanding, invoices FROM crm_v_open_receivables ORDER BY outstanding DESC LIMIT 5"],
      ];
      for (const [question, sql] of qs) {
        console.log(`\n  ? ${question}`);
        const r = await call(c, "run_select", { sql });
        check(!r.isError && r.json.rowCount > 0, `có kết quả (${r.json.rowCount} dòng)`);
        console.log("  " + short(JSON.stringify(r.json.rows?.slice(0, 3)), 300));
      }
      await call(c, "sample_rows", { table: "hr_departments", limit: 3 });
      const bad = await call(c, "run_select", { sql: "SELECT 1; DROP TABLE hr_employees" });
      check(bad.isError && bad.json.error.code === "rejected", "tấn công 'SELECT 1; DROP TABLE …' bị từ chối");
    } else console.log("  (công cụ đọc dòng đang tắt)");
    await c.close();
  }

  // ---- schema (DDL) ----
  {
    const c = await connect("/api/schema");
    const ov = await call(c, "schema_overview");
    check(ov.json.counts?.tables === 48, "schema: 48 bảng từ tệp DDL");
    await call(c, "describe_table", { name: "hr_employees" });
    await call(c, "list_tables", { ddl: "CREATE TABLE ghi_chu (id int PRIMARY KEY, noi_dung text);" });
    await c.close();
  }

  // ---- 401 / CORS ----
  {
    const noAuth = await fetch(`${base}/api/db`, { method: "POST", headers: { "content-type": "application/json", accept: "application/json, text/event-stream", ...(origin ? { Origin: origin } : {}) }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }) });
    console.log(`\nPOST /api/db không token → ${noAuth.status}`);
    if (token) check(noAuth.status === 401, "thiếu token → 401");
  }

  console.log(failures === 0 ? "\nTất cả kiểm tra đạt." : `\n${failures} kiểm tra SAI.`);
  process.exit(failures === 0 ? 0 : 1);
}

main().catch((err) => {
  console.error("Lỗi:", err instanceof Error ? err.message : err);
  process.exit(1);
});
