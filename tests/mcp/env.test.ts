import { describe, expect, it } from "vitest";
import { readEnv } from "@/lib/env";

describe("readEnv (MCP-050)", () => {
  it("mặc định ngoài production: cho localhost mọi cổng, tắt server thử và công cụ đọc dòng", () => {
    const env = readEnv({ NODE_ENV: "development" });
    expect(env.allowedOrigins).toEqual(["http://localhost:*", "http://127.0.0.1:*"]);
    expect(env.enableTestServers).toBe(false);
    expect(env.enableRowTools).toBe(false);
    expect(env.production).toBe(false);
    expect(env.dbSchema).toBe("jn_mock");
    expect(env.ddlFile).toBe("ban-sach.sql");
    expect(env.openapiFile).toBe("ban-sach.openapi.yaml");
  });

  it("production không đặt ALLOWED_ORIGINS thì không cho trình duyệt nào", () => {
    expect(readEnv({ NODE_ENV: "production" }).allowedOrigins).toEqual([]);
    expect(readEnv({ NODE_ENV: "production", ALLOWED_ORIGINS: "  " }).allowedOrigins).toEqual([]);
  });

  it("ALLOWED_ORIGINS tách theo dấu phẩy, cắt khoảng trắng, bỏ mục rỗng", () => {
    const env = readEnv({ ALLOWED_ORIGINS: " https://a.test , http://localhost:* ,," });
    expect(env.allowedOrigins).toEqual(["https://a.test", "http://localhost:*"]);
  });

  it("cờ bật chỉ nhận đúng chữ true", () => {
    expect(readEnv({ ENABLE_TEST_SERVERS: "true", ENABLE_ROW_TOOLS: "true" })).toMatchObject({
      enableTestServers: true,
      enableRowTools: true,
    });
    expect(readEnv({ ENABLE_TEST_SERVERS: "1", ENABLE_ROW_TOOLS: "TRUE" })).toMatchObject({
      enableTestServers: false,
      enableRowTools: false,
    });
  });

  it("chuỗi kết nối chỉ-đọc được ưu tiên hơn chuỗi chính; rỗng coi như không đặt", () => {
    expect(readEnv({ DATABASE_URL: "a", DATABASE_URL_READONLY: "b" }).databaseUrl).toBe("b");
    expect(readEnv({ DATABASE_URL: "a", DATABASE_URL_READONLY: "" }).databaseUrl).toBe("a");
    expect(readEnv({}).databaseUrl).toBeUndefined();
  });

  it("token rỗng coi như chưa đặt", () => {
    expect(readEnv({ MCP_AUTH_TOKEN: "" }).authToken).toBeUndefined();
    expect(readEnv({ MCP_AUTH_TOKEN: "x" }).authToken).toBe("x");
  });
});
