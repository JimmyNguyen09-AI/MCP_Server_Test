import type { Spec } from "./loader";

export interface DerefOptions {
  /** Số lần nhảy $ref lồng nhau tối đa. */
  maxDepth: number;
  /** Số thuộc tính (properties) tối đa mỗi đối tượng schema. */
  maxProperties: number;
  /** Độ dài chuỗi tối đa. */
  maxText: number;
  /** Tổng số nút được duyệt tối đa (chặn "bom $ref": nhiều $ref không chu trình nở theo cấp số nhân). Mặc định 50 000. */
  maxNodes?: number;
}

const MAX_NESTING = 64;
const MAX_ARRAY = 100;
const MAX_KEYS = 200;

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const own = (o: object, k: string) => Object.prototype.hasOwnProperty.call(o, k);

/** Tra con trỏ JSON nội bộ ("#/components/schemas/X"). Không bao giờ đi qua __proto__ / constructor. */
function lookup(spec: Spec, ref: string): { found: true; value: unknown } | { found: false } {
  let cur: unknown = spec;
  for (const raw of ref.slice(2).split("/")) {
    let part = raw;
    try {
      part = decodeURIComponent(raw);
    } catch {
      /* giữ nguyên */
    }
    part = part.replaceAll("~1", "/").replaceAll("~0", "~");
    if (Array.isArray(cur)) {
      if (!/^\d+$/.test(part) || Number(part) >= cur.length) return { found: false };
      cur = cur[Number(part)];
    } else if (isObject(cur) && own(cur, part) && part !== "__proto__") {
      cur = cur[part];
    } else return { found: false };
  }
  return { found: true, value: cur };
}

/** Giải $ref NỘI BỘ có giới hạn độ sâu, phát hiện vòng, cắt thuộc tính / chuỗi quá lớn. Không đổi tài liệu gốc, không truy cập mạng hay tệp. */
export function resolveRefs(node: unknown, spec: Spec, opts: DerefOptions): { value: unknown; truncated: boolean } {
  let truncated = false;
  let nodes = 0;
  const maxNodes = opts.maxNodes ?? 50_000;

  function walk(n: unknown, stack: string[], nest: number): unknown {
    if (++nodes > maxNodes) {
      truncated = true;
      return isObject(n) && typeof n.$ref === "string" ? { $ref: n.$ref.slice(0, 200), truncated: true } : { "x-truncated": "quá lớn" };
    }
    if (typeof n === "string") return n.length > opts.maxText ? `${n.slice(0, opts.maxText)}…` : n;
    if (n === null || typeof n !== "object") return n;
    if (nest > MAX_NESTING) {
      truncated = true;
      return { "x-truncated": "lồng quá sâu" };
    }
    if (Array.isArray(n)) {
      if (n.length > MAX_ARRAY) truncated = true;
      return n.slice(0, MAX_ARRAY).map((x) => walk(x, stack, nest + 1));
    }
    const obj = n as Record<string, unknown>;
    if (typeof obj.$ref === "string") {
      const ref = obj.$ref;
      if (!ref.startsWith("#/")) return { $ref: ref.slice(0, 200), unresolved: "external" };
      if (stack.includes(ref)) return { $ref: ref, circular: true };
      const hit = lookup(spec, ref);
      if (!hit.found) return { $ref: ref, unresolved: "missing" };
      if (stack.length >= opts.maxDepth) {
        truncated = true;
        return { $ref: ref, truncated: true };
      }
      return walk(hit.value, [...stack, ref], nest + 1);
    }
    const out: Record<string, unknown> = {};
    let count = 0;
    for (const [k, v] of Object.entries(obj)) {
      if (k === "__proto__") continue;
      if (k === "properties" && isObject(v)) {
        const keys = Object.keys(v);
        const kept: Record<string, unknown> = {};
        for (const pk of keys.slice(0, opts.maxProperties)) if (pk !== "__proto__") kept[pk] = walk(v[pk], stack, nest + 1);
        out[k] = kept;
        if (keys.length > opts.maxProperties) {
          out.omittedProperties = keys.length - opts.maxProperties;
          truncated = true;
        }
        continue;
      }
      if (++count > MAX_KEYS) {
        out.omittedKeys = Object.keys(obj).length - MAX_KEYS;
        truncated = true;
        break;
      }
      out[k] = walk(v, stack, nest + 1);
    }
    return out;
  }

  const value = walk(node, [], 0);
  return { value, truncated };
}
