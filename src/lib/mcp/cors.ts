// CORS cho các route MCP (đặc tả MCP-004). Trình duyệt của app gọi thẳng các URL này từ origin khác.
const BASE_ALLOW_HEADERS = [
  "Content-Type",
  "Accept",
  "Authorization",
  "Mcp-Session-Id",
  "Mcp-Protocol-Version",
  "Mcp-Method",
  "Mcp-Name",
  "Last-Event-ID",
];
const ALLOW_METHODS = "POST, GET, DELETE, OPTIONS";
const EXPOSE_HEADERS = "Mcp-Session-Id, Mcp-Protocol-Version, WWW-Authenticate";

/** `origin === null` là gọi giữa máy chủ (không có tiêu đề Origin): CORS không áp dụng. */
export function originAllowed(origin: string | null, allowed: readonly string[]): boolean {
  if (origin === null) return true;
  for (const pattern of allowed) {
    if (pattern === "*") return true;
    if (pattern === origin) return true;
    if (pattern.endsWith(":*")) {
      const base = pattern.slice(0, -2);
      if (origin === base) return true;
      if (origin.startsWith(base + ":") && /^\d+$/.test(origin.slice(base.length + 1))) return true;
    }
  }
  return false;
}

/** Tiêu đề CORS cho phản hồi thường. Rỗng nếu không phải trình duyệt hoặc origin không được phép. */
export function corsHeaders(origin: string | null, allowed: readonly string[]): Headers {
  const h = new Headers();
  if (origin === null || !originAllowed(origin, allowed)) return h;
  if (allowed.includes("*")) {
    h.set("Access-Control-Allow-Origin", "*");
  } else {
    h.set("Access-Control-Allow-Origin", origin);
    h.set("Vary", "Origin");
  }
  h.set("Access-Control-Expose-Headers", EXPOSE_HEADERS);
  return h;
}

/** Trả lời `OPTIONS`. Không bao giờ đòi token (trình duyệt không gửi thông tin xác thực ở preflight). */
export function preflightResponse(req: Request, allowed: readonly string[]): Response {
  const origin = req.headers.get("origin");
  if (origin === null) return new Response(null, { status: 204, headers: { Allow: ALLOW_METHODS } });
  if (!originAllowed(origin, allowed)) {
    return Response.json({ error: "origin_not_allowed" }, { status: 403 });
  }
  const headers = corsHeaders(origin, allowed);
  headers.set("Access-Control-Allow-Methods", ALLOW_METHODS);
  const requested = (req.headers.get("access-control-request-headers") ?? "")
    .split(",")
    .map((s) => s.trim().toLowerCase())
    .filter((s) => /^mcp-[a-z0-9-]+$/.test(s));
  const known = new Set(BASE_ALLOW_HEADERS.map((s) => s.toLowerCase()));
  const extra = [...new Set(requested)].filter((s) => !known.has(s));
  headers.set("Access-Control-Allow-Headers", [...BASE_ALLOW_HEADERS, ...extra].join(", "));
  headers.set("Access-Control-Max-Age", "600");
  if (req.headers.get("access-control-request-private-network") === "true") {
    headers.set("Access-Control-Allow-Private-Network", "true");
  }
  return new Response(null, { status: 204, headers });
}
