// npm run db:seed            → chỉ IN kế hoạch (đọc database đích, không ghi gì)
// npm run db:seed -- --yes   → ghi vào schema jn_mock sau khi kiểm database đích
// Không bao giờ in chuỗi kết nối hay mật khẩu. Chỉ chạm schema jn_mock (và role chỉ-đọc jn_mock_ro).
import { randomBytes } from "node:crypto";
import { appendFileSync, existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { neon, type NeonQueryFunction } from "@neondatabase/serverless";
import { connectionSecrets, redact } from "@/lib/redact";
import { INSERT_ORDER, generateSeed } from "./mock";
import { buildSeedStatements, planSeed, type DbSnapshot } from "./seed-plan";

const SCHEMA = "jn_mock";
const RO_ROLE = "jn_mock_ro";
const ENV_FILE = join(process.cwd(), ".env.local");
const yes = process.argv.includes("--yes");

if (existsSync(ENV_FILE)) process.loadEnvFile(ENV_FILE);
const adminUrl = process.env.DATABASE_URL_ADMIN || process.env.DATABASE_URL;
if (!adminUrl) {
  console.error("Thiếu DATABASE_URL (đặt trong .env.local). Không có gì được ghi.");
  process.exit(1);
}
const secrets = connectionSecrets(adminUrl);
const clean = (msg: unknown) => redact(String(msg instanceof Error ? msg.message : msg), secrets).split("\n")[0].slice(0, 300);
const log = (line = "") => console.log(line);

async function main() {
  const sql = neon(adminUrl as string);

  // 1) Kiểm database đích: CHỈ ĐỌC.
  const rows = (await sql.query(`
    SELECT n.nspname AS name,
      (SELECT count(*) FROM pg_class c WHERE c.relnamespace = n.oid AND c.relkind IN ('r','p','v','m','f'))::int AS relations,
      (SELECT count(*) FROM pg_class c WHERE c.relnamespace = n.oid AND c.relkind = 'S')::int AS sequences,
      (SELECT count(*) FROM pg_proc p WHERE p.pronamespace = n.oid)::int AS functions,
      (SELECT count(*) FROM pg_type t WHERE t.typnamespace = n.oid AND t.typtype = 'e')::int AS enums,
      obj_description(n.oid, 'pg_namespace') AS comment
    FROM pg_namespace n WHERE n.nspname NOT LIKE 'pg\\_%' AND n.nspname <> 'information_schema' ORDER BY 1`)) as DbSnapshot["schemas"];
  log("Hiện trạng database đích (chỉ đọc; không in tên bảng):");
  for (const s of rows) log(`  schema ${s.name}: ${s.relations} bảng/view, ${s.sequences} sequence, ${s.functions} hàm, ${s.enums} enum`);

  const plan = planSeed({ schemas: rows }, SCHEMA);
  log(`\nKế hoạch: ${plan.action.toUpperCase()} — ${plan.reason}`);
  if (plan.action === "stop") process.exit(3);

  const ddl = readFileSync(join(process.cwd(), "data", "cong-ty.sql"), "utf8");
  const { data, post } = generateSeed();
  const stmts = buildSeedStatements(plan, { ddl, data, post, order: INSERT_ORDER, schema: SCHEMA });
  const totalRows = Object.values(data).reduce((n, r) => n + r.length, 0);
  log(`Sẽ chạy ${stmts.length} câu lệnh trong MỘT giao dịch: ${INSERT_ORDER.length} bảng, ${totalRows} dòng giả (tất định).`);
  if (!yes) {
    log("\nChưa ghi gì. Chạy lại với --yes để thực hiện.");
    process.exit(2);
  }

  // 2) Ghi (một giao dịch: lỗi thì hoàn tác toàn bộ).
  const t0 = Date.now();
  await sql.transaction((txn) => stmts.map((s) => txn.query(s.text, s.params ?? [])));
  log(`\nĐã nạp xong trong ${((Date.now() - t0) / 1000).toFixed(1)} s.`);

  // 3) Role chỉ-đọc.
  await setupReadOnlyRole(sql, adminUrl as string);

  // 4) Báo cáo (chỉ đọc).
  const counts = (await sql.query(
    INSERT_ORDER.map((t) => `SELECT '${t}' AS t, count(*)::int AS n, pg_total_relation_size('${SCHEMA}."${t}"') AS bytes FROM ${SCHEMA}."${t}"`).join(" UNION ALL "),
  )) as Array<{ t: string; n: number; bytes: string | number }>;
  const size = (await sql.query("SELECT pg_size_pretty(pg_database_size(current_database())) AS db"))[0].db;
  log(`\nBảng (dòng, dung lượng gồm chỉ mục):`);
  for (const c of counts) log(`  ${c.t.padEnd(26)} ${String(c.n).padStart(6)} dòng  ${(Number(c.bytes) / 1024).toFixed(0).padStart(6)} KiB`);
  log(`Tổng: ${counts.reduce((n, c) => n + c.n, 0)} dòng; dung lượng cả database: ${size}.`);
}

async function setupReadOnlyRole(sql: NeonQueryFunction<false, false>, admin: string) {
  const envText = existsSync(ENV_FILE) ? readFileSync(ENV_FILE, "utf8") : "";
  const hasVar = /^DATABASE_URL_READONLY=.+$/m.test(envText);
  const grants = [
    `GRANT USAGE ON SCHEMA ${SCHEMA} TO ${RO_ROLE}`,
    `GRANT SELECT ON ALL TABLES IN SCHEMA ${SCHEMA} TO ${RO_ROLE}`,
    `ALTER DEFAULT PRIVILEGES IN SCHEMA ${SCHEMA} GRANT SELECT ON TABLES TO ${RO_ROLE}`,
  ];
  try {
    const exists = ((await sql.query("SELECT 1 FROM pg_roles WHERE rolname = $1", [RO_ROLE])) as unknown[]).length > 0;
    if (exists) {
      await sql.transaction((txn) => grants.map((g) => txn.query(g)));
      log(`\nRole ${RO_ROLE} đã có: cấp lại quyền SELECT trên ${SCHEMA}. ${hasVar ? "DATABASE_URL_READONLY đã có trong .env.local." : "CHƯA có DATABASE_URL_READONLY trong .env.local (không biết mật khẩu role cũ): đặt tay hoặc tạo role mới."}`);
      return;
    }
    const pw = randomBytes(24).toString("base64url");
    await sql.transaction((txn) => [
      txn.query(`CREATE ROLE ${RO_ROLE} LOGIN PASSWORD '${pw}' NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION`),
      ...grants.map((g) => txn.query(g)),
      txn.query(`ALTER ROLE ${RO_ROLE} SET default_transaction_read_only = on`),
      txn.query(`ALTER ROLE ${RO_ROLE} SET search_path = ${SCHEMA}`),
      txn.query(`ALTER ROLE ${RO_ROLE} SET statement_timeout = '5s'`),
    ]);
    const u = new URL(admin);
    u.username = RO_ROLE;
    u.password = pw;
    const roUrl = u.toString();
    if (!hasVar) appendFileSync(ENV_FILE, `${envText.endsWith("\n") || envText === "" ? "" : "\n"}DATABASE_URL_READONLY=${roUrl}\n`);
    log(`\nĐã tạo role ${RO_ROLE} (chỉ SELECT trên ${SCHEMA}); chuỗi kết nối ${hasVar ? "KHÔNG ghi (biến đã có)" : "đã ghi vào .env.local dưới DATABASE_URL_READONLY"} (không in ra đây).`);

    // Thử bằng chính role đó: đọc được, ghi bị từ chối.
    const ro = neon(roUrl);
    const probe = (await ro.query("SELECT current_setting('default_transaction_read_only') AS ro, (SELECT count(*)::int FROM hr_employees) AS n")) as Array<{ ro: string; n: number }>;
    let writeRefused = false;
    try {
      await ro.query(`CREATE TABLE ${SCHEMA}.zz_ro_probe (a int)`);
      await sql.query(`DROP TABLE ${SCHEMA}.zz_ro_probe`); // dọn nếu lỡ tạo được (không nên)
    } catch {
      writeRefused = true;
    }
    log(`Thử role chỉ-đọc: default_transaction_read_only=${probe[0].ro}, đọc được ${probe[0].n} nhân viên, ghi bị từ chối=${writeRefused}.`);
  } catch (err) {
    log(`\nKhông tạo được role chỉ-đọc bằng SQL (${clean(err)}). Tạo trên console Neon: role ${RO_ROLE}, quyền SELECT trên schema ${SCHEMA}, rồi đặt DATABASE_URL_READONLY trong .env.local.`);
  }
}

main().catch((err) => {
  console.error(`Lỗi: ${clean(err)}`);
  process.exit(1);
});
