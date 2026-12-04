import { afterEach, describe, expect, it, vi } from "vitest";
import { GET, OPTIONS } from "@/app/api/route";
import { readEnv } from "@/lib/env";
import { SERVER_INDEX } from "@/servers";
import { createDbServer } from "@/servers/db/server";
import { createOpenApiServer } from "@/servers/openapi/server";
import { createSchemaServer } from "@/servers/schema/server";
import { FakeDb, miniCatalogAnswer } from "../helpers/fake-db";
import { connectServer } from "../helpers/connect-server";

afterEach(() => vi.unstubAllEnvs());

describe("GET /api: chỉ mục server (MCP-002)", () => {
  it("mặc định: db (chỉ cấu trúc, kèm lý do công cụ đọc dòng tắt), schema, openapi; server thử không có", async () => {
    vi.stubEnv("NODE_ENV", "development");
    const res = await GET(new Request("http://x.test/api", { headers: { origin: "http://localhost:3000" } }));
    expect(res.status).toBe(200);
    expect(res.headers.get("access-control-allow-origin")).toBe("http://localhost:3000");
    const body = (await res.json()) as { servers: Array<{ id: string; path: string; kind: string; auth: string; tools: string[]; note?: string }>; testServers: string };
    expect(body.testServers).toBe("disabled");
    expect(body.servers.map((s) => s.id)).toEqual(["db", "schema", "openapi"]);
    expect(body.servers[0].tools).toHaveLength(6);
    expect(body.servers[0].note).toContain("ENABLE_ROW_TOOLS");
    expect(body.servers.every((s) => s.auth === "none")).toBe(true);
  });

  it("đặt MCP_AUTH_TOKEN → auth bearer; không bao giờ lộ giá trị token; bật công cụ đọc dòng thì liệt kê", async () => {
    vi.stubEnv("NODE_ENV", "development");
    vi.stubEnv("MCP_AUTH_TOKEN", "tok-bi-mat-123456");
    vi.stubEnv("ENABLE_ROW_TOOLS", "true");
    vi.stubEnv("DATABASE_URL", "postgresql://u12345:PW-bi-mat@host.example/db");
    const text = await (await GET(new Request("http://x.test/api"))).text();
    expect(text).not.toContain("tok-bi-mat-123456");
    expect(text).not.toContain("PW-bi-mat");
    expect(text).not.toContain("host.example");
    const body = JSON.parse(text) as { servers: Array<{ id: string; auth: string; tools: string[] }> };
    expect(body.servers.every((s) => s.auth === "bearer")).toBe(true);
    expect(body.servers[0].tools).toEqual(expect.arrayContaining(["sample_rows", "run_select"]));
  });

  it("production + ENABLE_ROW_TOOLS + thiếu token → nói rõ lý do đóng mặc định", () => {
    const idx = SERVER_INDEX(readEnv({ NODE_ENV: "production", ENABLE_ROW_TOOLS: "true" }));
    expect(idx.servers[0].tools).toHaveLength(6);
    expect(idx.servers[0].note).toContain("MCP_AUTH_TOKEN");
  });

  it("ENABLE_TEST_SERVERS=true → liệt kê 7 server thử (kind test) kèm công cụ; can-token đòi bearer; khong-cors ghi rõ không CORS", () => {
    const idx = SERVER_INDEX(readEnv({ NODE_ENV: "development", ENABLE_TEST_SERVERS: "true" }));
    expect(idx.testServers).toBe("enabled");
    const tests = idx.servers.filter((s) => s.kind === "test");
    expect(tests.map((s) => s.id).sort()).toEqual(["can-token", "doc-doc", "ghi-demo", "hay-loi", "khong-cors", "nhieu-kieu-schema", "trung-ten"]);
    expect(tests.find((s) => s.id === "can-token")?.auth).toBe("bearer");
    expect(tests.find((s) => s.id === "khong-cors")?.note).toMatch(/CORS/);
    expect(tests.find((s) => s.id === "ghi-demo")?.path).toBe("/api/test/ghi-demo");
  });

  it("OPTIONS /api: preflight cho origin được phép", async () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("ALLOWED_ORIGINS", "https://app.test");
    const ok = await OPTIONS(new Request("http://x.test/api", { method: "OPTIONS", headers: { origin: "https://app.test", "access-control-request-method": "GET" } }));
    expect(ok.status).toBe(204);
    const bad = await OPTIONS(new Request("http://x.test/api", { method: "OPTIONS", headers: { origin: "https://evil.test", "access-control-request-method": "GET" } }));
    expect(bad.status).toBe(403);
  });

  it("tên công cụ khai báo trong chỉ mục khớp tools/list thật của db, schema, openapi", async () => {
    const env = readEnv({ NODE_ENV: "development", ENABLE_ROW_TOOLS: "true" });
    const idx = SERVER_INDEX(env).servers;
    const real = {
      db: () => createDbServer({ db: new FakeDb(miniCatalogAnswer), env }),
      schema: () => createSchemaServer({ env }),
      openapi: () => createOpenApiServer({ env }),
    };
    for (const [id, create] of Object.entries(real)) {
      const { client, close } = await connectServer(create);
      expect((await client.listTools()).tools.map((t) => t.name).sort(), id).toEqual([...idx.find((s) => s.id === id)!.tools].sort());
      await close();
    }
  });
});
