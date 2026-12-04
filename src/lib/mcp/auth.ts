import { createHash, timingSafeEqual } from "node:crypto";

const digest = (s: string) => createHash("sha256").update(s).digest();

/**
 * Kiểm `Authorization: Bearer <token>` bằng so sánh thời gian hằng (băm rồi timingSafeEqual).
 * `expected` không đặt thì không đòi. Không bao giờ log token.
 */
export function checkBearer(req: Request, expected: string | undefined): "ok" | "missing" | "invalid" {
  if (expected === undefined) return "ok";
  const header = req.headers.get("authorization");
  if (!header) return "missing";
  const m = /^Bearer\s+(\S+)\s*$/i.exec(header);
  if (!m) return "invalid";
  return timingSafeEqual(digest(m[1]), digest(expected)) ? "ok" : "invalid";
}
