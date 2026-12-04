import { describe, expect, it } from "vitest";
import { readEnv } from "@/lib/env";
import { LIMITS } from "@/lib/mcp/limits";
import { byteLength } from "@/lib/mcp/result";
import { createOpenApiServer } from "@/servers/openapi/server";
import { connectServer } from "../helpers/connect-server";
import { toolJson, toolText } from "../helpers/route-client";

async function open(envOver: Record<string, string> = {}) {
  const env = readEnv({ NODE_ENV: "development", ...envOver });
  return connectServer(() => createOpenApiServer({ env }));
}

describe("server openapi: khai báo (MCP-031…033)", () => {
  it("đúng 3 công cụ, đều chỉ-đọc; mỗi công cụ có tham số spec ≤ 200 000 ký tự", async () => {
    const { client, close } = await open();
    const tools = (await client.listTools()).tools;
    expect(tools.map((t) => t.name).sort()).toEqual(["auth_schemes", "describe_endpoint", "list_endpoints"]);
    for (const t of tools) {
      expect(t.annotations).toMatchObject({ readOnlyHint: true, openWorldHint: false });
      expect((t.inputSchema.properties as Record<string, { maxLength?: number }>).spec?.maxLength).toBe(LIMITS.MAX_INLINE_CHARS);
    }
    await close();
  });
});

describe("list_endpoints trên data/cong-ty.openapi.yaml", () => {
  it("34 endpoint, kèm nguồn, thông tin API, số endpoint theo nhóm; mỗi endpoint có id / method / path / auth", async () => {
    const { client, close } = await open();
    const r = toolJson(await client.callTool({ name: "list_endpoints", arguments: { limit: 200 } }));
    expect(r.source).toBe("cong-ty.openapi.yaml");
    expect(r.total).toBe(34);
    expect(r.info).toMatchObject({ title: "Lam Mẫu Work API (giả lập)", version: "1.4.0" });
    expect(r.tags.map((t: { name: string; count: number }) => t.name).sort()).toEqual(["Dự án", "Hệ thống", "Kinh doanh", "Nhân sự"]);
    expect(r.tags.reduce((n: number, t: { count: number }) => n + t.count, 0)).toBe(34);
    const health = r.endpoints.find((e: { id: string }) => e.id === "getHealth");
    expect(health).toMatchObject({ method: "GET", path: "/health", auth: "none", tags: ["Hệ thống"] });
    expect(r.endpoints.find((e: { id: string }) => e.id === "listAuditLog").auth).toBe("required");
    expect(r.endpoints.find((e: { id: string }) => e.id === "deleteEmployee").deprecated).toBe(true);
    expect(byteLength(JSON.stringify(r))).toBeLessThanOrEqual(LIMITS.MAX_RESULT_BYTES);
    await close();
  });

  it("lọc theo tag, method, chữ (không dấu); phân trang với nextOffset", async () => {
    const { client, close } = await open();
    const call = async (args: Record<string, unknown>) => toolJson(await client.callTool({ name: "list_endpoints", arguments: args }));
    expect((await call({ tag: "hệ thống" })).total).toBe(4);
    expect((await call({ method: "post" })).endpoints.every((e: { method: string }) => e.method === "POST")).toBe(true);
    expect((await call({ filter: "hoa don" })).endpoints.map((e: { id: string }) => e.id)).toEqual(expect.arrayContaining(["listInvoices", "createInvoice", "getInvoice", "recordPayment"]));
    const p1 = await call({ limit: 10 });
    expect(p1.endpoints).toHaveLength(10);
    expect(p1.nextOffset).toBe(10);
    const last = await call({ limit: 10, offset: 30 });
    expect(last.endpoints).toHaveLength(4);
    expect(last.nextOffset).toBeUndefined();
    expect((await call({ tag: "khong-co" })).total).toBe(0);
    await close();
  });

  it.each([[{ limit: 0 }], [{ limit: 201 }], [{ limit: 500 }], [{ offset: -1 }], [{ method: "FETCH" }], [{ limit: "x" }]])("tham số sai %j → lỗi xác thực", async (args) => {
    const { client, close } = await open();
    expect((await client.callTool({ name: "list_endpoints", arguments: args })).isError).toBe(true);
    await close();
  });
});

describe("describe_endpoint (MCP-032)", () => {
  it("POST /employees: requestBody đã giải $ref, ví dụ, phản hồi; vòng tham chiếu có circular", async () => {
    const { client, close } = await open();
    const r = toolJson(await client.callTool({ name: "describe_endpoint", arguments: { id: "createEmployee" } }));
    expect(r).toMatchObject({ id: "createEmployee", method: "POST", path: "/employees", tags: ["Nhân sự"], deprecated: false });
    const body = r.requestBody;
    expect(body.required).toBe(true);
    expect(Object.keys(body.content)).toEqual(["application/json"]);
    expect(Object.keys(body.content["application/json"].schema.properties)).toEqual(["full_name", "email", "department_id", "title_id", "manager_id", "hired_on"]);
    expect(body.content["application/json"].examples.mau.value.email).toBe("nv0321@example.com");
    const ok = r.responses.find((x: { status: string }) => x.status === "201");
    const emp = ok.content["application/json"].schema;
    expect(emp.properties.status.enum).toEqual(["probation", "active", "on_leave", "terminated"]);
    expect(emp.properties.manager).toEqual({ $ref: "#/components/schemas/Employee", circular: true });
    expect(emp.properties.department.properties.parent).toEqual({ $ref: "#/components/schemas/Department", circular: true });
    expect(r.responses.map((x: { status: string }) => x.status)).toEqual(["201", "400", "409"].filter((s) => r.responses.some((x: { status: string }) => x.status === s)));
    expect(r.schemaDetail).toBe("full");
    await close();
  });

  it("tham số mức path được kế thừa và $ref tham số được giải; tham số query của danh sách", async () => {
    const { client, close } = await open();
    const get = toolJson(await client.callTool({ name: "describe_endpoint", arguments: { id: "getEmployee" } }));
    expect(get.parameters).toEqual([expect.objectContaining({ name: "id", in: "path", required: true, schema: { type: "integer", format: "int64" } })]);
    const list = toolJson(await client.callTool({ name: "describe_endpoint", arguments: { id: "listEmployees" } }));
    expect(list.parameters.map((p: { name: string }) => p.name)).toEqual(["page", "limit", "department_id", "status", "q"]);
    expect(list.parameters.find((p: { name: string }) => p.name === "limit").schema).toMatchObject({ minimum: 1, maximum: 200, default: 50 });
    await close();
  });

  it("hai kiểu id (operationId và 'METHOD path') cho cùng kết quả", async () => {
    const { client, close } = await open();
    const a = toolJson(await client.callTool({ name: "describe_endpoint", arguments: { id: "createEmployee" } }));
    const b = toolJson(await client.callTool({ name: "describe_endpoint", arguments: { id: "post /employees" } }));
    expect(b).toEqual(a);
    await close();
  });

  it("security hiệu lực: kế thừa toàn cục, ghi đè ở thao tác, [] là công khai, oauth2 kèm scope", async () => {
    const { client, close } = await open();
    const sec = async (id: string) => toolJson(await client.callTool({ name: "describe_endpoint", arguments: { id } })).security;
    expect(await sec("getEmployee")).toEqual([{ scheme: "bearerAuth", scopes: [] }]);
    expect(await sec("getHealth")).toEqual([]);
    expect(await sec("createProject")).toEqual([{ scheme: "oauth2", scopes: ["write:projects"] }]);
    expect(await sec("testWebhook")).toEqual([{ scheme: "apiKeyAuth", scopes: [] }]);
    await close();
  });

  it("id lạ → not_found + gợi ý; id tấn công không gây lỗi lạ; id quá dài → lỗi xác thực", async () => {
    const { client, close } = await open();
    const lost = toolJson(await client.callTool({ name: "describe_endpoint", arguments: { id: "listEmploye" } }));
    expect(lost.error.code).toBe("not_found");
    expect(lost.error.suggestions).toContain("listEmployees");
    expect(toolJson(await client.callTool({ name: "describe_endpoint", arguments: { id: "'; DROP TABLE x; --" } })).error.code).toBe("not_found");
    expect((await client.callTool({ name: "describe_endpoint", arguments: { id: "x".repeat(300) } })).isError).toBe(true);
    await close();
  });

  it("multipart và phản hồi không có content được mô tả", async () => {
    const { client, close } = await open();
    const up = toolJson(await client.callTool({ name: "describe_endpoint", arguments: { id: "uploadFile" } }));
    expect(up.requestBody.content["multipart/form-data"].schema.properties.file).toMatchObject({ type: "string", format: "binary" });
    const wh = toolJson(await client.callTool({ name: "describe_endpoint", arguments: { id: "testWebhook" } }));
    expect(wh.responses[0]).toMatchObject({ status: "202" });
    expect(wh.responses[0].content).toBeUndefined();
    await close();
  });
});

describe("auth_schemes (MCP-033)", () => {
  it("bearer, apiKey (in + tên tiêu đề), oauth2 (flows + tên scope), bảo mật toàn cục", async () => {
    const { client, close } = await open();
    const r = toolJson(await client.callTool({ name: "auth_schemes", arguments: {} }));
    const by = (n: string) => r.schemes.find((s: { name: string }) => s.name === n);
    expect(by("bearerAuth")).toMatchObject({ type: "http", scheme: "bearer", bearerFormat: "JWT" });
    expect(by("apiKeyAuth")).toMatchObject({ type: "apiKey", in: "header", parameterName: "X-API-Key" });
    expect(by("oauth2").flows.map((f: { type: string }) => f.type).sort()).toEqual(["authorizationCode", "clientCredentials"]);
    expect(by("oauth2").flows.find((f: { type: string }) => f.type === "authorizationCode")).toMatchObject({ authorizationUrl: "https://auth.lam-mau.example.com/authorize", scopes: ["read:audit", "write:projects", "read:all"] });
    expect(r.globalSecurity).toEqual([{ scheme: "bearerAuth", scopes: [] }]);
    expect(toolText(await client.callTool({ name: "auth_schemes", arguments: {} }))).not.toMatch(/secret|password/i);
    await close();
  });
});

describe("nguồn, lỗi và giới hạn (MCP-006, 008, 030, 034)", () => {
  it("tham số spec truyền thẳng được dùng thay tệp mẫu; spec hỏng → invalid_argument, không lộ nội dung", async () => {
    const { client, close } = await open();
    const spec = JSON.stringify({ openapi: "3.0.3", info: { title: "Riêng", version: "9" }, paths: { "/x": { get: { operationId: "getX", responses: { "200": { description: "ok" } } } } } });
    const r = toolJson(await client.callTool({ name: "list_endpoints", arguments: { spec } }));
    expect(r.source).toBe("tham số spec");
    expect(r.endpoints.map((e: { id: string }) => e.id)).toEqual(["getX"]);
    const bad = await client.callTool({ name: "list_endpoints", arguments: { spec: "swagger: '2.0'\nSECRETVALUE: 1" } });
    expect(toolJson(bad).error.code).toBe("invalid_argument");
    expect(toolText(bad)).not.toContain("SECRETVALUE");
    expect((await client.callTool({ name: "list_endpoints", arguments: { spec: "x".repeat(LIMITS.MAX_INLINE_CHARS + 1) } })).isError).toBe(true);
    await close();
  });

  it.each(["../etc/passwd", "a/b.yaml", ".env", "khong-co.yaml"])("OPENAPI_FILE=%s → source_unavailable, lỗi sạch", async (file) => {
    const { client, close } = await open({ OPENAPI_FILE: file });
    const r = await client.callTool({ name: "list_endpoints", arguments: {} });
    expect(toolJson(r).error.code).toBe("source_unavailable");
    expect(toolText(r)).not.toMatch(/\/home|\/tmp|\/etc|ENOENT/);
    await close();
  });

  it("đặc tả khổng lồ (150 thuộc tính × 8 cấp, mỗi cấp trỏ tới cấp sau, không chu trình): describe_endpoint vẫn ≤ 64 KiB và schemaDetail 'reduced'", async () => {
    const schemas: Record<string, unknown> = {};
    for (let level = 0; level < 8; level++) {
      schemas[`L${level}`] = { type: "object", properties: Object.fromEntries(Array.from({ length: 150 }, (_, i) => [`thuoc_tinh_${i}`, level < 7 ? { $ref: `#/components/schemas/L${level + 1}` } : { type: "string", description: "mô tả " + "x".repeat(40) }])) };
    }
    const spec = JSON.stringify({ openapi: "3.1.0", info: { title: "Lớn", version: "1" }, paths: { "/lon": { post: { operationId: "lon", requestBody: { content: { "application/json": { schema: { $ref: "#/components/schemas/L0" } } } }, responses: { "200": { description: "ok", content: { "application/json": { schema: { $ref: "#/components/schemas/L0" } } } } } } } }, components: { schemas } });
    const { client, close } = await open();
    const started = Date.now();
    const r = await client.callTool({ name: "describe_endpoint", arguments: { id: "lon", spec } });
    expect(Date.now() - started).toBeLessThan(10_000);
    expect(byteLength(toolText(r))).toBeLessThanOrEqual(LIMITS.MAX_RESULT_BYTES);
    expect(r.isError).toBeFalsy();
    expect(toolJson(r).schemaDetail).toBe("reduced");
    await close();
  });

  it("500 endpoint: list_endpoints ≤ 64 KiB và phân trang được", async () => {
    const paths = Object.fromEntries(Array.from({ length: 500 }, (_, i) => [`/tai-nguyen-co-ten-rat-dai-${i}`, { get: { operationId: `layTaiNguyen${i}`, summary: "Tóm tắt dài ".repeat(12), tags: ["A"], responses: {} } }]));
    const spec = JSON.stringify({ openapi: "3.1.0", paths });
    const { client, close } = await open();
    const r = await client.callTool({ name: "list_endpoints", arguments: { spec, limit: 200 } });
    expect(byteLength(toolText(r))).toBeLessThanOrEqual(LIMITS.MAX_RESULT_BYTES);
    const j = toolJson(r);
    expect(j.total).toBe(500);
    expect(j.nextOffset).toBe(j.endpoints.length);
    await close();
  });

  it("kết quả không chứa đường dẫn hệ thống hay file://", async () => {
    const { client, close } = await open();
    for (const [name, args] of [["list_endpoints", {}], ["describe_endpoint", { id: "listIssues" }], ["auth_schemes", {}]] as const) {
      expect(toolText(await client.callTool({ name, arguments: args as Record<string, unknown> }))).not.toMatch(/file:\/\/|\/home\/|\/tmp\//);
    }
    await close();
  });
});
