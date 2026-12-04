import type { CallToolResult } from "@modelcontextprotocol/server";

export type ToolErrorCode =
  | "not_found"
  | "invalid_argument"
  | "too_large"
  | "source_unavailable"
  | "db_error"
  | "rejected"
  | "disabled";

const encoder = new TextEncoder();
export const byteLength = (s: string): number => encoder.encode(s).length;

/** Kết quả thành công: text = JSON gọn, structuredContent = cùng đối tượng (MCP-007). */
export function jsonResult(value: Record<string, unknown>): CallToolResult {
  return { content: [{ type: "text", text: JSON.stringify(value) }], structuredContent: value };
}

/** Lỗi nghiệp vụ: isError + {"error":{code,message,…}}. Thông điệp do ta viết, không chứa bí mật / đường dẫn. */
export function errorResult(code: ToolErrorCode, message: string, extra: Record<string, unknown> = {}): CallToolResult {
  const value = { error: { code, message, ...extra } };
  return { isError: true, content: [{ type: "text", text: JSON.stringify(value) }], structuredContent: value };
}

/** Giữ các phần tử đầu sao cho JSON của mảng không vượt `maxBytes`. */
export function capList<T>(
  items: readonly T[],
  maxBytes: number,
): { items: T[]; total: number; truncated: boolean; omitted: number } {
  const kept: T[] = [];
  let used = 2; // "[]"
  for (const item of items) {
    const size = byteLength(JSON.stringify(item)) + (kept.length > 0 ? 1 : 0);
    if (used + size > maxBytes) break;
    kept.push(item);
    used += size;
  }
  return { items: kept, total: items.length, truncated: kept.length < items.length, omitted: items.length - kept.length };
}
