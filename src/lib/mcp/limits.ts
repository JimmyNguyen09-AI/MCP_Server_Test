// Mọi giới hạn ở MỘT chỗ (đặc tả MCP-006). Sửa ở đây thì sửa bảng trong docs/spec/mcp-servers.md.
export const LIMITS = {
  /** Thân yêu cầu tối đa (Vercel tự chặn ở 4,5 MB). */
  MAX_BODY_BYTES: 1_048_576,
  /** Văn bản truyền qua tham số `ddl` / `spec`. */
  MAX_INLINE_CHARS: 200_000,
  /** Kết quả JSON tối đa của công cụ sản phẩm. */
  MAX_RESULT_BYTES: 65_536,
  MAX_NAME_CHARS: 128,
  MAX_DDL_BYTES: 2_097_152,
  MAX_TABLES: 500,
  MAX_COLUMNS_PER_TABLE: 500,
  MAX_SPEC_BYTES: 5_242_880,
  MAX_ENDPOINTS: 2000,
  MAX_REF_DEPTH: 6,
  MAX_SCHEMA_PROPERTIES: 60,
  MAX_TEXT_CHARS: 500,
  LIST_DEFAULT_LIMIT: 50,
  LIST_MAX_LIMIT: 200,
  /** hay-loi: dưới maxDuration 60 s của route thử. */
  SLOW_MAX_MS: 55_000,
  BIG_RESULT_DEFAULT_BYTES: 2_097_152,
  /** Dưới giới hạn thân phản hồi 4,5 MB của Vercel. */
  BIG_RESULT_MAX_BYTES: 4_000_000,
} as const;
