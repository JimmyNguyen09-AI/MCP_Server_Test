import { parse as parseYaml } from "yaml";
import { LIMITS } from "@/lib/mcp/limits";

export type Spec = Record<string, unknown> & { paths: Record<string, unknown> };

export class SpecError extends Error {
  constructor(
    public readonly code: "too_large" | "unsupported_version" | "invalid_document" | "too_many_endpoints",
    message: string,
  ) {
    super(message);
    this.name = "SpecError";
  }
}

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

/** Đọc OpenAPI 3.x dạng JSON hoặc YAML. Thông điệp lỗi do ta viết: không chứa nội dung tài liệu. */
export function loadSpec(text: string): Spec {
  if (text.length > LIMITS.MAX_SPEC_BYTES || Buffer.byteLength(text, "utf8") > LIMITS.MAX_SPEC_BYTES) {
    throw new SpecError("too_large", `Tài liệu OpenAPI quá lớn (tối đa ${LIMITS.MAX_SPEC_BYTES} byte).`);
  }
  const trimmed = text.trim();
  if (trimmed === "") throw new SpecError("invalid_document", "Tài liệu OpenAPI rỗng.");
  let doc: unknown;
  try {
    doc = trimmed.startsWith("{") || trimmed.startsWith("[") ? JSON.parse(trimmed) : parseYaml(trimmed, { maxAliasCount: 100 });
  } catch {
    throw new SpecError("invalid_document", "Không đọc được tài liệu: không phải JSON hoặc YAML hợp lệ (hoặc quá phức tạp).");
  }
  if (!isObject(doc)) throw new SpecError("invalid_document", "Gốc của tài liệu OpenAPI phải là một đối tượng.");
  if (typeof doc.openapi !== "string") {
    if (doc.swagger !== undefined) throw new SpecError("unsupported_version", "Chỉ hỗ trợ OpenAPI 3.x (tài liệu này là Swagger 2.0).");
    throw new SpecError("invalid_document", "Thiếu trường openapi.");
  }
  if (!/^3\.\d+(\.\d+)?([-+].*)?$/.test(doc.openapi)) {
    throw new SpecError("unsupported_version", `Chỉ hỗ trợ OpenAPI 3.x (tài liệu khai ${doc.openapi.slice(0, 20)}).`);
  }
  if (!isObject(doc.paths)) throw new SpecError("invalid_document", "Thiếu hoặc sai trường paths.");
  return doc as Spec;
}
