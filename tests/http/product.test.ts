import { describe, expect, it } from "vitest";
import { A, B, B_HAS_DB, LIST, ORIGIN, RPC_HEADERS, TOKEN_A, TOKEN_B, bearer, json, text, v1, v2 } from "./helpers";

describe("HTTP thật: chỉ mục, xác thực, CORS, giới hạn (MCP-002…006)", () => {
  it("GET /api (server A): liệt kê db, schema, openapi và 7 server thử; có CORS cho origin được phép", async () => {
    const res = await fetch(`${A}/api`, { headers: { Origin: ORIGIN } });
    expect(res.status).toBe(200);
    expect(res.headers.get("access-control-allow-origin")).toBe(ORIGIN);
    const body = (await res.json()) as { servers: Array<{ id: string; kind: string }>; testServers: string };
    expect(body.testServers).toBe("enabled");
    expect(body.servers.filter((s) => s.kind === "product").map((s) => s.id)).toEqual(["db", "schema", "openapi"]);
    expect(body.servers.filter((s) => s.kind === "test")).toHaveLength(7);
    expect(JSON.stringify(body)).not.toContain(TOKEN_A);
  });

  it("thiếu / sai token → 401 + WWW-Authenticate + CORS (cả ba server sản phẩm)", async () => {
    for (const path of ["/api/db", "/api/schema", "/api/openapi"]) {
      for (const headers of [{}, bearer("sai-token")]) {
        const res = await fetch(`${A}${path}`, { method: "POST", headers: { ...RPC_HEADERS, Origin: ORIGIN, ...headers }, body: LIST });
        expect(res.status, path).toBe(401);
        expect(res.headers.get("www-authenticate")).toContain("Bearer");
        expect(res.headers.get("access-control-allow-origin")).toBe(ORIGIN);
        expect(await res.json()).toEqual({ error: "unauthorized" });
      }
    }
  });

  it("preflight: origin cho phép → 204 đủ tiêu đề (không cần token); origin lạ → 403 không CORS", async () => {
    const ok = await fetch(`${A}/api/schema`, { method: "OPTIONS", headers: { Origin: ORIGIN, "Access-Control-Request-Method": "POST", "Access-Control-Request-Headers": "authorization, content-type, mcp-protocol-version, mcp-method" } });
    expect(ok.status).toBe(204);
    expect(ok.headers.get("access-control-allow-origin")).toBe(ORIGIN);
    const allow = (ok.headers.get("access-control-allow-headers") ?? "").toLowerCase();
    for (const h of ["authorization", "content-type", "mcp-protocol-version", "mcp-method", "mcp-session-id"]) expect(allow).toContain(h);
    expect(ok.headers.get("access-control-allow-methods")).toContain("POST");
    const bad = await fetch(`${A}/api/schema`, { method: "OPTIONS", headers: { Origin: "http://evil.test", "Access-Control-Request-Method": "POST" } });
    expect(bad.status).toBe(403);
    expect(bad.headers.get("access-control-allow-origin")).toBeNull();
  });

  it("POST từ origin lạ (dù có token đúng) → 403; GET /api/db → 405; thân > 1 MiB → 413 (có CORS)", async () => {
    const evil = await fetch(`${A}/api/schema`, { method: "POST", headers: { ...RPC_HEADERS, Origin: "http://evil.test", ...bearer(TOKEN_A) }, body: LIST });
    expect(evil.status).toBe(403);
    const get = await fetch(`${A}/api/db`, { headers: { Origin: ORIGIN, ...bearer(TOKEN_A) } });
    expect(get.status).toBe(405);
    const big = await fetch(`${A}/api/schema`, { method: "POST", headers: { ...RPC_HEADERS, Origin: ORIGIN, ...bearer(TOKEN_A) }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list", params: { pad: "x".repeat(1_100_000) } }) });
    expect(big.status).toBe(413);
    expect(big.headers.get("access-control-allow-origin")).toBe(ORIGIN);
  });
});

describe("HTTP thật: schema và openapi trên dữ liệu mẫu đã đóng gói (MCP-020…034)", () => {
  for (const [label, connect] of [["client v2", v2], ["client v1 (dòng 2025)", v1]] as const) {
    it(`${label}: schema — liệt kê công cụ, schema_overview, describe_table, list_relations`, async () => {
      const c = await connect(A, "/api/schema", bearer(TOKEN_A));
      expect((await c.listTools()).tools.map((t) => t.name).sort()).toEqual(["describe_table", "describe_view", "list_relations", "list_tables", "list_views", "schema_overview"]);
      const ov = json(await c.callTool({ name: "schema_overview", arguments: {} }));
      expect(ov.counts).toMatchObject({ tables: 48, views: 5, enums: 29 });
      expect(ov.source).toBe("cong-ty.sql");
      const t = json(await c.callTool({ name: "describe_table", arguments: { name: "hr_employees" } }));
      expect(t.referencedBy.length).toBeGreaterThan(20);
      expect(json(await c.callTool({ name: "list_relations", arguments: { table: "pm_issues" } })).total).toBeGreaterThan(5);
      expect(json(await c.callTool({ name: "list_tables", arguments: { ddl: "CREATE TABLE rieng (id int PRIMARY KEY);" } })).source).toBe("tham số ddl");
      await c.close();
    });

    it(`${label}: openapi — list_endpoints, describe_endpoint, auth_schemes`, async () => {
      const c = await connect(A, "/api/openapi", bearer(TOKEN_A));
      expect((await c.listTools()).tools.map((t) => t.name).sort()).toEqual(["auth_schemes", "describe_endpoint", "list_endpoints"]);
      const l = json(await c.callTool({ name: "list_endpoints", arguments: { limit: 200 } }));
      expect(l).toMatchObject({ total: 34, source: "cong-ty.openapi.yaml" });
      const d = json(await c.callTool({ name: "describe_endpoint", arguments: { id: "createEmployee" } }));
      expect(d.requestBody.content["application/json"].schema.properties.full_name).toBeDefined();
      expect(json(await c.callTool({ name: "auth_schemes", arguments: {} })).schemes.map((s: { name: string }) => s.name).sort()).toEqual(["apiKeyAuth", "bearerAuth", "oauth2"]);
      await c.close();
    });
  }
});

describe("HTTP thật: db khi không có cơ sở dữ liệu (server A) — lỗi sạch, không lộ bí mật (MCP-016)", () => {
  it("công cụ cấu trúc trả db_error rõ ràng; công cụ đọc dòng có mặt (production + có token) nhưng cũng báo lỗi sạch", async () => {
    const c = await v2(A, "/api/db", bearer(TOKEN_A));
    expect((await c.listTools()).tools.map((t) => t.name)).toEqual(expect.arrayContaining(["run_select", "sample_rows"]));
    const r = await c.callTool({ name: "list_tables", arguments: {} });
    expect(r.isError).toBe(true);
    expect(json(r).error.code).toBe("db_error");
    expect(text(r)).toContain("DATABASE_URL");
    const rej = await c.callTool({ name: "run_select", arguments: { sql: "SELECT 1; DROP TABLE x" } });
    expect(json(rej).error.code).toBe("rejected");
    await c.close();
  });
});

describe("HTTP thật: server B (server thử TẮT)", () => {
  it("/api/test/* → 404 JSON có CORS; chỉ mục nói testServers = disabled", async () => {
    for (const name of ["ghi-demo", "doc-doc", "hay-loi", "nhieu-kieu-schema", "can-token", "khong-cors", "trung-ten"]) {
      const res = await fetch(`${B}/api/test/${name}`, { method: "POST", headers: { ...RPC_HEADERS, Origin: ORIGIN }, body: LIST });
      expect(res.status, name).toBe(404);
      expect(await res.json()).toEqual({ error: "not_found" });
    }
    const idx = (await (await fetch(`${B}/api`)).json()) as { testServers: string; servers: Array<{ kind: string }> };
    expect(idx.testServers).toBe("disabled");
    expect(idx.servers.every((s) => s.kind === "product")).toBe(true);
  });

  it.skipIf(!B_HAS_DB)("Neon thật qua HTTP: schema_overview, describe_table và run_select trên jn_mock; ca tấn công bị từ chối", async () => {
    const c = await v2(B, "/api/db", bearer(TOKEN_B));
    const ov = json(await c.callTool({ name: "schema_overview", arguments: {} }));
    expect(ov.counts).toMatchObject({ tables: 48, views: 5, enums: 29 });
    const q = json(await c.callTool({ name: "run_select", arguments: { sql: "SELECT count(*) AS n FROM hr_employees" } }));
    expect(q.rows[0].n).toBe("320");
    expect(json(await c.callTool({ name: "run_select", arguments: { sql: "SELECT pg_read_file('/etc/passwd')" } })).error.code).toBe("rejected");
    await c.close();
  });
});
