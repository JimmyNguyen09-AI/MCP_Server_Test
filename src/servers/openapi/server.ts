import { McpServer, type CallToolResult } from "@modelcontextprotocol/server";
import { createMcpServer } from "@/lib/mcp/server-options";
import * as z from "zod/v4";
import type { Env } from "@/lib/env";
import { LIMITS } from "@/lib/mcp/limits";
import { byteLength, capList, errorResult, jsonResult } from "@/lib/mcp/result";
import { foldVi, suggestNames } from "@/lib/structure/model";
import { StructureError } from "@/lib/structure/tools";
import { readDataFile } from "@/servers/schema/server";
import { resolveRefs, type DerefOptions } from "./deref";
import { buildEndpointIndex, findEndpoint, type EndpointRef } from "./index-endpoints";
import { SpecError, loadSpec, type Spec } from "./loader";

const READ_ONLY = { readOnlyHint: true, openWorldHint: false } as const;
const LIST_BUDGET = LIMITS.MAX_RESULT_BYTES - 6144;
/** Độ sâu $ref thử lần lượt cho tới khi kết quả vừa trần cỡ. */
const DEPTH_LEVELS = [LIMITS.MAX_REF_DEPTH, 3, 2, 1, 0] as const;

type Rec = Record<string, unknown>;
const isObject = (v: unknown): v is Rec => typeof v === "object" && v !== null && !Array.isArray(v);
const str = (v: unknown, max: number = LIMITS.MAX_TEXT_CHARS): string | undefined => (typeof v === "string" && v !== "" ? (v.length > max ? `${v.slice(0, max)}…` : v) : undefined);

interface Loaded {
  spec: Spec;
  endpoints: EndpointRef[];
  warnings: string[];
  source: string;
}

const cache = new Map<string, Loaded>();

function load(env: Env, args: { spec?: string }, dataDir?: string): Loaded {
  const build = (text: string, source: string): Loaded => {
    const spec = loadSpec(text);
    const idx = buildEndpointIndex(spec);
    return { spec, ...idx, source };
  };
  if (args.spec !== undefined) return build(args.spec, "tham số spec");
  const hit = dataDir ? undefined : cache.get(env.openapiFile);
  if (hit) return hit;
  const loaded = build(readDataFile(env.openapiFile, dataDir, LIMITS.MAX_SPEC_BYTES), env.openapiFile);
  if (!dataDir) cache.set(env.openapiFile, loaded);
  return loaded;
}

/** Phương án bảo mật hiệu lực: thao tác ghi đè mức gốc; [] là công khai. */
function effectiveSecurity(spec: Spec, op: Rec): Array<{ scheme: string; scopes: string[] }> {
  const req = Array.isArray(op.security) ? op.security : Array.isArray(spec.security) ? spec.security : [];
  return normalizeSecurity(req);
}
function normalizeSecurity(req: unknown[]): Array<{ scheme: string; scopes: string[] }> {
  const out: Array<{ scheme: string; scopes: string[] }> = [];
  for (const r of req) {
    if (!isObject(r)) continue;
    for (const [scheme, scopes] of Object.entries(r)) out.push({ scheme, scopes: Array.isArray(scopes) ? scopes.map(String) : [] });
  }
  return out;
}
const isPublic = (req: unknown[]): boolean => req.length === 0 || req.some((r) => isObject(r) && Object.keys(r).length === 0);

export function createOpenApiServer(deps: { env: Env; dataDir?: string }): McpServer {
  const server = createMcpServer("jn-mcp-openapi");
  const specParam = z
    .string()
    .max(LIMITS.MAX_INLINE_CHARS)
    .optional()
    .describe(`Văn bản OpenAPI 3.x (JSON hoặc YAML) dùng thay tệp mẫu, tối đa ${LIMITS.MAX_INLINE_CHARS} ký tự; không được lưu.`);

  function run(args: { spec?: string }, fn: (l: Loaded) => CallToolResult): CallToolResult {
    try {
      return fn(load(deps.env, args, deps.dataDir));
    } catch (err) {
      if (err instanceof StructureError) return errorResult(err.code, err.message);
      if (err instanceof SpecError) {
        return errorResult(err.code === "too_large" || err.code === "too_many_endpoints" ? "too_large" : "invalid_argument", err.message);
      }
      return errorResult("source_unavailable", "Không đọc được nguồn OpenAPI.");
    }
  }

  // ---- list_endpoints ----
  server.registerTool(
    "list_endpoints",
    {
      title: "Liệt kê endpoint",
      description:
        "Liệt kê các endpoint của một tài liệu OpenAPI 3.x (id, method, path, tóm tắt, nhóm, có cần xác thực không). Lọc theo tag, method, chữ (không phân biệt dấu); phân trang bằng limit/offset. Chỉ cấu trúc API.",
      inputSchema: z.object({
        filter: z.string().max(100).optional().describe("Chữ trong path, tóm tắt hoặc operationId."),
        tag: z.string().max(100).optional(),
        method: z.enum(["GET", "PUT", "POST", "DELETE", "OPTIONS", "HEAD", "PATCH", "TRACE", "get", "put", "post", "delete", "options", "head", "patch", "trace"]).optional(),
        limit: z.number().int().min(1).max(LIMITS.LIST_MAX_LIMIT).optional().describe(`Mặc định ${LIMITS.LIST_DEFAULT_LIMIT}.`),
        offset: z.number().int().min(0).optional(),
        spec: specParam,
      }),
      annotations: READ_ONLY,
    },
    (args) =>
      run(args, ({ spec, endpoints, warnings, source }) => {
        const f = args.filter ? foldVi(args.filter) : undefined;
        const tag = args.tag ? foldVi(args.tag) : undefined;
        const method = args.method?.toUpperCase();
        const matched = endpoints.filter((e) => {
          if (method && e.method !== method) return false;
          if (tag && !(Array.isArray(e.operation.tags) ? e.operation.tags : []).some((t) => foldVi(String(t)) === tag)) return false;
          if (f && !foldVi(`${e.path} ${str(e.operation.summary) ?? ""} ${e.id}`).includes(f)) return false;
          return true;
        });
        const offset = args.offset ?? 0;
        const limit = args.limit ?? LIMITS.LIST_DEFAULT_LIMIT;
        const page = matched.slice(offset, offset + limit).map((e) => {
          const sec = Array.isArray(e.operation.security) ? e.operation.security : Array.isArray(spec.security) ? spec.security : [];
          return {
            id: e.id,
            method: e.method,
            path: e.path,
            ...(str(e.operation.summary, 200) ? { summary: str(e.operation.summary, 200) } : {}),
            tags: Array.isArray(e.operation.tags) ? e.operation.tags.map(String) : [],
            deprecated: Boolean(e.operation.deprecated),
            auth: isPublic(sec) ? "none" : "required",
          };
        });
        const capped = capList(page, LIST_BUDGET);
        const end = offset + capped.items.length;
        const tagCounts = new Map<string, number>();
        for (const e of endpoints) for (const t of Array.isArray(e.operation.tags) ? e.operation.tags : []) tagCounts.set(String(t), (tagCounts.get(String(t)) ?? 0) + 1);
        const info = isObject(spec.info) ? spec.info : {};
        return jsonResult({
          source,
          summary: `${matched.length} endpoint${args.filter || args.tag || args.method ? " khớp bộ lọc" : ""}` + (capped.items.length ? `; hiển thị ${offset + 1}–${end}.` : "."),
          info: { ...(str(info.title, 200) ? { title: str(info.title, 200) } : {}), ...(str(info.version, 50) ? { version: str(info.version, 50) } : {}) },
          total: matched.length,
          offset,
          endpoints: capped.items,
          ...(end < matched.length ? { nextOffset: end } : {}),
          tags: [...tagCounts.entries()].map(([name, count]) => ({ name, count })).slice(0, 50),
          ...(warnings.length ? { warnings: warnings.slice(0, 10) } : {}),
        });
      }),
  );

  // ---- describe_endpoint ----
  server.registerTool(
    "describe_endpoint",
    {
      title: "Mô tả endpoint",
      description:
        "Mô tả một endpoint: tham số, requestBody, phản hồi (schema đã giải $ref nội bộ, có giới hạn độ sâu và kích thước) và cơ chế xác thực hiệu lực. id là operationId hoặc \"METHOD /path\".",
      inputSchema: z.object({ id: z.string().min(1).max(200).describe('operationId hoặc "GET /duong-dan".'), spec: specParam }),
      annotations: READ_ONLY,
    },
    (args) =>
      run(args, ({ spec, endpoints, source }) => {
        const e = findEndpoint(endpoints, args.id);
        if (!e) {
          return errorResult("not_found", `Không có endpoint "${args.id.slice(0, 60)}".`, { suggestions: suggestNames(endpoints.map((x) => x.id), args.id) });
        }
        const op = e.operation;
        // Tham số: mức path được kế thừa, mức thao tác ghi đè theo (name, in).
        const rawParams: unknown[] = [...(Array.isArray(e.pathItem.parameters) ? e.pathItem.parameters : []), ...(Array.isArray(op.parameters) ? op.parameters : [])];
        const raw: Rec = {
          parameters: rawParams,
          requestBody: op.requestBody,
          responses: isObject(op.responses) ? op.responses : {},
        };
        const security = effectiveSecurity(spec, op);

        const build = (depth: number) => {
          const opts: DerefOptions = { maxDepth: depth, maxProperties: LIMITS.MAX_SCHEMA_PROPERTIES, maxText: LIMITS.MAX_TEXT_CHARS };
          const r = resolveRefs(raw, spec, opts);
          const v = r.value as { parameters: unknown[]; requestBody?: unknown; responses: Rec };
          const byKey = new Map<string, Rec>();
          for (const p of v.parameters) if (isObject(p)) byKey.set(`${String(p.in)}:${String(p.name)}`, p);
          const params = capList([...byKey.values()], 30_000).items.map((p) => ({
            name: p.name,
            in: p.in,
            required: p.in === "path" ? true : Boolean(p.required),
            ...(p.description !== undefined ? { description: p.description } : {}),
            ...(p.schema !== undefined ? { schema: p.schema } : {}),
            ...(p.style !== undefined ? { style: p.style } : {}),
            ...(p.explode !== undefined ? { explode: p.explode } : {}),
          }));
          const responses = capList(
            Object.entries(v.responses).map(([status, resp]) => {
              const x = isObject(resp) ? resp : {};
              return { status, ...(x.description !== undefined ? { description: x.description } : {}), ...(x.content !== undefined ? { content: x.content } : {}) };
            }),
            50_000,
          ).items;
          const result = {
            source,
            summary: `${e.method} ${e.path}: ${params.length} tham số, ${v.requestBody ? "có" : "không có"} requestBody, ${responses.length} phản hồi, xác thực ${security.length ? security.map((s) => s.scheme).join(" | ") : "không cần"}.`,
            id: e.id,
            method: e.method,
            path: e.path,
            ...(str(op.summary, 300) ? { summary_text: str(op.summary, 300) } : {}),
            ...(str(op.description, 1000) ? { description: str(op.description, 1000) } : {}),
            tags: Array.isArray(op.tags) ? op.tags.map(String) : [],
            deprecated: Boolean(op.deprecated),
            parameters: params,
            ...(v.requestBody !== undefined ? { requestBody: v.requestBody } : {}),
            responses,
            security,
            schemaDetail: depth === LIMITS.MAX_REF_DEPTH && !r.truncated ? "full" : "reduced",
          };
          return result;
        };

        for (const depth of DEPTH_LEVELS) {
          const result = build(depth);
          if (byteLength(JSON.stringify(result)) <= LIMITS.MAX_RESULT_BYTES) return jsonResult(result);
        }
        return errorResult("too_large", "Mô tả endpoint quá lớn ngay cả khi bỏ hết schema lồng nhau.");
      }),
  );

  // ---- auth_schemes ----
  server.registerTool(
    "auth_schemes",
    {
      title: "Cơ chế xác thực",
      description: "Liệt kê các cơ chế xác thực khai báo trong tài liệu (bearer, API key, OAuth2 kèm flows và tên scope) và bảo mật áp dụng toàn cục. Không chứa bí mật.",
      inputSchema: z.object({ spec: specParam }),
      annotations: READ_ONLY,
    },
    (args) =>
      run(args, ({ spec, source }) => {
        const comps = isObject(spec.components) ? spec.components : {};
        const raw = isObject(comps.securitySchemes) ? comps.securitySchemes : {};
        const resolved = resolveRefs(raw, spec, { maxDepth: 2, maxProperties: LIMITS.MAX_SCHEMA_PROPERTIES, maxText: LIMITS.MAX_TEXT_CHARS }).value as Rec;
        const schemes = Object.entries(resolved).slice(0, 50).map(([name, s]) => {
          const x = isObject(s) ? s : {};
          const flows = isObject(x.flows)
            ? Object.entries(x.flows).map(([type, f]) => {
                const fl = isObject(f) ? f : {};
                return {
                  type,
                  ...(str(fl.authorizationUrl, 300) ? { authorizationUrl: str(fl.authorizationUrl, 300) } : {}),
                  ...(str(fl.tokenUrl, 300) ? { tokenUrl: str(fl.tokenUrl, 300) } : {}),
                  ...(str(fl.refreshUrl, 300) ? { refreshUrl: str(fl.refreshUrl, 300) } : {}),
                  scopes: isObject(fl.scopes) ? Object.keys(fl.scopes) : [],
                };
              })
            : undefined;
          return {
            name,
            type: str(x.type, 30) ?? "unknown",
            ...(str(x.scheme, 30) ? { scheme: str(x.scheme, 30) } : {}),
            ...(str(x.bearerFormat, 30) ? { bearerFormat: str(x.bearerFormat, 30) } : {}),
            ...(str(x.in, 20) ? { in: str(x.in, 20) } : {}),
            ...(str(x.name, 100) ? { parameterName: str(x.name, 100) } : {}),
            ...(flows ? { flows } : {}),
            ...(str(x.openIdConnectUrl, 300) ? { openIdConnectUrl: str(x.openIdConnectUrl, 300) } : {}),
            ...(str(x.description, 300) ? { description: str(x.description, 300) } : {}),
          };
        });
        const globalSecurity = normalizeSecurity(Array.isArray(spec.security) ? spec.security : []);
        return jsonResult({
          source,
          summary: `${schemes.length} cơ chế xác thực: ${schemes.map((s) => `${s.name} (${s.type})`).join(", ") || "không có"}.`,
          schemes,
          globalSecurity,
        });
      }),
  );

  return server;
}
