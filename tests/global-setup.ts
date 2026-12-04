// Chạy MỘT lần ở đầu mỗi lần `vitest`: nói rõ nếu phần tích hợp Neon thật sẽ bị bỏ qua (reporter mặc định giấu console của test đạt).
import { existsSync } from "node:fs";
import { join } from "node:path";

export default function setup(): void {
  const envFile = join(process.cwd(), ".env.local");
  if (existsSync(envFile)) process.loadEnvFile(envFile);
  if (!process.env.DATABASE_URL_READONLY && !process.env.DATABASE_URL) {
    process.stderr.write(
      "\n[BỊ BỎ QUA] 11 test tích hợp Neon (tests/integration/db.neon.test.ts) sẽ KHÔNG chạy: thiếu DATABASE_URL trong .env.local. " +
        "Chạy `npm run db:seed -- --yes` rồi test lại để kiểm với Neon thật.\n\n",
    );
  }
}
