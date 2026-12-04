import type { Env } from "@/lib/env";
import { rowToolsStatus } from "./db/server";
import { TEST_SERVERS } from "./test/registry";

export const STRUCTURE_TOOLS = ["list_tables", "describe_table", "list_relations", "list_views", "describe_view", "schema_overview"] as const;
export const ROW_TOOLS = ["sample_rows", "run_select"] as const;
export const OPENAPI_TOOLS = ["list_endpoints", "describe_endpoint", "auth_schemes"] as const;

export interface ServerInfo {
  id: string;
  path: string;
  kind: "product" | "test";
  auth: "bearer" | "none";
  tools: string[];
  note?: string;
}

/** Danh sách server đang phục vụ theo cấu hình hiện tại. */
export function SERVER_INDEX(env: Env): { servers: ServerInfo[]; testServers: "enabled" | "disabled" } {
  const auth = env.authToken ? "bearer" : "none";
  const rows = rowToolsStatus(env);
  const servers: ServerInfo[] = [
    {
      id: "db",
      path: "/api/db",
      kind: "product",
      auth,
      tools: [...STRUCTURE_TOOLS, ...(rows.enabled ? ROW_TOOLS : [])],
      ...(rows.enabled ? {} : { note: `Công cụ đọc dòng (sample_rows, run_select) tắt: ${rows.reason}` }),
    },
    { id: "schema", path: "/api/schema", kind: "product", auth, tools: [...STRUCTURE_TOOLS] },
    { id: "openapi", path: "/api/openapi", kind: "product", auth, tools: [...OPENAPI_TOOLS] },
  ];
  if (env.enableTestServers) {
    for (const [name, entry] of Object.entries(TEST_SERVERS)) {
      servers.push({
        id: name,
        path: `/api/test/${name}`,
        kind: "test",
        auth: entry.def.auth === "none" ? "none" : "bearer",
        tools: [...entry.toolNames],
        ...(entry.def.cors ? {} : { note: "Cố ý KHÔNG gửi tiêu đề CORS." }),
      });
    }
  }
  return { servers, testServers: env.enableTestServers ? "enabled" : "disabled" };
}
