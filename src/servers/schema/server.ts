import { readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import type { McpServer } from "@modelcontextprotocol/server";
import { createMcpServer } from "@/lib/mcp/server-options";
import type { Env } from "@/lib/env";
import { LIMITS } from "@/lib/mcp/limits";
import { finalizeModel } from "@/lib/structure/model";
import { StructureError, registerStructureTools } from "@/lib/structure/tools";
import type { StructureModel } from "@/lib/structure/types";
import { DdlError, parseDdl } from "./ddl-parser";

/** Tên tệp dữ liệu chỉ là tên thuần trong data/ (không `/`, không `..`, không tệp ẩn). */
const PLAIN_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/;

/** Đọc một tệp trong data/. Mọi lỗi đổi thành StructureError sạch (không đường dẫn, không thông điệp hệ điều hành). */
export function readDataFile(name: string, dataDir?: string, maxBytes: number = LIMITS.MAX_DDL_BYTES): string {
  if (!PLAIN_NAME.test(name) || name.includes("..")) throw new StructureError("source_unavailable", "Tên tệp dữ liệu không hợp lệ (chỉ nhận tên thuần trong thư mục data/).");
  // Đường dẫn mặc định phải "tĩnh" (process.cwd() + "data") để bộ đóng gói biết chỉ cần thư mục data/; thư mục tuỳ chọn chỉ dành cho test.
  const full = dataDir === undefined ? join(process.cwd(), "data", name) : join(/*turbopackIgnore: true*/ dataDir, name);
  try {
    if (statSync(full).size > maxBytes) throw new StructureError("too_large", `Tệp ${name} quá lớn (tối đa ${maxBytes} byte).`);
    return readFileSync(full, "utf8");
  } catch (err) {
    if (err instanceof StructureError) throw err;
    throw new StructureError("source_unavailable", `Không đọc được tệp dữ liệu ${name} (không có trong data/ của bản triển khai).`);
  }
}

export function ddlToModel(sql: string, source: string): StructureModel {
  try {
    const parsed = parseDdl(sql);
    const warnings = [...parsed.warnings];
    if (parsed.skippedStatements > 0) warnings.push(`Đã bỏ ${parsed.skippedStatements} câu lệnh không phải cấu trúc (INSERT, hàm, quyền, …).`);
    return finalizeModel({ source, tables: parsed.tables, views: parsed.views, enums: parsed.enums, warnings });
  } catch (err) {
    if (err instanceof DdlError) throw new StructureError("too_large", err.message);
    throw err;
  }
}

const cache = new Map<string, StructureModel>();

export function createSchemaServer(deps: { env: Env; dataDir?: string }): McpServer {
  const server = createMcpServer("jn-mcp-schema");
  registerStructureTools(server, {
    inline: true,
    load: ({ ddl }) => {
      if (ddl !== undefined) return ddlToModel(ddl, "tham số ddl");
      const key = deps.env.ddlFile;
      const hit = deps.dataDir ? undefined : cache.get(key);
      if (hit) return hit;
      const model = ddlToModel(readDataFile(deps.env.ddlFile, deps.dataDir), deps.env.ddlFile);
      if (!deps.dataDir) cache.set(key, model);
      return model;
    },
  });
  return server;
}
