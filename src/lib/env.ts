// Biến môi trường được đọc LÚC GỌI (không lúc nạp module) để test đổi được và để deploy lại không cần build lại.
export interface Env {
  /** Danh sách origin được phép gọi từ trình duyệt ("*", "http://localhost:*", …). */
  allowedOrigins: string[];
  /** Token Bearer cho db / schema / openapi. Không đặt = không đòi. */
  authToken?: string;
  enableTestServers: boolean;
  enableRowTools: boolean;
  /** Chuỗi kết nối: DATABASE_URL_READONLY được ưu tiên. KHÔNG bao giờ in / log. */
  databaseUrl?: string;
  dbSchema: string;
  production: boolean;
  testServerToken?: string;
  ddlFile: string;
  openapiFile: string;
}

const DEV_ORIGINS = ["http://localhost:*", "http://127.0.0.1:*"];

const nonEmpty = (v: string | undefined): string | undefined => (v && v.trim() !== "" ? v : undefined);

export function readEnv(source: Record<string, string | undefined> = process.env): Env {
  const production = source.NODE_ENV === "production";
  const rawOrigins = nonEmpty(source.ALLOWED_ORIGINS);
  const allowedOrigins = rawOrigins
    ? rawOrigins
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean)
    : production
      ? []
      : [...DEV_ORIGINS];
  return {
    allowedOrigins,
    authToken: nonEmpty(source.MCP_AUTH_TOKEN),
    enableTestServers: source.ENABLE_TEST_SERVERS === "true",
    enableRowTools: source.ENABLE_ROW_TOOLS === "true",
    databaseUrl: nonEmpty(source.DATABASE_URL_READONLY) ?? nonEmpty(source.DATABASE_URL),
    dbSchema: nonEmpty(source.DB_SCHEMA) ?? "jn_mock",
    production,
    testServerToken: nonEmpty(source.TEST_SERVER_TOKEN),
    ddlFile: nonEmpty(source.SCHEMA_DDL_FILE) ?? "ban-sach.sql",
    openapiFile: nonEmpty(source.OPENAPI_FILE) ?? "ban-sach.openapi.yaml",
  };
}
