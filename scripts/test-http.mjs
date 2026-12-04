// Dựng `next start` THẬT (cần `npm run build` trước) rồi chạy bộ test HTTP bằng client SDK.
//   A: cổng bật server thử, token giả, KHÔNG có cơ sở dữ liệu.
//   B: cổng tắt server thử; nếu có .env.local thì nối Neon thật (HTTP_B_DB=1) để thử công cụ đọc dòng.
// Cổng lấy trong dải 3420–3439. Không in token. Tắt tiến trình con ở cuối.
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync } from "node:fs";
import net from "node:net";
import { join } from "node:path";

if (!existsSync(join(process.cwd(), ".next", "BUILD_ID"))) {
  console.error("Chưa có bản build: chạy `npm run build` trước.");
  process.exit(1);
}

const freePort = (from, to, skip = new Set()) =>
  new Promise((resolve, reject) => {
    const tryPort = (p) => {
      if (p > to) return reject(new Error("Hết cổng trống trong dải 3420–3439"));
      if (skip.has(p)) return tryPort(p + 1);
      const s = net.createServer();
      s.once("error", () => tryPort(p + 1));
      s.listen(p, "127.0.0.1", () => s.close(() => resolve(p)));
    };
    tryPort(from);
  });

const nextBin = join(process.cwd(), "node_modules", "next", "dist", "bin", "next");
const children = [];

async function start(label, port, env) {
  const child = spawn(process.execPath, [nextBin, "start", "-p", String(port)], { env: { ...process.env, ...env }, stdio: ["ignore", "pipe", "pipe"] });
  children.push(child);
  let log = "";
  child.stdout.on("data", (d) => (log += d));
  child.stderr.on("data", (d) => (log += d));
  const deadline = Date.now() + 60_000;
  for (;;) {
    try {
      const r = await fetch(`http://127.0.0.1:${port}/api`);
      if (r.ok) return;
    } catch {
      /* chưa sẵn sàng */
    }
    if (child.exitCode !== null || Date.now() > deadline) throw new Error(`next start (${label}) không sẵn sàng. Log:\n${log.slice(-800)}`);
    await new Promise((r) => setTimeout(r, 250));
  }
}

const stopAll = async () => {
  for (const c of children) if (c.exitCode === null) c.kill("SIGTERM");
  await Promise.all(children.map((c) => new Promise((r) => (c.exitCode !== null ? r() : c.once("exit", r)))));
};

let code = 1;
try {
  const tokenA = randomBytes(18).toString("base64url");
  const tokenB = randomBytes(18).toString("base64url");
  const testToken = randomBytes(18).toString("base64url");
  const portA = await freePort(3420, 3439);
  const portB = await freePort(3420, 3439, new Set([portA]));
  const hasDb = existsSync(join(process.cwd(), ".env.local"));
  const noDb = { DATABASE_URL: "", DATABASE_URL_READONLY: "", DATABASE_URL_ADMIN: "" };
  await start("A", portA, { ...noDb, MCP_AUTH_TOKEN: tokenA, ALLOWED_ORIGINS: "http://app.test", ENABLE_TEST_SERVERS: "true", TEST_SERVER_TOKEN: testToken, ENABLE_ROW_TOOLS: "true" });
  await start("B", portB, { ...(hasDb ? {} : noDb), MCP_AUTH_TOKEN: tokenB, ALLOWED_ORIGINS: "http://app.test", ENABLE_TEST_SERVERS: "false", ENABLE_ROW_TOOLS: "true" });
  console.log(`next start A :${portA} (server thử BẬT, không DB), B :${portB} (server thử TẮT, ${hasDb ? "có Neon thật" : "không DB"})`);

  const vitest = spawn(process.execPath, [join(process.cwd(), "node_modules", "vitest", "vitest.mjs"), "run", "--config", "vitest.http.config.mts", ...process.argv.slice(2)], {
    stdio: "inherit",
    env: { ...process.env, HTTP_A: `http://127.0.0.1:${portA}`, HTTP_B: `http://127.0.0.1:${portB}`, HTTP_A_TOKEN: tokenA, HTTP_B_TOKEN: tokenB, HTTP_TEST_TOKEN: testToken, HTTP_B_DB: hasDb ? "1" : "0", HTTP_ORIGIN: "http://app.test" },
  });
  code = await new Promise((r) => vitest.once("exit", (c) => r(c ?? 1)));
} catch (err) {
  console.error(String(err instanceof Error ? err.message : err));
} finally {
  await stopAll();
}
process.exit(code);
