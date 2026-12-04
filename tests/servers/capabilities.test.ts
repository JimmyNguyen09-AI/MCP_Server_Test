import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { readEnv } from "@/lib/env";
import { createDbServer } from "@/servers/db/server";
import { createOpenApiServer } from "@/servers/openapi/server";
import { createSchemaServer } from "@/servers/schema/server";
import { createCanTokenServer } from "@/servers/test/can-token";
import { createDocDocServer } from "@/servers/test/doc-doc";
import { createGhiDemoServer } from "@/servers/test/ghi-demo";
import { createHayLoiServer } from "@/servers/test/hay-loi";
import { createKhongCorsServer } from "@/servers/test/khong-cors";
import { createNhieuKieuSchemaServer } from "@/servers/test/nhieu-kieu-schema";
import { createTrungTenServer } from "@/servers/test/trung-ten";
import { connectServer } from "../helpers/connect-server";
import { FakeDb } from "../helpers/fake-db";

// MCP-002: dịch vụ không trạng thái (GET trả 405, không có luồng đứng riêng) nên KHÔNG thể đẩy thông báo "danh sách công cụ đổi".
// Khai báo `tools.listChanged: true` sẽ nói sai với client; SDK mặc định là true nên phải đặt rõ false.
const env = readEnv({ NODE_ENV: "test" });
const SERVERS: Array<[string, () => ReturnType<typeof createDbServer>]> = [
  ["db", () => createDbServer({ db: new FakeDb(), env })],
  ["schema", () => createSchemaServer({ env })],
  ["openapi", () => createOpenApiServer({ env })],
  ["ghi-demo", createGhiDemoServer],
  ["doc-doc", createDocDocServer],
  ["hay-loi", createHayLoiServer],
  ["nhieu-kieu-schema", createNhieuKieuSchemaServer],
  ["can-token", createCanTokenServer],
  ["khong-cors", createKhongCorsServer],
  ["trung-ten", createTrungTenServer],
];

describe("MCP-002: khả năng khai báo ở bước initialize", () => {
  it.each(SERVERS)("%s: có tools nhưng không hứa listChanged", async (_name, create) => {
    const { client, close } = await connectServer(create);
    try {
      const tools = client.getServerCapabilities()?.tools;
      expect(tools).toBeDefined();
      expect(tools?.listChanged).toBe(false);
    } finally {
      await close();
    }
  });
});

// Chốt chặn: server mới phải đi qua `createMcpServer`, nếu không sẽ quên `listChanged: false` mà bảng SERVERS ở trên không biết tới.
function tsFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((n) => {
    const p = join(dir, n);
    return statSync(p).isDirectory() ? tsFiles(p) : p.endsWith(".ts") ? [p] : [];
  });
}

describe("MCP-002: mọi server đi qua createMcpServer", () => {
  it("không nơi nào ngoài server-options.ts gọi thẳng `new McpServer(`", () => {
    const offenders = tsFiles("src").filter((f) => !f.endsWith("server-options.ts") && /new McpServer\(/.test(readFileSync(f, "utf8")));
    expect(offenders).toEqual([]);
  });
});
