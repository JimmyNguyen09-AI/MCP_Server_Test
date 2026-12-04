import { LIMITS } from "@/lib/mcp/limits";
import { SpecError, type Spec } from "./loader";

export const HTTP_METHODS = ["get", "put", "post", "delete", "options", "head", "patch", "trace"] as const;

export interface EndpointRef {
  id: string;
  method: string; // viết hoa
  path: string;
  operation: Record<string, unknown>;
  pathItem: Record<string, unknown>;
}

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

/** id = operationId nếu có và duy nhất, ngược lại "METHOD path". */
export function buildEndpointIndex(spec: Spec): { endpoints: EndpointRef[]; warnings: string[] } {
  const endpoints: EndpointRef[] = [];
  const warnings: string[] = [];
  const used = new Set<string>();
  for (const [path, pathItem] of Object.entries(spec.paths)) {
    if (!path.startsWith("/") || !isObject(pathItem)) continue;
    for (const method of HTTP_METHODS) {
      const operation = pathItem[method];
      if (!isObject(operation)) continue;
      if (endpoints.length >= LIMITS.MAX_ENDPOINTS) throw new SpecError("too_many_endpoints", `Tài liệu có quá ${LIMITS.MAX_ENDPOINTS} endpoint.`);
      const fallback = `${method.toUpperCase()} ${path}`;
      let id = typeof operation.operationId === "string" && operation.operationId.trim() !== "" ? operation.operationId.trim() : fallback;
      if (used.has(id)) {
        warnings.push(`operationId trùng (${id.slice(0, 60)}): endpoint ${fallback} dùng "METHOD path" làm id.`);
        id = fallback;
      }
      used.add(id);
      endpoints.push({ id, method: method.toUpperCase(), path, operation, pathItem });
    }
  }
  return { endpoints, warnings };
}

/** Tìm theo operationId hoặc "METHOD path" (không phân biệt hoa thường, bỏ khoảng trắng thừa), kể cả khi endpoint có operationId. */
export function findEndpoint(endpoints: readonly EndpointRef[], input: string): EndpointRef | undefined {
  const q = input.trim().replace(/\s+/g, " ");
  if (q === "") return undefined;
  const exact = endpoints.find((e) => e.id === q);
  if (exact) return exact;
  const lower = q.toLowerCase();
  const ci = endpoints.filter((e) => e.id.toLowerCase() === lower);
  if (ci.length === 1) return ci[0];
  const m = /^(\w+) (\/.*)$/.exec(q);
  if (m) {
    const method = m[1].toUpperCase();
    return endpoints.find((e) => e.method === method && e.path === m[2]);
  }
  return undefined;
}
